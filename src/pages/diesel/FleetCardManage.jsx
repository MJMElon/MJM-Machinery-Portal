import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useOutletContext } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Button, Card } from '../../components/ui.jsx'
import { IconConsolidate, IconPlus } from '../../components/icons.jsx'
import { FleetCardTile } from '../../components/diesel/FleetCardTile.jsx'
import { Empty, ErrorBox, Loading } from '../../components/diesel/shared.jsx'
import { NewTopupModal } from '../../components/diesel/TopupRequests.jsx'
import { TopupListModal } from '../../components/diesel/TopupList.jsx'
import { CARD_CHECKLIST, autoTopupCheck, cardBalances, cardLedger, checklistDone, isSubsidyApp, subsidyComplete, subsidyNextStep, listCardData, listCompanyNamedDrivers, listPeople, listVehicles, moveCardDriver, personLabel } from '../../lib/diesel.js'
import { thisMonth } from '../../lib/format.js'
import { useCompany } from '../../lib/CompanyContext.jsx'

// Fleet Card Manage (tabs Active / Inactive: inactive and cancelled cards are
// kept for their history and listed apart): every fleet card drawn as a small card (number, fuel
// station, vehicle, status) with this month's litres against the subsidy
// quota and the RM balance; click a card to open it. The dashed card with
// The ▾ beside "Request top up" → "Show top up request list": every top up
// request, with its status and who approved it (TopupList.jsx).
// "+" starts a new fleet card. "Request top up" opens the New Top Up Request
// pop-up; the requests are approved in Claims Approval → Pending approval.
// Under each card: its drivers (main driver first, name-only drivers marked).
// A driver can be dragged onto another card of the same company: they move
// from one card to the other (saved at once).
// Procurement (Fuel Manage role) also gets "Consolidate": the fleet cards of
// every company of the same business on one page, a column per company and
// in it a column per card (the card on top, its drivers below), each card
// with the company's short name; cards of another company open read-only (?co=).

const CONSOLIDATE_KEY = 'fuel.cards.consolidate'
const readFlag = () => {
  try {
    return localStorage.getItem(CONSOLIDATE_KEY) === '1'
  } catch {
    return false
  }
}

async function loadCompany(co) {
  const [d, v, lg, pp, nd] = await Promise.all([
    listCardData(co.id, thisMonth() + '-01').catch(() => ({ cards: [], usage: [] })),
    listVehicles(co.id).catch(() => []),
    cardLedger(co.id).catch(() => null),
    listPeople(co.id).catch(() => []),
    listCompanyNamedDrivers(co.id)
  ])
  return { company: co, cards: d.cards, usage: d.usage, vehicles: v, ledger: lg, people: pp, named: nd }
}

export default function FleetCardManage() {
  const { company, access } = useOutletContext()
  const [groups, setGroups] = useState([]) // [{ company, cards, usage, vehicles, ledger }]
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [asking, setAsking] = useState(false)
  const [topupMenu, setTopupMenu] = useState(false) // the ▾ beside Request top up
  const [listing, setListing] = useState(false) // the top up request list
  const [sent, setSent] = useState('')

  const { companies } = useCompany()
  const [consolidate, setConsolidate] = useState(readFlag)
  // Companies under the same business as this one (active, with Fuel Manage)
  const sisters = (companies || []).filter(
    (c) => c.id !== company.id && c.is_active !== false && c.diesel_enabled && (c.business_ids || []).some((b) => (company.business_ids || []).includes(b))
  )
  const sisterKey = sisters.map((c) => c.id).join(',')
  const canConsolidate = Boolean(access.procurement) && sisters.length > 0
  const showAll = canConsolidate && consolidate

  const load = useCallback(async () => {
    try {
      const list = [company, ...(showAll ? sisters : [])]
      // automatic top-up requests that are due go out now (quietly; also every hour in the database)
      await Promise.all(list.map((co) => autoTopupCheck(co.id)))
      const loaded = await Promise.all(list.map(loadCompany))
      setGroups(loaded)
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [company, showAll, sisterKey]) // eslint-disable-line react-hooks/exhaustive-deps

  function toggle(on) {
    setConsolidate(on)
    try {
      localStorage.setItem(CONSOLIDATE_KEY, on ? '1' : '0')
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  // Tabs: Active (in use, applying, blocked) | Inactive (inactive or cancelled cards, kept for their history)
  const [view, setView] = useState('active')
  const isOff = (c) => ['inactive', 'cancelled'].includes(c.status)
  const inView = (c) => (view === 'inactive' ? isOff(c) : !isOff(c))
  const month = thisMonth()
  const canAdd = access.can('cards', 'add')
  const grid = 'grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-7'

  // Drag a driver from one card to another (same company)
  const [drag, setDrag] = useState(null) // { uid, from: card, co: company id }
  const [over, setOver] = useState(null) // card id under the dragged driver
  const [moving, setMoving] = useState(false)
  async function dropOn(g, to) {
    const d = drag
    setDrag(null)
    setOver(null)
    if (!d || d.co !== g.company.id || d.from.id === to.id) return
    // on the page at once; saved behind
    const move = (c) =>
      c.id === d.from.id
        ? { ...c, driver_ids: (c.driver_ids || []).filter((x) => x !== d.uid) }
        : c.id === to.id && !(c.driver_ids || []).includes(d.uid)
          ? { ...c, driver_ids: [...(c.driver_ids || []), d.uid] }
          : c
    setGroups((gs) => gs.map((x) => (x.company.id === g.company.id ? { ...x, cards: x.cards.map(move) } : x)))
    setMoving(true)
    try {
      await moveCardDriver(g.company.id, d.from, to, d.uid)
      const who = g.people.find((p) => p.user_id === d.uid)
      setSent(`${who ? personLabel(who) : 'Driver'} moved to fleet card ${to.card_no || ''}.`)
      setError('')
    } catch (e) {
      setError(e.message)
      await load()
    } finally {
      setMoving(false)
    }
  }

  // One card: the picture, and its drivers below (drag them to another card)
  const column = (g, own, c, vById, balance, usedLitres) => {
    const person = new Map(g.people.map((p) => [p.user_id, p]))
    const ids = c.driver_ids?.length ? c.driver_ids : c.driver_id ? [c.driver_id] : []
    const named = (g.named || []).filter((n) => n.card_id === c.id)
    const canDrop = drag && drag.co === g.company.id && drag.from.id !== c.id
    const canDrag = !moving && (own ? access.can('cards', 'edit') : showAll)
    return (
      <div
        key={c.id}
        className={`min-w-0 rounded-xl ${showAll ? 'w-52 shrink-0' : ''} ${canDrop && over === c.id ? 'bg-brand/10 ring-2 ring-brand' : ''}`}
        onDragOver={(e) => {
          if (!canDrop) return
          e.preventDefault()
          if (over !== c.id) setOver(c.id)
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && over === c.id && setOver(null)}
        onDrop={(e) => {
          e.preventDefault()
          if (canDrop) dropOn(g, c)
        }}
      >
        <FleetCardTile
          card={c}
          to={own ? `/diesel/cards/${c.id}${showAll ? '?cons=1' : ''}` : `/diesel/cards/${c.id}?co=${g.company.id}&cons=1`}
          companyTag={showAll ? shortName(g.company) : null}
          vehicle={c.vehicle_id ? vById.get(c.vehicle_id)?.reg_no || vById.get(c.vehicle_id)?.name : null}
          usedL={usedLitres(c.id)}
          balance={g.ledger ? balance[c.id] || 0 : null}
          checklist={`${checklistDone(c)} / ${CARD_CHECKLIST.length}`}
        />
        <ul className={`mt-1.5 min-h-[2.25rem] space-y-1 rounded-lg p-1 ${canDrop ? 'border border-dashed border-brand/50' : ''}`}>
          {ids.length === 0 && named.length === 0 && <li className="px-1.5 py-1 text-[11px] text-slate-400">{canDrop ? 'Drop here' : 'No driver'}</li>}
          {ids.map((uid, i) => {
            const p = person.get(uid)
            return (
              <li
                key={uid}
                draggable={canDrag}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', uid)
                  setDrag({ uid, from: c, co: g.company.id })
                }}
                onDragEnd={() => {
                  setDrag(null)
                  setOver(null)
                }}
                className={`flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-700 ${canDrag ? 'cursor-grab active:cursor-grabbing hover:border-brand/50' : ''} ${
                  drag?.uid === uid && drag?.from.id === c.id ? 'opacity-40' : ''
                }`}
                title={canDrag ? 'Drag to another fleet card to move this driver' : undefined}
              >
                {canDrag && <span className="shrink-0 text-slate-300" aria-hidden="true">⠿</span>}
                <span className="min-w-0 flex-1 truncate">{p ? personLabel(p) : 'Unknown user'}</span>
                {i === 0 && <span className="shrink-0 text-amber-500" title="Main driver">★</span>}
              </li>
            )
          })}
          {named.map((n) => (
            <li key={n.id} className="flex items-center gap-1.5 rounded-md border border-amber-100 bg-amber-50/60 px-1.5 py-1 text-[11px] text-slate-700" title="Name only (no account yet)">
              <span className="min-w-0 flex-1 truncate">{n.name}</span>
              <span className="shrink-0 text-[9px] font-semibold uppercase text-amber-700">Name</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  const tiles = (g, own) => {
    const vById = new Map(g.vehicles.map((v) => [v.id, v]))
    const balance = cardBalances(g.ledger)
    // Litres used on the card this month: from the card balance ledger when available
    const usedLitres = (cid) =>
      g.ledger
        ? g.ledger.filter((r) => r.card_id === cid && r.kind === 'usage' && r.month === month).reduce((s, r) => s + Number(r.litres || 0), 0)
        : g.usage.filter((u) => u.card_id === cid && u.fill_date.startsWith(month)).reduce((s, u) => s + Number(u.litres || 0), 0)
    const cards = g.cards.filter(inView).sort((a, b) => String(a.card_no || 'zz').localeCompare(String(b.card_no || 'zz')))
    return (
      <div className={showAll ? 'flex items-start gap-3' : grid}>
        {cards.map((c) => column(g, own, c, vById, balance, usedLitres))}
        {own && canAdd && view === 'active' && (showAll ? <div className="w-52 shrink-0"><AddCardTile /></div> : <AddCardTile />)}
      </div>
    )
  }

  const mineGroup = groups.find((g) => g.company.id === company.id)
  const others = groups.filter((g) => g.company.id !== company.id && g.cards.some(inView))
  const count = (pick) => groups.reduce((n, g) => n + g.cards.filter(pick).length, 0)
  const mineShown = mineGroup ? mineGroup.cards.filter(inView).length : 0

  return (
    <div className="space-y-5">
      <PageHeader
        right={
          <div className="flex flex-wrap gap-2">
            {/* Consolidate: an icon button that shows the fleet cards of every company of this business too */}
            {canConsolidate && (
              <button
                type="button"
                onClick={() => toggle(!showAll)}
                aria-pressed={showAll}
                title={showAll ? 'Consolidate is on: fleet cards of every company. Click to show this company only' : 'Consolidate: show the fleet cards of every company'}
                aria-label="Consolidate"
                className={`flex h-12 w-12 items-center justify-center rounded-xl border ${showAll ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
              >
                <IconConsolidate width={20} height={20} />
              </button>
            )}
            {/* Only Procurement (and super admins) request top-ups */}
            {access.procurement ? (
              <div className="relative inline-flex">
                <Button variant="secondary" className="rounded-r-none" onClick={() => setAsking(true)}>
                  <IconPlus width={18} height={18} /> Request top up
                </Button>
                <Button
                  variant="secondary"
                  className="-ml-px rounded-l-none px-2.5"
                  onClick={() => setTopupMenu((o) => !o)}
                  onBlur={() => setTimeout(() => setTopupMenu(false), 150)}
                  aria-haspopup="menu"
                  aria-expanded={topupMenu}
                  aria-label="More about top up requests"
                  title="More"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </Button>
                {topupMenu && (
                  <div role="menu" className="absolute right-0 top-full z-30 mt-1 min-w-[230px] rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                    <button
                      type="button"
                      role="menuitem"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setTopupMenu(false)
                        setListing(true)
                      }}
                      className="flex w-full items-center px-4 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Show top up request list
                    </button>
                  </div>
                )}
              </div>
            ) : (
              // approvers, card managers and Accounts do not request, but see the requests
              (access.topupApprover || access.pay || access.can('cards', 'edit')) && (
                <Button variant="secondary" onClick={() => setListing(true)}>
                  Top up request list
                </Button>
              )
            )}
          </div>
        }
      />
      <ErrorBox>{error}</ErrorBox>
      {sent && <p className="rounded-xl bg-green-50 px-3 py-2 text-sm font-medium text-green-800">{sent}</p>}
      {listing && <TopupListModal companies={showAll ? [company, ...sisters] : [company]} onClose={() => setListing(false)} />}
      {asking && (
        <NewTopupModal
          company={company}
          companies={showAll ? [company, ...sisters] : null}
          onClose={() => setAsking(false)}
          onSent={(msg) => {
            setSent(msg)
            load()
          }}
        />
      )}

      <Card className="p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-slate-800">Fleet cards</h3>
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-sm" role="tablist" aria-label="Which fleet cards">
            {[
              ['active', 'Active', count((c) => !isOff(c))],
              ['inactive', 'Inactive', count(isOff)]
            ].map(([k, label, n]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={view === k}
                onClick={() => setView(k)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium ${view === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                {label}
                <span className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${view === k ? 'bg-slate-100 text-slate-600' : 'text-slate-400'}`}>{n}</span>
              </button>
            ))}
          </div>
        </div>
        {loading ? (
          <Loading />
        ) : (
          <div className={showAll ? 'flex items-start gap-6 overflow-x-auto pb-2' : 'space-y-6'}>
            {mineGroup && (mineShown || (canAdd && view === 'active')) ? (
              <section className={showAll ? 'shrink-0 rounded-2xl border border-slate-200 bg-slate-50/60 p-3' : ''}>
                {showAll && <GroupTitle company={mineGroup.company} />}
                {tiles(mineGroup, true)}
              </section>
            ) : (
              <Empty>{view === 'inactive' ? `No inactive fleet cards in ${company.name}.` : `No fleet cards in ${company.name}.`}</Empty>
            )}
            {showAll &&
              others.map((g) => (
                <section key={g.company.id} className="shrink-0 rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
                  <GroupTitle company={g.company} />
                  {tiles(g, false)}
                </section>
              ))}
            {showAll && others.length === 0 && (
              <p className="text-sm text-slate-400">No {view === 'inactive' ? 'inactive ' : ''}fleet cards you can see in the other companies of this business.</p>
            )}
          </div>
        )}
      </Card>

      {/* Diesel subsidy application: summary of every card being applied for; the page has the details */}
      {!loading && <SubsidyBox groups={groups} showAll={showAll} />}
    </div>
  )
}

function SubsidyBox({ groups, showAll }) {
  const navigate = useNavigate()
  const apps = groups.flatMap((g) => {
    const vById = new Map(g.vehicles.map((v) => [v.id, v]))
    return g.cards.filter(isSubsidyApp).map((card) => ({ card, company: g.company, vehicle: vById.get(card.vehicle_id) }))
  })
  const open = apps.filter((a) => !subsidyComplete(a.card)).sort((a, b) => checklistDone(a.card) - checklistDone(b.card))
  const done = apps.length - open.length
  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold text-slate-800">Diesel subsidy application</h3>
          <p className="text-xs text-slate-500">
            {apps.length} application{apps.length === 1 ? '' : 's'} · <span className="text-amber-700">{open.length} in progress</span> · <span className="text-emerald-700">{done} completed</span>
          </p>
        </div>
        <Button variant="secondary" onClick={() => navigate('/diesel/cards/subsidy')}>
          Diesel subsidy application →
        </Button>
      </div>
      {open.length === 0 ? (
        <p className="text-sm text-slate-400">{apps.length ? 'Every application is completed.' : 'No application yet.'}</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {open.slice(0, 6).map((a) => {
            const n = checklistDone(a.card)
            const next = subsidyNextStep(a.card)
            return (
              <li key={a.card.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm">
                <span className="min-w-[9rem] font-semibold text-slate-800">
                  {showAll && <span className="mr-1 rounded bg-slate-100 px-1 text-[10px] font-bold text-slate-600">{shortName(a.company)}</span>}
                  {a.vehicle ? a.vehicle.reg_no || a.vehicle.name : 'No vehicle'}
                </span>
                <span className="flex w-40 items-center gap-2">
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <span className="block h-full rounded-full bg-brand" style={{ width: `${(n / CARD_CHECKLIST.length) * 100}%` }} />
                  </span>
                  <span className="text-xs tabular-nums text-slate-600">
                    {n}/{CARD_CHECKLIST.length}
                  </span>
                </span>
                <span className="min-w-0 flex-1 truncate text-xs text-slate-500">Next: {next?.label}</span>
              </li>
            )
          })}
          {open.length > 6 && <li className="px-3 py-2 text-xs text-slate-500">and {open.length - 6} more…</li>}
        </ul>
      )}
    </Card>
  )
}

const shortName = (c) => c.short_name || c.code || c.name

// Consolidate view: just the company name above its cards.
function GroupTitle({ company }) {
  return <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{company.name}</p>
}

// A dashed, see-through card with "+": starts a new fleet card.
function AddCardTile() {
  return (
    <Link
      to="/diesel/cards/new"
      className="group flex aspect-[1.586] flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 bg-white/40 text-slate-400 transition hover:border-brand hover:bg-brand/5 hover:text-brand"
      title="New fleet card"
    >
      {/* a drawn plus, so it sits exactly in the middle of the circle (a "+" letter does not) */}
      <span className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-current">
        <IconPlus width={18} height={18} strokeWidth={2.5} />
      </span>
      <span className="px-2 text-center text-[11px] font-semibold">New fleet card</span>
    </Link>
  )
}

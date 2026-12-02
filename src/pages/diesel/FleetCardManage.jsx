import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Button, Card, Modal } from '../../components/ui.jsx'
import { IconConsolidate, IconEye, IconPlus } from '../../components/icons.jsx'
import { FleetCardTile } from '../../components/diesel/FleetCardTile.jsx'
import { Empty, ErrorBox, Loading, inputCls } from '../../components/diesel/shared.jsx'
import { NewTopupModal } from '../../components/diesel/TopupRequests.jsx'
import { TopupListModal } from '../../components/diesel/TopupList.jsx'
import { useCardSisters, CARD_CHECKLIST, autoTopupCheck, cardBalances, cardLedger, checklistDone, isSubsidyApp, listCardData, listCompanyNamedDrivers, listFuelEstimates, driverMonthLitres, listPeople, listVehicles, moveCardDriver, personLabel, saveCard, saveFuelEstimate } from '../../lib/diesel.js'
import { day, monthLabel, num, thisMonth, today } from '../../lib/format.js'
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
// from one card to the other (saved at once). On the Consolidate page also
// onto a card of another company of the business.
// Beside each driver: their estimated monthly usage in litres (a planning
// figure; it stays with the driver when they change card), and under the card
// the total against the card's monthly quota — to see which driver fits on
// which card (migration 20270127). The box starts from what the driver really
// used on fleet cards last month (green; migration 20270128); a figure typed
// over it is kept (yellow); clearing the box goes back to the record.
// Below the cards: Diesel subsidy application — every card being applied
// for, a column per step with a tick; a tick is changed right there.
// Procurement (Fuel Manage role) also gets "Consolidate": the fleet cards of
// every company of the same business on one page, a column per company and
// in it a column per card (the card on top, its drivers below), each card
// with the company's short name; cards of another company open read-only (?co=).

// the month the estimates start from: last month ('YYYY-MM')
const LAST_MONTH = (() => {
  const [y, m] = thisMonth().split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
})()
// the two kinds of estimate: from the fuel record (green) or typed by hand (yellow)
const FROM_RECORD = 'border-emerald-300 bg-emerald-50'
const BY_HAND = 'border-amber-300 bg-amber-50'

const CONSOLIDATE_KEY = 'fuel.cards.consolidate'
const readFlag = () => {
  try {
    return localStorage.getItem(CONSOLIDATE_KEY) === '1'
  } catch {
    return false
  }
}

async function loadCompany(co) {
  const [d, v, lg, pp, nd, est, rec] = await Promise.all([
    listCardData(co.id, thisMonth() + '-01').catch(() => ({ cards: [], usage: [] })),
    listVehicles(co.id).catch(() => []),
    cardLedger(co.id).catch(() => null),
    listPeople(co.id).catch(() => []),
    listCompanyNamedDrivers(co.id),
    listFuelEstimates(co.id).catch(() => null),
    driverMonthLitres(co.id, LAST_MONTH).catch(() => null)
  ])
  // estimates: { driver key: litres a month } typed by hand; null before migration 20270127 (no boxes then)
  // record: { driver key: litres } really used on fleet cards last month; null before migration 20270128
  return { company: co, cards: d.cards, usage: d.usage, vehicles: v, ledger: lg, people: pp, named: nd, estimates: est, record: rec }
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
  // Companies under the same business as this one (active, with Fuel Manage) where the person
  // has fleet card access: a company they were not given access to is not consolidated
  const sisters = useCardSisters(company, companies)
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

  // Last month's fuel record of a driver: on this company's cards; a driver who came over from
  // another company (nothing here yet): what they used on the other companies' cards
  const recordOf = (g, k) => {
    const own = g.record?.[k]
    if (own != null || String(k).startsWith('named:')) return own
    const others = groups.filter((x) => x.company.id !== g.company.id && x.record?.[k] != null)
    return others.length ? others.reduce((t, x) => t + x.record[k], 0) : undefined
  }
  // Everyone on the page, by user id (a driver moved in from another company is named from that company's list)
  const everyone = new Map(groups.flatMap((g) => g.people).map((p) => [p.user_id, p]))
  // Drag a driver from one card to another: of the same company, or (Consolidate) of another company
  const [drag, setDrag] = useState(null) // { uid, from: card, co: company id }
  const [over, setOver] = useState(null) // card id under the dragged driver
  const [moving, setMoving] = useState(false)
  async function dropOn(g, to) {
    const d = drag
    setDrag(null)
    setOver(null)
    if (!d || d.from.id === to.id) return
    // onto a card of another company: only on the Consolidate page
    const across = d.co !== g.company.id
    if (across && !showAll) return
    const src = groups.find((x) => x.company.id === d.co)
    // a figure typed for the driver's monthly usage goes with them to the other company
    const typed = across ? src?.estimates?.[d.uid] : null
    const carry = typed != null && g.estimates && g.estimates[d.uid] == null
    // on the page at once; saved behind
    setGroups((gs) =>
      gs.map((x) => {
        let next = x
        if (x.company.id === d.co) next = { ...next, cards: next.cards.map((c) => (c.id === d.from.id ? { ...c, driver_ids: (c.driver_ids || []).filter((u) => u !== d.uid) } : c)) }
        if (x.company.id === g.company.id) next = { ...next, cards: next.cards.map((c) => (c.id === to.id && !(c.driver_ids || []).includes(d.uid) ? { ...c, driver_ids: [...(c.driver_ids || []), d.uid] } : c)) }
        if (carry && x.company.id === g.company.id) next = { ...next, estimates: { ...next.estimates, [d.uid]: typed } }
        if (carry && x.company.id === d.co) {
          const rest = { ...next.estimates }
          delete rest[d.uid]
          next = { ...next, estimates: rest }
        }
        return next
      })
    )
    setMoving(true)
    try {
      await moveCardDriver(g.company.id, d.from, to, d.uid)
      if (carry) {
        await saveFuelEstimate(g.company.id, d.uid, typed)
        await saveFuelEstimate(d.co, d.uid, null)
      }
      const who = everyone.get(d.uid)
      setSent(`${who ? personLabel(who) : 'Driver'} moved to fleet card ${to.card_no || ''}${across ? ` of ${g.company.name}` : ''}.`)
      setError('')
    } catch (e) {
      setError(e.message)
      await load()
    } finally {
      setMoving(false)
    }
  }

  // A driver's estimated monthly usage (litres): on the page at once, saved behind
  async function setEstimate(g, key, value) {
    let n = value === '' ? null : Number(value)
    if (n != null && !(n >= 0)) return
    // the same as the fuel record: nothing typed over it (it stays green and follows the record)
    const rec = recordOf(g, key)
    if (n != null && rec != null && Math.round(n) === Math.round(rec)) n = null
    if ((g.estimates?.[key] ?? null) === n) return
    setGroups((gs) =>
      gs.map((x) => {
        if (x.company.id !== g.company.id) return x
        const next = { ...(x.estimates || {}) }
        if (n == null) delete next[key]
        else next[key] = n
        return { ...x, estimates: next }
      })
    )
    try {
      await saveFuelEstimate(g.company.id, key, n)
      setError('')
    } catch (e) {
      setError(e.message)
      await load()
    }
  }

  // A step of a card's subsidy application changed in the box below (ticked / unticked, or its
  // note): saved at once. change: { done?, note? }
  async function setStep(g, card, key, change) {
    const cl = card.checklist || {}
    const it = { ...(cl[key] || {}) }
    if ('note' in change) it.note = (change.note || '').trim().slice(0, 200)
    if ('done' in change) {
      it.done = Boolean(change.done)
      it.date = it.done ? it.date || today() : ''
    }
    const checklist = { ...cl, [key]: it }
    // a tested card is in use: Applying → Active (as on the application page)
    const patch = { checklist, ...(card.status === 'application' && checklist.card_tested?.done ? { status: 'active' } : {}) }
    setGroups((gs) => gs.map((x) => (x.company.id === g.company.id ? { ...x, cards: x.cards.map((c) => (c.id === card.id ? { ...c, ...patch } : c)) } : x)))
    try {
      await saveCard(g.company.id, { id: card.id, ...patch })
      setError('')
    } catch (e) {
      setError(e.message)
      await load()
    }
  }

  // One card: the picture, and its drivers below (drag them to another card)
  const column = (g, own, c, vById, balance, usedLitres) => {
    const local = new Map(g.people.map((p) => [p.user_id, p]))
    const person = { get: (uid) => local.get(uid) || everyone.get(uid) }
    const ids = c.driver_ids?.length ? c.driver_ids : c.driver_id ? [c.driver_id] : []
    const named = (g.named || []).filter((n) => n.card_id === c.id)
    // a driver can be dropped on another card of the same company, or (Consolidate) of another company
    const canDrop = drag && drag.from.id !== c.id && (drag.co === g.company.id || showAll)
    const canDrag = !moving && (own ? access.can('cards', 'edit') : showAll)
    // estimated monthly usage: one box per driver, the total under the card.
    // The figure: typed by hand (yellow) if any, else last month's fuel record (green).
    const est = g.estimates
    const rec = new Proxy({}, { get: (_, k) => recordOf(g, k) })
    const canEst = Boolean(est) && (own ? access.can('cards', 'edit') : showAll)
    const keys = [...ids, ...named.map((n) => `named:${n.id}`)]
    const typed = (k) => (est && est[k] != null ? est[k] : null)
    const value = (k) => typed(k) ?? (rec[k] != null ? Math.round(rec[k]) : null)
    const estTotal = keys.reduce((t, k) => t + (value(k) || 0), 0)
    const estAny = keys.some((k) => value(k) != null)
    const quota = c.subsidy_litres != null ? Number(c.subsidy_litres) : null
    const estBox = (key, who) => {
      const v = value(key)
      const tone = typed(key) != null ? BY_HAND : v != null ? FROM_RECORD : 'border-slate-200 bg-white'
      const about = typed(key) != null ? `typed by hand${rec[key] != null ? ` (fuel record of ${monthLabel(LAST_MONTH)}: ${num(rec[key], 0)} L; clear the box to use it)` : ''}` : v != null ? `from the fuel record of ${monthLabel(LAST_MONTH)}` : 'no fuel record last month'
      if (!est && v == null) return null
      return canEst ? (
        <input
          key={`${key}:${v ?? ''}:${typed(key) != null}`}
          type="number"
          min="0"
          step="1"
          inputMode="decimal"
          defaultValue={v ?? ''}
          onBlur={(e) => setEstimate(g, key, e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          placeholder="L"
          title={`Estimated monthly usage of ${who} (litres): ${about}`}
          aria-label={`Estimated monthly usage of ${who} in litres, ${about}`}
          className={`h-6 w-12 shrink-0 rounded border px-1 text-right text-[11px] tabular-nums text-slate-800 focus:border-brand focus:outline-none ${tone}`}
        />
      ) : (
        v != null && (
          <span className={`shrink-0 rounded border px-1 tabular-nums text-slate-700 ${tone}`} title={`Estimated monthly usage of ${who}: ${about}`}>
            {num(v, 0)} L
          </span>
        )
      )
    }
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
          vehicle={c.vehicle_id ? [c.vehicle_id, ...(c.extra_vehicle_ids || [])].map((id) => vById.get(id)?.reg_no || vById.get(id)?.name).filter(Boolean).join(' + ') : null}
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
                className={`flex items-center gap-1 rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-700 ${canDrag ? 'hover:border-brand/50' : ''} ${
                  drag?.uid === uid && drag?.from.id === c.id ? 'opacity-40' : ''
                }`}
              >
                {/* the name is what is dragged (the litres box beside it stays a normal box to type in) */}
                <span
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
                  className={`flex min-w-0 flex-1 items-center gap-1.5 ${canDrag ? 'cursor-grab active:cursor-grabbing' : ''}`}
                  title={canDrag ? 'Drag to another fleet card to move this driver' : undefined}
                >
                  {canDrag && <span className="shrink-0 text-slate-300" aria-hidden="true">⠿</span>}
                  <span className="min-w-0 flex-1 truncate">{p ? personLabel(p) : 'Unknown user'}</span>
                  {uid === c.driver_id && <span className="shrink-0 text-amber-500" title="Main driver">★</span>}
                </span>
                {estBox(uid, p ? personLabel(p) : 'this driver')}
              </li>
            )
          })}
          {named.map((n) => (
            <li key={n.id} className="flex items-center gap-1 rounded-md border border-amber-100 bg-amber-50/60 px-1.5 py-1 text-[11px] text-slate-700" title="Name only (no account yet)">
              <span className="min-w-0 flex-1 truncate">{n.name}</span>
              <span className="shrink-0 text-[9px] font-semibold uppercase text-amber-700">Name</span>
              {estBox(`named:${n.id}`, n.name)}
            </li>
          ))}
        </ul>
        {/* the drivers' estimates summed up, against the card's monthly quota */}
        {keys.length > 0 && (canEst || estAny) && (
          <p className="mt-1 flex items-baseline justify-between gap-2 border-t border-slate-200 px-2 pt-1 text-[11px]" title="Estimated monthly usage of this card's drivers, added up">
            <span className="font-semibold text-slate-600">Est. / month</span>
            <span className={`tabular-nums ${quota != null && estTotal > quota ? 'font-bold text-red-600' : 'font-semibold text-slate-800'}`}>
              {num(estTotal, 0)} L{quota != null && <span className="font-normal text-slate-500"> / {num(quota, 0)} L</span>}
            </span>
          </p>
        )}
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
        {/* what the colours of the litres boxes mean */}
        {!loading && groups.some((g) => g.estimates || g.record) && (
          <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-100 pt-3 text-xs text-slate-600">
            <span className="font-semibold text-slate-700">Estimated monthly usage (L):</span>
            <span className="inline-flex items-center gap-1.5">
              <span className={`inline-block h-3.5 w-6 rounded border ${FROM_RECORD}`} /> From the fuel record of {monthLabel(LAST_MONTH)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className={`inline-block h-3.5 w-6 rounded border ${BY_HAND}`} /> Typed by hand (clear the box to go back to the record)
            </span>
          </p>
        )}
      </Card>

      {/* Diesel subsidy application: summary of every card being applied for; the page has the details */}
      {!loading && <SubsidyBox groups={groups} showAll={showAll} everyone={everyone} canEdit={(g) => (g.company.id === company.id ? access.can('cards', 'edit') : showAll)} onStep={setStep} />}
    </div>
  )
}

// Short column titles for the steps of a subsidy application (the full name is the tooltip)
const STEP_TITLE = {
  vehicle_sticker: 'Vehicle sticker',
  puspakom: 'Puspakom test',
  insurance: 'Convert insurance',
  road_tax: 'Renew road tax',
  subsidy_apply: 'Subsidy application',
  subsidy_awarded: 'Awarded subsidy',
  card_apply: 'Apply fleet card',
  card_tested: 'Tested fleet card',
  medical: 'Medical check',
  gdl: 'GDL course'
}
const STEP_GROUPS = [...new Set(CARD_CHECKLIST.map((i) => i.group))]

// Diesel subsidy application: every fleet card being applied for.
//   In progress: a row per card (company, reg no., driver), a column per step.
//     One click on a step: write a note for it (e.g. the date they are going).
//     Two clicks (double-click): the step is ticked done (or unticked) at once.
//   Status: In progress; once every step is ticked the card moves to the list below.
//   Completed: the cards whose application is finished (every step ticked), in a list below.
// Both follow the page: this company, or with Consolidate every company of the
// business the person has fleet card access to.
function SubsidyBox({ groups, showAll, everyone, canEdit, onStep }) {
  const [noting, setNoting] = useState(null) // { a, step } whose note is being written
  const [viewing, setViewing] = useState(null) // a completed application whose record is shown
  const clickTimer = useRef(null)
  const apps = groups.flatMap((g) => {
    const vById = new Map(g.vehicles.map((v) => [v.id, v]))
    const local = new Map(g.people.map((p) => [p.user_id, p]))
    return g.cards.filter(isSubsidyApp).map((card) => {
      const uid = card.driver_id || card.driver_ids?.[0]
      const person = uid ? local.get(uid) || everyone.get(uid) : null
      const named = (g.named || []).find((n) => n.card_id === card.id)
      const vehicle = vById.get(card.vehicle_id)
      return { g, card, company: g.company, reg: vehicle ? vehicle.reg_no || vehicle.name : 'No vehicle', driver: person ? personLabel(person) : named?.name || '' }
    })
  })
  const byReg = (a, b) => String(a.reg).localeCompare(String(b.reg))
  // complete = every step ticked
  const isDone = (card) => checklistDone(card) === CARD_CHECKLIST.length
  const open = apps.filter((a) => !isDone(a.card)).sort((a, b) => checklistDone(a.card) - checklistDone(b.card) || byReg(a, b))
  const completed = apps.filter((a) => isDone(a.card)).sort((a, b) => String(a.company.name).localeCompare(String(b.company.name)) || byReg(a, b))
  // the day the last step was done
  const finishedOn = (card) => CARD_CHECKLIST.map((i) => card.checklist?.[i.key]?.date || '').sort().pop() || ''
  // one click = the note; two clicks = tick. The single click waits a moment for a second one.
  const click = (a, i) => {
    clearTimeout(clickTimer.current)
    clickTimer.current = setTimeout(() => setNoting({ a, step: i }), 260)
  }
  const doubleClick = (a, i) => {
    clearTimeout(clickTimer.current)
    onStep(a.g, a.card, i.key, { done: !a.card.checklist?.[i.key]?.done })
  }
  const who = (a) => (
    <>
      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{a.company.name}</td>
      <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-800">{a.reg}</td>
      <td className="px-3 py-2 text-slate-700">{a.driver || <span className="text-slate-400">No driver</span>}</td>
    </>
  )
  const whoHead = (rowSpan) => (
    <>
      {['Company', 'Reg no.', 'Driver'].map((t) => (
        <th key={t} rowSpan={rowSpan} className="border-b border-slate-200 px-3 py-2 text-left align-bottom text-xs">
          {t}
        </th>
      ))}
    </>
  )
  return (
    <Card className="p-4 sm:p-5">
      <h3 className="mb-3 font-semibold text-slate-800">Diesel subsidy application</h3>
      {open.length === 0 ? (
        <p className="text-sm text-slate-400">{apps.length ? 'Every application is completed.' : 'No application yet.'}</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[1100px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  {whoHead(2)}
                  {STEP_GROUPS.map((gr) => (
                    <th key={gr} colSpan={CARD_CHECKLIST.filter((i) => i.group === gr).length} className="border-b border-l border-slate-200 px-2 py-1 text-center">
                      {gr}
                    </th>
                  ))}
                  <th rowSpan={2} className="border-b border-l border-slate-200 px-3 py-2 text-center align-bottom text-xs">
                    Status
                  </th>
                </tr>
                <tr className="bg-slate-50 text-[10px] font-semibold leading-tight text-slate-600">
                  {CARD_CHECKLIST.map((i) => (
                    <th key={i.key} className="w-[78px] border-b border-l border-slate-200 px-1 py-1.5 text-center align-bottom font-semibold normal-case" title={i.label}>
                      {STEP_TITLE[i.key] || i.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {open.map((a) => {
                  const n = checklistDone(a.card)
                  const edit = canEdit(a.g)
                  return (
                    <tr key={a.card.id} className="align-top hover:bg-slate-50/60">
                      {who(a)}
                      {CARD_CHECKLIST.map((i) => {
                        const it = a.card.checklist?.[i.key] || {}
                        const inner = (
                          <>
                            <span className={`mx-auto flex h-6 w-6 items-center justify-center rounded-full border-2 ${it.done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white text-transparent'}`}>
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M5 12.5l4.5 4.5L19 7.5" />
                              </svg>
                            </span>
                            {it.note && <span className={`mt-0.5 block max-w-[72px] break-words text-[10px] leading-tight ${it.done ? 'text-slate-500' : 'font-medium text-amber-800'}`}>{it.note}</span>}
                          </>
                        )
                        const tip = `${i.label}: ${it.done ? `done${it.date ? ` on ${day(it.date)}` : ''}` : 'not done'}${it.note ? ` · ${it.note}` : ''}`
                        return (
                          <td key={i.key} className={`border-l border-slate-100 px-1 py-1.5 text-center ${it.done ? 'bg-emerald-50/50' : it.note ? 'bg-amber-50/70' : ''}`}>
                            {edit ? (
                              <button
                                type="button"
                                onClick={() => click(a, i)}
                                onDoubleClick={() => doubleClick(a, i)}
                                className="w-full select-none rounded-lg p-0.5 hover:bg-white/70 hover:ring-2 hover:ring-brand/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                                title={`${tip}. Click: write a note. Double-click: mark it ${it.done ? 'not done' : 'done'}.`}
                                aria-label={`${a.reg}: ${i.label}`}
                                aria-pressed={Boolean(it.done)}
                              >
                                {inner}
                              </button>
                            ) : (
                              <span title={tip}>{inner}</span>
                            )}
                          </td>
                        )
                      })}
                      <td className="whitespace-nowrap border-l border-slate-100 px-3 py-2 text-center text-xs font-semibold tabular-nums text-slate-700">
                        {n === CARD_CHECKLIST.length ? <span className="text-emerald-700">Complete</span> : <span className="text-amber-700">In progress</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* The applications that are finished */}
      {completed.length > 0 && (
        <div className="mt-5">
          <h4 className="mb-2 text-sm font-semibold text-slate-800">
            Completed
          </h4>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  {whoHead(1)}
                  <th className="border-b border-slate-200 px-3 py-2 text-left text-xs">Fleet card no.</th>
                  <th className="border-b border-slate-200 px-3 py-2 text-left text-xs">Completed on</th>
                  <th className="w-12 border-b border-slate-200 px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {completed.map((a) => (
                  <tr key={a.card.id} className="hover:bg-slate-50/60">
                    {who(a)}
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">{a.card.card_no || '—'}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-slate-700">
                      <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 align-[-2px] text-white">
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M5 12.5l4.5 4.5L19 7.5" />
                        </svg>
                      </span>
                      {finishedOn(a.card) ? day(finishedOn(a.card)) : '—'}
                    </td>
                    <td className="px-2 py-1 text-center">
                      <button
                        type="button"
                        onClick={() => setViewing(a)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-brand"
                        title="View the application record"
                        aria-label={`View the application record of ${a.reg}`}
                      >
                        <IconEye width={18} height={18} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {viewing && <ApplicationRecord a={viewing} own={viewing.company.id === groups[0]?.company.id} onClose={() => setViewing(null)} />}
      {noting && (
        <StepNoteModal
          title={`${noting.a.reg} · ${noting.step.label}`}
          item={noting.a.card.checklist?.[noting.step.key] || {}}
          onClose={() => setNoting(null)}
          onSave={(change) => {
            onStep(noting.a.g, noting.a.card, noting.step.key, change)
            setNoting(null)
          }}
        />
      )}
    </Card>
  )
}

// A finished application's record (eye button in Completed): the card, and every
// step with the day it was done and its note. Kept on the fleet card itself
// (machinery_diesel_cards.checklist), so the card page shows the same.
function ApplicationRecord({ a, own, onClose }) {
  const c = a.card
  return (
    <Modal open wide onClose={onClose} title={`Diesel subsidy application · ${a.reg}`}>
      <dl className="mb-4 grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-slate-50 px-4 py-3 text-sm sm:grid-cols-4">
        {[
          ['Company', a.company.name],
          ['Reg no.', a.reg],
          ['Driver', a.driver || '—'],
          ['Fleet card no.', c.card_no || '—'],
          ['Fuel station', c.provider || '—'],
          ['Subsidy quota', c.subsidy_litres != null ? `${num(c.subsidy_litres, 0)} L / month` : '—'],
          ['Licence expiry', c.licence_expiry ? day(c.licence_expiry) : '—']
        ].map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{k}</dt>
            <dd className="truncate font-medium text-slate-800">{v}</dd>
          </div>
        ))}
      </dl>
      {STEP_GROUPS.map((gr) => (
        <div key={gr} className="mb-3">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{gr}</p>
          <ol className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {CARD_CHECKLIST.filter((i) => i.group === gr).map((i) => {
              const it = c.checklist?.[i.key] || {}
              return (
                <li key={i.key} className="flex items-start gap-3 px-3 py-2 text-sm">
                  <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${it.done ? 'bg-emerald-600 text-white' : 'border-2 border-slate-300 text-transparent'}`}>
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-slate-800">{i.label}</span>
                    {it.note && <span className="block whitespace-pre-wrap text-xs text-slate-500">{it.note}</span>}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-slate-600">{it.date ? day(it.date) : it.done ? 'Done' : 'Not done'}</span>
                </li>
              )
            })}
          </ol>
        </div>
      ))}
      <div className="mt-4 flex justify-end gap-2">
        <Link
          to={own ? `/diesel/cards/${c.id}` : `/diesel/cards/${c.id}?co=${a.company.id}&cons=1`}
          className="inline-flex h-10 items-center rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          Open fleet card
        </Link>
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  )
}

// The note of one step of an application (one click on the step): e.g. the date they are going.
// The step can be ticked done from here too.
function StepNoteModal({ title, item, onClose, onSave }) {
  const [note, setNote] = useState(item.note || '')
  return (
    <Modal open onClose={onClose} title={title}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSave({ note })
        }}
        className="space-y-3"
      >
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Note (for example the date they are going)</span>
          <input autoFocus maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} placeholder="e.g. Going on 5 Dec" />
        </label>
        <p className="text-xs text-slate-500">{item.done ? `This step is done${item.date ? ` (${day(item.date)})` : ''}.` : 'This step is not done yet.'}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => onSave({ note, done: !item.done })}>
            {item.done ? 'Save and untick' : 'Save and tick done'}
          </Button>
          <Button type="submit" size="sm">
            Save note
          </Button>
        </div>
      </form>
    </Modal>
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

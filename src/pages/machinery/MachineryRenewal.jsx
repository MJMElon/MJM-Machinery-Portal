import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import MachinePage from './MachinePage.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import { Badge, Button, Card, Modal, Spinner, TextInput } from '../../components/ui.jsx'
import { IconClock, IconImage, IconPlus, IconTrash } from '../../components/icons.jsx'
import { Float } from '../../components/CaseActionInfo.jsx'
import { readRenewalDoc } from '../../lib/renewalDoc.js'
import {
  RENEWAL_DUE_DEFAULT,
  RENEWAL_KINDS,
  getMasterSetting,
  daysLeft,
  deleteRenewal,
  expiryOf,
  isPdf,
  listInsurers,
  listMachines,
  listRenewals,
  machineFileUrl,
  machineNo,
  machineStatus,
  removeMachineFile,
  saveInsurer,
  saveRenewal,
  uploadMachineFile,
  useCmmsAccess
} from '../../lib/cmms.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { listLocations } from '../../lib/companies.js'
import { useCmmsScope } from './CmmsLayout.jsx'
import { day, money, today } from '../../lib/format.js'

// Machinery Renewal: every machine with its insurance, road tax and Puspakom
// cover — last renewal, expiry, days left — and a dialog to record a renewal
// (reference no., routine months, amounts, document, and for insurance the
// insurance company). Renewals are kept as history; the newest one is what the
// Machinery Profile shows.
// Order of the list: what needs attention first. Expired or due within
// its countdown days: insurance first (soonest first), then road tax, then Puspakom;
// after those, the machines whose covers are all far off (soonest first);
// machines with no record at all come last.
// The countdown days of each kind come from Master Setting → Insurance Master Setting.
// Machines filter: the value of a machine's type / brand / model, and whether it fits the choice
const val = (m, k) => String((k === 'type' ? m.machine_type : m[k]) || '').trim().toUpperCase()
const fits = (m, pick) => ['type', 'brand', 'model'].every((k) => !pick[k] || val(m, k) === pick[k])
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// The order of the Machinery list by kind of machine, read from the machine's Type.
const KIND_ORDER = [/heavy|excavator|bulldozer|loader|backhoe|crane|forklift/i, /lorry|van|bus/i, /tractor/i, /light|pickup|motor|car\b/i, /gen(erator)?\s?set|generator/i]
const kindOrder = (m) => {
  const i = KIND_ORDER.findIndex((re) => re.test(m.machine_type || ''))
  return i < 0 ? KIND_ORDER.length : i
}
export default function MachineryRenewal() {
  const { current, companies } = useCompany()
  const { scope } = useCmmsScope()
  const all = scope === 'all' // All companies (side tab): every company's machines, to look at; changes are made in the chosen company
  const access = useCmmsAccess(current?.id)
  const [machines, setMachines] = useState([])
  const [renewals, setRenewals] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [insurers, setInsurers] = useState([])
  const [dueDays, setDueDays] = useState(RENEWAL_DUE_DEFAULT)
  useEffect(() => {
    getMasterSetting('renewal_due_days').then((v) => setDueDays({ ...RENEWAL_DUE_DEFAULT, ...v }))
  }, [])
  const dueIn = (m, k) => {
    const d = cover(m, k).days
    return d != null && d <= dueDays[k]
  }
  const [dialog, setDialog] = useState(null) // { machine, kind }
  const [profile, setProfile] = useState(null) // machine profile in the floating window: { mode: 'view' | 'edit' | 'new', id }
  const [pick, setPick] = useState({ type: '', brand: '', model: '' }) // Machines filter: type → brand → model
  const [filterOpen, setFilterOpen] = useState(false)
  const filterBtn = useRef(null)
  const [statusPick, setStatusPick] = useState('active') // Filter → Status: 'active' (not inactive) | 'inactive' | 'all'
  const inStatus = (m) => statusPick === 'all' || (machineStatus(m) === 'inactive') === (statusPick === 'inactive')
  // Filter → Location: tick one or more ('none' = machines with no location; none ticked = every location)
  const [locations, setLocations] = useState([])
  const [locPick, setLocPick] = useState([])
  const inLoc = (m) => !locPick.length || locPick.includes(locations.some((l) => l.id === m.location_id) ? m.location_id : 'none')
  const tickLoc = (id) => (setLocPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])), setPick({ type: '', brand: '', model: '' }))
  const navigate = useNavigate()

  const load = useCallback(async () => {
    if (!current) return
    try {
      const ids = all ? companies.filter((c) => c.cmms_enabled).map((c) => c.id) : [current.id]
      if (!ids.includes(current.id)) ids.push(current.id)
      const each = (fn) => Promise.all(ids.map((id) => fn(id).catch((e) => (id === current.id ? Promise.reject(e) : [])))).then((lists) => lists.flat())
      const [m, r, ins, ls] = await Promise.all([
        each(listMachines),
        each(listRenewals),
        listInsurers().catch(() => []),
        each((id) => listLocations(id).then((list) => list.filter((l) => l.is_active !== false).map((l) => ({ ...l, company_id: id }))))
      ])
      setMachines(m)
      setLocations(ls)
      setRenewals(r)
      setInsurers(ins)
      setError('')
    } catch (e) {
      setError(e.message || 'Could not load.')
    } finally {
      setLoading(false)
    }
  }, [current, all, companies])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  const canEdit = access.can('machines', 'edit') || access.can('machines', 'add')
  const cover = (m, kind) => ({ from: m[`${kind}_from`], to: m[`${kind}_to`], ref: m[`${kind}_no`], days: daysLeft(m[`${kind}_to`]) })

  // The choices of the Machines filter come from the machines themselves, and each one narrows
  // the next: a type lists only its brands, a type + brand only their models.
  const listed = machines.filter((m) => inStatus(m) && inLoc(m))
  const choices = (k, upTo) => [...new Set(listed.filter((m) => fits(m, upTo)).map((m) => val(m, k)).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const types = choices('type', {})
  const brands = choices('brand', { type: pick.type })
  const models = choices('model', { type: pick.type, brand: pick.brand })
  const picked = Object.values(pick).filter(Boolean).length + (statusPick !== 'active' ? 1 : 0) + locPick.length
  // Location choices: the locations that have a machine in the list (Status applies), with how many
  const locCount = (id) => machines.filter((m) => inStatus(m) && (id === 'none' ? !locations.some((l) => l.id === m.location_id) : m.location_id === id)).length
  const locChoices = locations.filter((l) => locCount(l.id) > 0)

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    // Active and insurance-only machines are tracked; inactive ones are not.
    const list = machines.filter((m) => inStatus(m) && inLoc(m) && fits(m, pick) && (!t || [m.name, m.reg_no, machineNo(m), m.brand, m.model].some((v) => String(v || '').toLowerCase().includes(t))))
    const rank = (m) => {
      const days = RENEWAL_KINDS.map((k) => cover(m, k.key).days)
      // the first kind (insurance, road tax, Puspakom) that is expired or due soon
      const due = RENEWAL_KINDS.findIndex((k) => dueIn(m, k.key))
      if (due >= 0) return [due, days[due]]
      const known = days.filter((d) => d != null)
      return known.length ? [RENEWAL_KINDS.length, Math.min(...known)] : [RENEWAL_KINDS.length + 1, 0]
    }
    const ranks = new Map(list.map((m) => [m.id, rank(m)]))
    // Machines not due: by kind (heavy machines, lorries, tractors, light vehicles, gensets, the rest),
    // then by type and name. Machines due stay soonest first.
    const due = (m) => ranks.get(m.id)[0] < RENEWAL_KINDS.length
    const byName = (a, b) => String(a.name || a.reg_no).localeCompare(String(b.name || b.reg_no))
    return list.sort((a, b) =>
      due(a) || due(b)
        ? ranks.get(a.id)[0] - ranks.get(b.id)[0] || ranks.get(a.id)[1] - ranks.get(b.id)[1] || byName(a, b)
        : kindOrder(a) - kindOrder(b) || String(a.machine_type || '').localeCompare(String(b.machine_type || '')) || byName(a, b)
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [machines, q, pick, statusPick, locPick, locations, dueDays])
  const isDue = (m) => RENEWAL_KINDS.some((k) => dueIn(m, k.key))
  const groups = [
    ['Due for renewal', rows.filter(isDue)],
    ['Machinery list', rows.filter((m) => !isDue(m))]
  ].filter(([, list]) => list.length)
  const companyName = useMemo(() => new Map(companies.map((c) => [c.id, c.short_name || c.name])), [companies])
  // Location column: only when a company shown has more than one location
  const locsOf = (coId) => locations.filter((l) => l.company_id === coId).length
  const showLoc = all ? companies.some((c) => locsOf(c.id) > 1) : locsOf(current?.id) > 1
  const locById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  const cols = 3 + RENEWAL_KINDS.length * 2 + (all ? 1 : 0) + (showLoc ? 1 : 0)

  return (
    <div className="space-y-4">
      {all && <PageHeader title="All companies" />}
      {error && <p className="rounded-xl bg-red-100 p-3 text-sm text-red-700">{error}</p>}

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-end gap-2 border-b border-slate-200 px-5 py-3">
          <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search reg no. / code…" className="h-10 sm:w-64" />
          {access.can('machines', 'add') && (
            <button type="button" onClick={() => setProfile({ mode: 'new' })} aria-label="New machine" title="New machine" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand text-white hover:bg-brand-dark">
              <IconPlus width={18} height={18} />
            </button>
          )}
        </div>
        {loading ? (
          <div className="flex justify-center py-12 text-brand">
            <Spinner className="h-7 w-7" />
          </div>
        ) : rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">{machines.length ? 'Nothing matches the search or filter.' : 'No machines yet. Add one with the + button.'}{picked > 0 && <button type="button" onClick={() => setPick({ type: '', brand: '', model: '' })} className="ml-2 font-semibold text-brand underline">Clear filter</button>}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] table-fixed text-sm">
              {/* the three covers take the same width */}
              <colgroup>
                <col className="w-12" />
                <col />
                {all && <col />}
                {showLoc && <col className="w-[150px]" />}
                {RENEWAL_KINDS.map((k) => [<col key={k.key + 'e'} className="w-[128px]" />, <col key={k.key + 'd'} className="w-[88px]" />])}
                <col className="w-2" />
              </colgroup>
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th rowSpan={2} className="px-4 py-2.5">#</th>
                  {all && <th rowSpan={2} className="px-3 py-2.5">Company</th>}
                  <th rowSpan={2} className="px-3 py-2.5">
                    <span className="flex items-center gap-2">
                      Machines
                      <button
                        type="button"
                        ref={filterBtn}
                        onClick={() => setFilterOpen((v) => !v)}
                        aria-label="Filter machines"
                        title="Filter by status, location, type, brand and model"
                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold normal-case tracking-normal ${picked ? 'border-brand bg-brand-light text-brand-dark' : 'border-slate-300 bg-white text-slate-600 hover:border-brand hover:text-brand'}`}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M3 5h18l-7 8v6l-4-2v-4z" />
                        </svg>
                        Filter{picked ? ` (${picked})` : ''}
                      </button>
                    </span>
                  </th>
                  {showLoc && <th rowSpan={2} className="px-3 py-2.5">Location</th>}
                  {RENEWAL_KINDS.map((k) => (
                    <th key={k.key} colSpan={2} className="border-l border-slate-200 px-3 py-2.5 text-center">
                      {k.label}
                    </th>
                  ))}
                  <th rowSpan={2} className="px-3 py-2.5" />
                </tr>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {RENEWAL_KINDS.map((k) => (
                    <HeadCells key={k.key} />
                  ))}
                </tr>
              </thead>
              {groups.map(([title, list]) => (
                <tbody key={title} className="divide-y divide-slate-100">
                  <tr className="border-y border-slate-200 bg-slate-100">
                    <th colSpan={cols} className="px-4 py-2 text-left text-sm font-bold text-slate-800">
                      {title}
                    </th>
                  </tr>
                  {list.map((m, i) => (
                    // yellow: something is expired or must be renewed within its countdown days
                    <tr key={m.id} className={isDue(m) ? 'bg-amber-100/70 hover:bg-amber-100' : 'hover:bg-slate-50/60'}>
                      <td className="px-4 py-2 text-slate-500">{i + 1}</td>
                      {all && <td className="px-3 py-2 text-slate-600">{companyName.get(m.company_id) || ''}</td>}
                      <td className="px-3 py-2">
                        {/* The machine's profile opens from This company only; All companies is a list to look at */}
                        {all || m.company_id !== current.id ? (
                          <span className="text-sm font-semibold text-slate-800">{m.name || m.reg_no}</span>
                        ) : (
                          <button type="button" onClick={() => setProfile({ mode: 'view', id: m.id })} title="Open the machine profile" className="text-left text-sm font-semibold text-slate-800 hover:text-brand hover:underline">
                            {m.name || m.reg_no}
                          </button>
                        )}
                        {/* the code (Code / name) first, the car plate under it when there is one */}
                        {m.name && m.reg_no && m.reg_no !== m.name && <span className="block text-xs text-slate-500">{m.reg_no}</span>}
                      </td>
                      {showLoc && (
                        <td className="px-3 py-2 text-sm text-slate-700" title={locById.get(m.location_id)?.name || ''}>
                          {locById.get(m.location_id)?.short_name || locById.get(m.location_id)?.name || '—'}
                        </td>
                      )}
                      {RENEWAL_KINDS.map((k) => (
                        <CoverCells key={k.key} c={cover(m, k.key)} onEdit={canEdit && m.company_id === current.id ? () => setDialog({ machine: m, kind: k.key }) : null} />
                      ))}
                      <td className="px-3 py-2" />
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        )}
      </Card>

      {/* Machines filter: type, then brand, then model; each list follows the choice above it */}
      {filterOpen && (
        <Float anchor={filterBtn} side="bottom" onClose={() => setFilterOpen(false)} role="dialog" label="Filter machines" className="w-72 space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-xl">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Status</span>
            <select value={statusPick} onChange={(e) => setStatusPick(e.target.value)} className={cls}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="all">All</option>
            </select>
          </label>
          {(locChoices.length > 0 || locPick.length > 0) && (
            <fieldset>
              <legend className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Location</legend>
              <div className="max-h-44 space-y-0.5 overflow-y-auto rounded-lg border border-slate-200 p-1.5">
                {[...locChoices.map((l) => [l.id, `${all ? `${companyName.get(l.company_id) || ''} · ` : ''}${l.name || l.short_name}`]), ...(locCount('none') > 0 ? [['none', 'No location']] : [])].map(([id, label]) => (
                  <label key={id} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-1.5 text-sm text-slate-700 hover:bg-slate-50">
                    <input type="checkbox" className="h-4 w-4" checked={locPick.includes(id)} onChange={() => tickLoc(id)} />
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    <span className="text-xs tabular-nums text-slate-500">{locCount(id)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {[
            ['type', 'Type', types],
            ['brand', 'Brand', brands],
            ['model', 'Model', models]
          ].map(([k, label, list]) => (
            <label key={k} className="block">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>
              <select
                value={pick[k]}
                onChange={(e) => setPick((p) => (k === 'type' ? { type: e.target.value, brand: '', model: '' } : k === 'brand' ? { ...p, brand: e.target.value, model: '' } : { ...p, model: e.target.value }))}
                className={cls}
              >
                <option value="">All</option>
                {list.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <button type="button" disabled={!picked} onClick={() => (setPick({ type: '', brand: '', model: '' }), setStatusPick('active'), setLocPick([]))} className="text-sm font-semibold text-brand underline disabled:text-slate-400 disabled:no-underline">
            Clear filter
          </button>
        </Float>
      )}

      {/* The machine profile, in a floating window over the list */}
      {profile && (
        <Modal open wide="xl" onClose={() => { setProfile(null); load() }}>
          <div className="pr-8">
            <MachinePage
              key={`${profile.mode}-${profile.id || ''}`}
              mode={profile.mode}
              machineId={profile.id}
              float={(to) => {
                const [, id, edit] = to.match(/^\/cmms\/machines(?:\/([^/]+))?(?:\/(edit))?$/) || []
                setProfile(id ? { mode: edit ? 'edit' : 'view', id } : null)
                load()
              }}
            />
          </div>
        </Modal>
      )}

      {dialog && (
        <RenewalDialog
          company={current}
          machine={dialog.machine}
          kind={dialog.kind}
          insurers={insurers}
          onInsurers={setInsurers}
          history={renewals.filter((r) => r.machine_id === dialog.machine.id && r.kind === dialog.kind)}
          canEdit={canEdit}
          canDelete={access.can('machines', 'delete')}
          onClose={() => setDialog(null)}
          onSaved={load}
        />
      )}
    </div>
  )
}

const cls = 'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30 disabled:bg-slate-100'
function Field({ label, children }) {
  return (
    <label className="grid grid-cols-[170px_minmax(0,1fr)] items-center gap-3 py-1.5">
      <span className="text-sm font-semibold text-slate-700">{label}</span>
      {children}
    </label>
  )
}

// A date as day · month · year in three fixed-width parts, so every row lines up.
function DateText({ d }) {
  const [yy, mm, dd] = String(d).slice(0, 10).split('-')
  const mon = MONTHS[Number(mm) - 1] || ''
  return (
    <span className="inline-grid grid-cols-[1.4rem_2rem_2.6rem] gap-x-1 tabular-nums">
      <span className="text-right">{dd}</span>
      <span className="text-center">{mon}</span>
      <span className="text-left">{yy}</span>
    </span>
  )
}

// A renewal's document in a floating window: photo or PDF.
function DocWindow({ path, onClose }) {
  const [url, setUrl] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let on = true
    machineFileUrl(path, 600)
      .then((u) => on && (u ? setUrl(u) : setError('Could not open the file.')))
      .catch((e) => on && setError(e.message || 'Could not open the file.'))
    return () => {
      on = false
    }
  }, [path])
  return (
    <Modal open wide="xl" onClose={onClose} title="Attached document">
      {error ? (
        <p className="rounded-lg bg-red-100 p-3 text-sm text-red-700">{error}</p>
      ) : !url ? (
        <div className="flex justify-center py-12 text-brand">
          <Spinner className="h-7 w-7" />
        </div>
      ) : isPdf(path) ? (
        <iframe src={url} title="Attached document" className="h-[75dvh] w-full rounded-lg border border-slate-200" />
      ) : (
        <img src={url} alt="Attached document" className="mx-auto max-h-[75dvh] rounded-lg object-contain" />
      )}
    </Modal>
  )
}

function HeadCells() {
  return (
    <>
      <th className="border-l border-slate-200 px-3 py-1.5 text-center">Expiry</th>
      <th className="px-3 py-1.5 text-center">Days left</th>
    </>
  )
}

// Expiry and days left. The date is the way in: a click opens the renewal window.
// Days-left chip: green (> 90 days), amber (≤ 90), red (expired); no record: "-".
function CoverCells({ c, onEdit }) {
  const chip =
    c.days == null ? (
      <span className="text-slate-500">-</span>
    ) : c.days < 0 ? (
      <Badge color="red">Expired</Badge>
    ) : (
      <span className={`inline-flex min-w-12 justify-center rounded-md px-2 py-0.5 text-xs font-bold ${c.days <= 90 ? 'bg-amber-400 text-amber-950' : 'bg-green-500 text-white'}`}>{c.days}</span>
    )
  const text = c.to ? <DateText d={c.to} /> : '-'
  return (
    <>
      <td className="border-l border-slate-200 px-1 py-1 text-center">
        {onEdit ? (
          <button
            type="button"
            onClick={onEdit}
            title={c.to ? 'Open the renewal' : 'Record a renewal'}
            className="min-h-9 w-full rounded-lg px-2 text-sm font-semibold tabular-nums text-slate-800 underline decoration-slate-300 decoration-dotted underline-offset-4 hover:bg-brand-light hover:text-brand-dark hover:decoration-brand"
          >
            {text}
          </button>
        ) : (
          <span className="text-sm font-semibold tabular-nums text-slate-800">{text}</span>
        )}
      </td>
      <td className="px-3 py-2 text-center">{chip}</td>
    </>
  )
}

// Record a renewal (like the old CMMS "Edit Renewal …" dialog), with history.
function RenewalDialog({ company, machine, kind, insurers, onInsurers, history, canEdit, canDelete, onClose, onSaved }) {
  const forType = (i) => Boolean(machine.machine_type && (i.machine_types || []).some((t) => t.toLowerCase() === machine.machine_type.toLowerCase()))
  const def = RENEWAL_KINDS.find((k) => k.key === kind)
  const latest = history[0]
  // the History card lists the earlier renewals; the current one is shown on the dialog itself
  const earlier = history.slice(1)
  const latestInsurer = latest?.insurer_id ? insurers.find((i) => i.id === latest.insurer_id)?.name : ''
  const [f, setF] = useState({
    ref_no: machine[`${kind}_no`] || latest?.ref_no || '',
    months: machine[`${kind}_months`] || latest?.months || (kind === 'puspakom' ? 6 : 12),
    insured_amount: latest?.insured_amount ?? machine.insurance_amount ?? '',
    premium: latest?.premium ?? machine.insurance_premium ?? '',
    // the company of the last renewal: usually renewed with the same one
    insurer_id: latest?.insurer_id && insurers.some((i) => i.id === latest.insurer_id) ? latest.insurer_id : '',
    last_date: today(),
    doc_path: '',
    notes: ''
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false) // the small 'new insurance company' form
  const [showHistory, setShowHistory] = useState(false)
  const historyBtn = useRef(null)
  const [viewDoc, setViewDoc] = useState(null) // path of the document open in the floating window
  const [over, setOver] = useState(false) // a file is dragged over the drop box
  const [read, setRead] = useState('') // what the dropped document filled in
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const expiry = expiryOf(f.last_date, f.months)

  // A dropped / chosen document: attached to the renewal, and read to fill in what it says
  // (policy no., period, insurance company, amounts). The figures are a draft to check.
  async function pickDoc(file) {
    if (!file) return
    if (!/^image\//.test(file.type) && file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name || '')) return setError('Drop a PDF or a photo.')
    setBusy(true)
    setRead('')
    try {
      if (f.doc_path) removeMachineFile(f.doc_path)
      const path = await uploadMachineFile(company.id, file)
      setF((x) => ({ ...x, doc_path: path }))
      setError('')
      let found = {}
      try {
        found = await readRenewalDoc(file, insurers)
      } catch {
        // could not be read: the file is attached all the same
      }
      if (kind !== 'insurance') {
        delete found.insured_amount
        delete found.premium
        delete found.insurer_id
      }
      const names = { ref_no: 'reference no.', last_date: 'renewal date', months: 'routine', insurer_id: 'insurance company', insured_amount: 'insured amount', premium: 'premium' }
      const got = Object.keys(found)
      if (got.length) setF((x) => ({ ...x, ...found }))
      setRead(got.length ? `File attached. Filled in from it: ${got.map((k) => names[k]).join(', ')}. Please check them.` : 'File attached. Nothing could be read from it: fill in the details below.')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  async function save(e) {
    e.preventDefault()
    if (!f.last_date) return setError('Enter the last renewal date.')
    setBusy(true)
    setError('')
    try {
      await saveRenewal(company.id, {
        machine_id: machine.id,
        kind,
        ref_no: f.ref_no.trim() || null,
        months: Number(f.months) || 12,
        insured_amount: kind === 'insurance' && f.insured_amount !== '' ? Number(f.insured_amount) : null,
        premium: kind === 'insurance' && f.premium !== '' ? Number(f.premium) : null,
        // only sent when one is chosen (the column comes with the insurers migration)
        ...(kind === 'insurance' && f.insurer_id ? { insurer_id: f.insurer_id } : {}),
        last_date: f.last_date,
        expiry_date: expiry,
        doc_path: f.doc_path || null,
        notes: f.notes.trim() || null
      })
      await onSaved()
      onClose()
    } catch (e2) {
      setError(e2.message)
      setBusy(false)
    }
  }
  async function remove(r) {
    if (!window.confirm('Delete this renewal record?')) return
    try {
      await deleteRenewal(r.id)
      removeMachineFile(r.doc_path)
      await onSaved()
    } catch (e) {
      setError(e.message)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={
        <span className="flex items-center gap-2">
          Renewal — {def.label}
          <button
            type="button"
            ref={historyBtn}
            onClick={() => setShowHistory((v) => !v)}
            aria-pressed={showHistory}
            title={`Earlier ${def.label.toLowerCase()} renewals (${earlier.length})`}
            aria-label="History"
            className={`flex h-9 w-9 items-center justify-center rounded-lg border ${showHistory ? 'border-brand bg-brand-light text-brand-dark' : 'border-slate-200 text-slate-600 hover:border-brand hover:text-brand'}`}
          >
            <IconClock width={17} height={17} />
          </button>
        </span>
      }
    >
      <form onSubmit={save} className="space-y-2">
        {error && <p className="rounded-lg bg-red-100 p-2.5 text-sm text-red-700">{error}</p>}
        {/* History: a small card under the clock button — each renewal's expiry date and its document */}
        {showHistory && (
          <Float anchor={historyBtn} side="bottom" onClose={() => setShowHistory(false)} role="dialog" label="History" className="!z-[60] w-60 rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-xl">
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">History · expiry date</p>
            {earlier.length === 0 ? (
              <p className="text-sm text-slate-500">{history.length ? 'No earlier renewal.' : 'No renewal recorded yet.'}</p>
            ) : (
              <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto">
                {earlier.map((r) => (
                  <li key={r.id} className="flex items-center gap-1 py-1">
                    <span className="flex-1 font-medium text-slate-800">{r.expiry_date ? <DateText d={r.expiry_date} /> : '—'}</span>
                    <button
                      type="button"
                      disabled={!r.doc_path}
                      onClick={() => {
                        setShowHistory(false)
                        setViewDoc(r.doc_path)
                      }}
                      title={r.doc_path ? 'See the attached file' : 'No file attached'}
                      aria-label="See the attached file"
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-brand hover:bg-brand-light disabled:text-slate-300 disabled:hover:bg-transparent"
                    >
                      <IconImage width={17} height={17} />
                    </button>
                    {canDelete && (
                      <button type="button" onClick={() => remove(r)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600" aria-label="Delete" title="Delete this renewal">
                        <IconTrash width={15} height={15} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Float>
        )}
        {viewDoc && <DocWindow path={viewDoc} onClose={() => setViewDoc(null)} />}
        {/* The current (latest) renewal and its document, on the dialog itself; earlier ones are in History */}
        {latest && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-sm">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Current {def.label.toLowerCase()}</span>
              <span className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  disabled={!latest.doc_path}
                  onClick={() => setViewDoc(latest.doc_path)}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-brand hover:border-brand disabled:cursor-not-allowed disabled:text-slate-400 disabled:hover:border-slate-200"
                  title={latest.doc_path ? 'See the attached document' : 'No file attached'}
                >
                  <IconImage width={16} height={16} /> {latest.doc_path ? (isPdf(latest.doc_path) ? 'View the document (PDF)' : 'View the document (photo)') : 'No document attached'}
                </button>
                {canDelete && (
                  <button type="button" onClick={() => remove(latest)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600" aria-label="Delete" title="Delete this renewal">
                    <IconTrash width={15} height={15} />
                  </button>
                )}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2">
              {[
                [def.refLabel, latest.ref_no],
                ...(kind === 'insurance' ? [['Insurance company', latestInsurer]] : []),
                ['Last renewal', latest.last_date ? <DateText d={latest.last_date} /> : null],
                ['Expiry date', latest.expiry_date ? <DateText d={latest.expiry_date} /> : null],
                ...(kind === 'insurance'
                  ? [
                      ['Actual insured amount', latest.insured_amount != null ? `RM ${money(latest.insured_amount)}` : null],
                      ['Annual premium cost', latest.premium != null ? `RM ${money(latest.premium)}` : null]
                    ]
                  : [])
              ].map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{k}</dt>
                  <dd className="truncate font-semibold text-slate-800">{v || '-'}</dd>
                </div>
              ))}
            </dl>
            {canEdit && <p className="mt-2 text-xs text-slate-500">To record the next renewal, fill in the form below.</p>}
          </div>
        )}
        {/* Drop the document here: attached, and read to fill in the details */}
        {canEdit && (
          <label
            onDragOver={(e) => {
              e.preventDefault()
              setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(false)
              pickDoc(e.dataTransfer.files?.[0])
            }}
            className={`flex min-h-24 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-4 text-center text-sm transition ${
              over ? 'border-brand bg-brand-light text-brand-dark' : 'border-slate-300 text-slate-600 hover:border-brand hover:text-brand'
            }`}
          >
            <span className="font-semibold">{busy ? 'Reading the document…' : 'Drag & Drop'}</span>
            <span className="text-xs text-slate-500">Autofill for section below</span>
            <input type="file" accept="image/*,application/pdf" className="hidden" disabled={busy} onChange={(e) => pickDoc(e.target.files?.[0])} />
          </label>
        )}
        {read && <p className="rounded-lg bg-emerald-50 p-2.5 text-sm text-emerald-800">{read}</p>}
        {f.doc_path && (
          <button type="button" onClick={() => setViewDoc(f.doc_path)} className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-medium text-brand hover:border-brand">
            <IconImage width={16} height={16} /> {isPdf(f.doc_path) ? 'View the attached PDF' : 'View the attached photo'}
          </button>
        )}
        {/* the machine: for reference only */}
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          {[
            ['Reg no.', machine.reg_no || machine.name],
            ['Brand', machine.brand],
            ['Model', machine.model],
            ['Year made', machine.year_made]
          ].map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{k}</dt>
              <dd className="truncate font-semibold text-slate-800">{v || '-'}</dd>
            </div>
          ))}
        </dl>
        <Field label={def.refLabel}>
          <input value={f.ref_no} onChange={set('ref_no')} maxLength={80} className={cls} disabled={!canEdit} />
        </Field>
        <Field label="Routine (months)">
          <input type="number" min="1" max="60" step="1" value={f.months} onChange={set('months')} className={cls} disabled={!canEdit} />
        </Field>
        {kind === 'insurance' && (
          <>
            <Field label="Insurance company">
              <select
                value={f.insurer_id}
                onChange={(e) => (e.target.value === '+' ? setAdding(true) : setF((x) => ({ ...x, insurer_id: e.target.value })))}
                className={cls}
                disabled={!canEdit}
              >
                <option value="">Not chosen</option>
                {/* the companies preset for this kind of machine first (Master Setting) */}
                {[...insurers]
                  .sort((a, b) => Number(forType(b)) - Number(forType(a)))
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                {canEdit && <option value="+">+ Add insurance company…</option>}
              </select>
            </Field>
            {adding && (
              <NewInsurer
                onCancel={() => setAdding(false)}
                onAdded={(row) => {
                  onInsurers((list) => [...list, row].sort((a, b) => a.name.localeCompare(b.name)))
                  setF((x) => ({ ...x, insurer_id: row.id }))
                  setAdding(false)
                }}
              />
            )}
            <Field label="Actual insured amount">
              <input type="number" min="0" step="0.01" value={f.insured_amount} onChange={set('insured_amount')} className={cls} disabled={!canEdit} />
            </Field>
            <Field label="Annual premium cost">
              <input type="number" min="0" step="0.01" value={f.premium} onChange={set('premium')} className={cls} disabled={!canEdit} />
            </Field>
          </>
        )}
        <Field label="Last renewal">
          <input type="date" value={f.last_date} onChange={set('last_date')} className={cls} disabled={!canEdit} required />
        </Field>
        <Field label="Expiry date">
          <input value={expiry ? day(expiry) : ''} disabled className={cls} />
        </Field>
        <Field label="Notes">
          <input value={f.notes} onChange={set('notes')} maxLength={500} className={cls} disabled={!canEdit} />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
          {canEdit && (
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : `Update ${def.label.toLowerCase()}`}
            </Button>
          )}
        </div>

      </form>
    </Modal>
  )
}

// A new insurance company, added from the renewal window (name and who to contact). The full
// details (address, notes) are in Machinery Manage → Master setting → Insurance company.
function NewInsurer({ onAdded, onCancel }) {
  const [n, setN] = useState({ name: '', contact_person: '', phone: '', email: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k) => (e) => setN((x) => ({ ...x, [k]: e.target.value }))
  async function add() {
    if (!n.name.trim()) return setError('Enter the name of the insurance company.')
    setBusy(true)
    setError('')
    try {
      onAdded(await saveInsurer({ name: n.name.trim(), contact_person: n.contact_person.trim() || null, phone: n.phone.trim() || null, email: n.email.trim() || null }))
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }
  // not a <form>: this sits inside the renewal form
  return (
    <div className="my-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <p className="mb-2 text-sm font-semibold text-slate-800">New insurance company</p>
      {error && <p className="mb-2 rounded-lg bg-red-100 p-2 text-sm text-red-700">{error}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <input value={n.name} onChange={set('name')} maxLength={120} placeholder="Company name" aria-label="Company name" className={cls} autoFocus />
        <input value={n.contact_person} onChange={set('contact_person')} maxLength={120} placeholder="Contact person / agent" aria-label="Contact person" className={cls} />
        <input value={n.phone} onChange={set('phone')} maxLength={60} placeholder="Phone / WhatsApp" aria-label="Phone" className={cls} />
        <input type="email" value={n.email} onChange={set('email')} maxLength={160} placeholder="E-mail" aria-label="E-mail" className={cls} />
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="button" size="sm" onClick={add} disabled={busy}>
          {busy ? 'Adding…' : 'Add company'}
        </Button>
      </div>
    </div>
  )
}

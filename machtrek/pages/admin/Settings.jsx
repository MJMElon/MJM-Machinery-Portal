import { Fragment, useEffect, useRef, useState } from 'react'
import { MultiPick } from '../../../src/components/diesel/MultiPick.jsx'
import { useLiveQuery } from 'dexie-react-hooks'
import { getMeta } from '../../db/database.js'
import { formatMoney, formatRate } from '../../lib/format.js'
import { parseGeoFile, countPoints } from '../../lib/geofile.js'
import { isDistanceUnit } from '../../lib/dashboard.js'
import { HOURLY_RATE_NAME, HOURLY_RATE_UNIT, PIECE_RATE_UNITS_DEFAULT } from '../../db/models.js'
import { supabase } from '../../sync/supabase.js'
import {
  listPieceRates,
  upsertPieceRate,
  deletePieceRate,
  listAreas,
  upsertArea,
  deleteArea,
  listCompanies,
  getCompany,
  listMachines,
  getMachine,
  upsertMachine,
  listOperators,
  setOperatorPay,
  deleteOperator
} from '../../db/repo.js'
import PageHeader from '../../components/PageHeader.jsx'
import { useAuth } from '../../auth/AuthContext.jsx'
import { Button, Card, Field, TextInput, NumberInput, Select, Modal, Badge, Spinner } from '../../components/ui.jsx'
import { IconPlus, IconTrash, IconChevron } from '../../components/icons.jsx'

const CURRENCY = 'RM'

// Quick-pick units for piece rates. "m" is the one the dashboard treats as
// Road & Drain works; the rest each get their own speed chart. The field stays
// free-text, so any other custom unit can still be typed.
const UNIT_PRESETS = ['m', 'm²', 'ton', 'trip', 'pcs']
const normUnit = (s) => String(s ?? '').trim().toLowerCase()
const editorKey = (editing) => (editing === 'new' ? 'new' : editing?.id || 'closed')

// Drill-down: Settings home -> Company -> Machine.
// Inside CMMS 2 the companies, machines and people come from CMMS 2 itself
// (Machinery Profile: a machine's driver is its operator), so nothing is added
// or renamed here. Two pages share this file:
//   Settings     (MachTrek)          areas, site boundary, pay defaults, dashboard tick
//   Piece Rate   (its own module)    piece rates and the hourly rate of each machine
export default function Settings({ mode = 'settings' }) {
  const [companyId, setCompanyId] = useState(null)
  const [machineId, setMachineId] = useState(null)

  if (mode === 'rates' && companyId && machineId) {
    return <MachineDetail companyId={companyId} machineId={machineId} onBack={() => setMachineId(null)} />
  }
  if (companyId) {
    return <CompanyDetail mode={mode} companyId={companyId} onBack={() => setCompanyId(null)} onOpenMachine={setMachineId} />
  }
  return (
    <SettingsHome
      mode={mode}
      onOpenCompany={(id) => {
        setCompanyId(id)
        setMachineId(null)
      }}
    />
  )
}

/** CMMS 2 → Piece Rate: the rates MachTrek pays by, set per machine. */
// Opens on the company chosen in CMMS 2 (top left): its machines with their work, unit and price.
export function PieceRates() {
  const { user } = useAuth()
  const companyId = user?.companyId
  const [machineId, setMachineId] = useState(null)
  const [seen, setSeen] = useState(companyId)
  if (seen !== companyId) {
    // another company chosen: back to its list
    setSeen(companyId)
    setMachineId(null)
  }
  if (!companyId) return <p className="py-10 text-center text-sm text-slate-500">Choose a company first.</p>
  if (machineId) return <MachineDetail companyId={companyId} machineId={machineId} onBack={() => setMachineId(null)} />
  return <CompanyRates companyId={companyId} onOpenMachine={setMachineId} />
}

// The company's machines, each a bar (name, location) with its work under it: description in
// English and in Malay, unit, rate. The pencil turns every row into boxes to change, add or
// remove work; Save writes them all. A click on a machine's bar (not while editing) opens the
// machine: its hourly rate.
// Order of the machines: heavy machine, lorry, tractor, light vehicle, generator set, water pump, then the rest.
const TYPE_ORDER = [/^HEAVY MACHINE/, /^LORRY|^VAN\b/, /^TRACTOR/, /^LIGHT VEHICLE/, /^GENERATOR|^GENSET/, /^WATER PUMP/]
const typeRank = (type) => {
  const i = TYPE_ORDER.findIndex((r) => r.test(String(type || '').trim().toUpperCase()))
  return i >= 0 ? i : TYPE_ORDER.length
}
const stripCode = (name) => String(name || '').replace(/^M\d{4}\s*·\s*/, '')
const cell = 'h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30'
function CompanyRates({ companyId, onOpenMachine }) {
  const machines = useLiveQuery(() => listMachines({ companyId, includeInactive: true }), [companyId])
  const allRates = useLiveQuery(() => listPieceRates({ includeInactive: true }), [], [])
  const [q, setQ] = useState('')
  const [info, setInfo] = useState(new Map()) // machine id → { name, reg, loc } from Machinery Profile
  const [units, setUnits] = useState(PIECE_RATE_UNITS_DEFAULT)
  const [draft, setDraft] = useState(null) // editing: { [rate id]: { machineId, name, nameMs, unit, price, isNew, gone } }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [locs, setLocs] = useState([]) // the company's locations
  const [pickLoc, setPickLoc] = useState([]) // locations ticked ([] = all); '' = machines with no location

  useEffect(() => {
    let live = true
    setDraft(null)
    setPickLoc([])
    if (!supabase) return
    Promise.all([
      supabase.from('machinery_machines').select('id, name, reg_no, location_id, machine_type').eq('company_id', companyId),
      supabase.from('machinery_company_locations').select('id, name, short_name').eq('company_id', companyId),
      supabase.from('machinery_master_settings').select('value').eq('key', 'piece_rate_units').maybeSingle()
    ]).then(([m, l, u]) => {
      if (!live) return
      const loc = new Map((l.data || []).map((x) => [x.id, x.short_name || x.name]))
      setInfo(new Map((m.data || []).map((x) => [x.id, { name: x.name, reg: x.reg_no, loc: loc.get(x.location_id) || '', locId: loc.has(x.location_id) ? x.location_id : '', type: x.machine_type || '' }])))
      // one choice per location name: the same location can be in the table twice (an old copy and the one from MJM Intranet)
      setLocs([...new Set((l.data || []).map((x) => x.short_name || x.name).filter(Boolean))].sort((a, b) => a.localeCompare(b)))
      if (Array.isArray(u.data?.value) && u.data.value.length) setUnits(u.data.value.map(String))
    })
    return () => {
      live = false
    }
  }, [companyId])

  if (!machines)
    return (
      <div className="flex justify-center py-20 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )
  const editing = draft != null
  const by = new Map()
  for (const r of allRates || []) {
    if (r.name === HOURLY_RATE_NAME) continue
    if (!by.has(r.machineId)) by.set(r.machineId, [])
    by.get(r.machineId).push(r)
  }
  const label = (m) => info.get(m.id)?.name || stripCode(m.name)
  const t = q.trim().toLowerCase()
  const inLoc = (m) => !pickLoc.length || pickLoc.includes(info.get(m.id)?.loc || '')
  const hit = (m) => inLoc(m) && (!t || [label(m), info.get(m.id)?.reg, info.get(m.id)?.loc, ...(by.get(m.id) || []).flatMap((r) => [r.name, r.nameMs])].some((v) => String(v || '').toLowerCase().includes(t)))
  const list = machines
    // looking: only machines that have work; editing: every machine, to add work to it
    .filter((m) => (editing ? m.active || by.get(m.id)?.length : by.get(m.id)?.length) && hit(m))
    .sort((a, b) => Number(Boolean(by.get(b.id)?.length)) - Number(Boolean(by.get(a.id)?.length)) || typeRank(info.get(a.id)?.type) - typeRank(info.get(b.id)?.type) || label(a).localeCompare(label(b), undefined, { numeric: true }))

  // into editing; addFor: with a new, empty work already under that machine
  const start = (addFor) => {
    const d = {}
    for (const rs of by.values()) for (const r of rs) d[r.id] = { machineId: r.machineId, name: r.name || '', nameMs: r.nameMs || '', unit: r.unit || '', price: String(r.price ?? ''), active: r.active }
    if (addFor) d['new-' + Math.random().toString(36).slice(2)] = { machineId: addFor, name: '', nameMs: '', unit: units[0] || '', price: '', active: true, isNew: true }
    setDraft(d)
    setError('')
  }
  const set = (id, patch) => setDraft((d) => ({ ...d, [id]: { ...d[id], ...patch } }))
  const add = (machineId) => setDraft((d) => ({ ...d, ['new-' + Math.random().toString(36).slice(2)]: { machineId, name: '', nameMs: '', unit: units[0] || '', price: '', active: true, isNew: true } }))
  const rowsOf = (m) => (editing ? Object.entries(draft).filter(([, r]) => r.machineId === m.id && !r.gone).map(([id, r]) => ({ id, ...r })) : by.get(m.id) || [])

  async function save() {
    const rows = Object.entries(draft)
    const bad = rows.find(([, r]) => !r.gone && (!r.name.trim() || !r.unit.trim() || r.price === '' || !(Number(r.price) >= 0)))
    if (bad) return setError('Every work needs an English description, a unit and a rate.')
    setBusy(true)
    setError('')
    try {
      const old = new Map((allRates || []).map((r) => [r.id, r]))
      for (const [id, r] of rows) {
        if (r.gone) {
          if (!r.isNew) await deletePieceRate(id)
          continue
        }
        const o = old.get(id)
        const same = o && o.name === r.name.trim() && (o.nameMs || '') === r.nameMs.trim() && o.unit === r.unit.trim() && Number(o.price) === Number(r.price)
        if (!same) await upsertPieceRate({ id: r.isNew ? undefined : id, machineId: r.machineId, name: r.name, nameMs: r.nameMs, unit: r.unit, price: r.price, active: r.active })
      }
      setDraft(null)
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 pb-6">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {/* Location: tick one or several; none ticked = all */}
        <div className="mr-auto w-64 max-w-full">
          <MultiPick
            label="Location"
            allLabel="All locations"
            options={[...locs.map((n) => ({ value: n, label: n })), { value: '', label: 'No location' }]}
            value={pickLoc}
            onChange={setPickLoc}
          />
        </div>
        <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search" className="h-10 sm:w-72" />
        {editing ? (
          <>
            <Button variant="secondary" onClick={() => setDraft(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={save} disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={() => start()} title="Shows every machine, each with a + to add its work" className="h-10">
            <IconPlus width={16} height={16} /> Add
          </Button>
        )}
        {!editing && (
          <button type="button" onClick={() => start()} title="Edit the work, units and rates" aria-label="Edit" className="flex h-10 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:border-brand hover:text-brand">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />
            </svg>
          </button>
        )}
      </div>
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <Card className="overflow-hidden">
        {list.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">{t ? 'Nothing matches the search.' : machines.length ? 'No piece rate yet. Press Add, then the + on a machine.' : 'No machines in this company. Add them in Machinery Profile.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] table-fixed text-sm">
              <colgroup>
                <col />
                <col />
                <col className="w-32" />
                <col className="w-32" />
                {editing && <col className="w-12" />}
              </colgroup>
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2.5">Work description (English)</th>
                  <th className="px-3 py-2.5">Work description (Malay)</th>
                  <th className="px-3 py-2.5">Unit</th>
                  <th className="px-3 py-2.5 text-right">Rate</th>
                  {editing && <th />}
                </tr>
              </thead>
              <tbody>
                {list.map((m) => {
                  const rs = rowsOf(m)
                  const i = info.get(m.id)
                  return (
                    <Fragment key={m.id}>
                      {/* the machine: one bar across the columns */}
                      <tr onClick={editing ? undefined : () => onOpenMachine(m.id)} className={`border-y border-slate-300 bg-slate-800 text-white ${editing ? '' : 'cursor-pointer hover:bg-slate-700'}`}>
                        <td colSpan={editing ? 5 : 4} className="px-4 py-2">
                          <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
                            <span className="font-bold tracking-tight">
                              {label(m)}
                              {!m.active && <span className="ml-2 text-xs font-medium text-slate-300">Inactive</span>}
                            </span>
                            <span className="flex items-center gap-3">
                              <span className="text-xs font-semibold uppercase tracking-wide text-slate-200">{i?.loc || ''}</span>
                              {/* + : a new work under this machine */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  editing ? add(m.id) : start(m.id)
                                }}
                                title="Add a piece rate to this machine"
                                aria-label={`Add a piece rate to ${label(m)}`}
                                className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/40 text-white hover:bg-white/20"
                              >
                                <IconPlus width={16} height={16} />
                              </button>
                            </span>
                          </span>
                        </td>
                      </tr>
                      {rs.map((r) =>
                        editing ? (
                          <tr key={r.id} className="border-b border-slate-100">
                            <td className="px-3 py-1.5 pl-4">
                              <input value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} placeholder="English" aria-label="Work description (English)" maxLength={120} className={cell} />
                            </td>
                            <td className="px-3 py-1.5">
                              <input value={r.nameMs} onChange={(e) => set(r.id, { nameMs: e.target.value })} placeholder="Malay" aria-label="Work description (Malay)" maxLength={120} className={cell} />
                            </td>
                            <td className="px-3 py-1.5">
                              <select value={r.unit} onChange={(e) => set(r.id, { unit: e.target.value })} aria-label="Unit" className={cell}>
                                {!units.includes(r.unit) && <option value={r.unit}>{r.unit || 'Choose'}</option>}
                                {units.map((u) => (
                                  <option key={u} value={u}>
                                    {u}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-3 py-1.5">
                              <input type="number" min="0" step="any" value={r.price} onChange={(e) => set(r.id, { price: e.target.value })} aria-label="Rate" className={`${cell} text-right tabular-nums`} />
                            </td>
                            <td className="pr-2">
                              <button type="button" onClick={() => set(r.id, { gone: true })} aria-label="Remove this work" title="Remove this work" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600">
                                <IconTrash width={16} height={16} />
                              </button>
                            </td>
                          </tr>
                        ) : (
                          <tr key={r.id} className="border-b border-slate-100">
                            <td className={`px-4 py-2.5 ${r.active ? 'text-slate-800' : 'text-slate-500 line-through'}`}>{r.name}</td>
                            <td className="px-3 py-2.5 text-slate-700">{r.nameMs || '-'}</td>
                            <td className="px-3 py-2.5 text-slate-600">{r.unit}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-800">{formatRate(r.price)}</td>
                          </tr>
                        )
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Reusable row
// ---------------------------------------------------------------------------

function ListRow({ onClick, title, value, dim }) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2.5 text-left active:bg-slate-50"
    >
      <p className={`min-w-0 truncate font-medium ${dim ? 'text-slate-500' : 'text-slate-800'}`}>{title}</p>
      <span className="flex shrink-0 items-center gap-2">
        {value && <span className="text-sm text-slate-600">{value}</span>}
        <IconChevron width={16} height={16} className="text-slate-300" />
      </span>
    </button>
  )
}

function SectionCard({ title, count, onAdd, addLabel, children }) {
  return (
    <Card className="p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold text-slate-800">
          {title} {count != null && <span className="text-sm font-normal text-slate-500">{count}</span>}
        </h2>
      </div>
      <div className="space-y-2">{children}</div>
      {onAdd && (
        <Button variant="secondary" full className="mt-3" onClick={onAdd}>
          <IconPlus width={18} height={18} /> {addLabel}
        </Button>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Level 0 — Settings home (Companies + Security + About)
// ---------------------------------------------------------------------------

function SettingsHome({ mode, onOpenCompany }) {
  const companies = useLiveQuery(() => listCompanies({ includeInactive: true }), [], [])
  const rates = mode === 'rates'

  return (
    <div className="space-y-4 pb-6">
      <h1 className="text-lg font-bold text-slate-800">{rates ? 'Piece Rate' : 'Settings'}</h1>

      <SectionCard title="Companies" count={companies?.length}>
        {(companies || []).map((c) => (
          <ListRow
            key={c.id}
            title={c.name}
            dim={!c.active}
            onClick={() => onOpenCompany(c.id)}
          />
        ))}
        {companies && companies.length === 0 && (
          <p className="text-sm text-slate-500">No companies yet. They come from CMMS 2; check that you are online.</p>
        )}
      </SectionCard>

      {!rates && <AboutSection />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Level 1 — a company (its Operators, Machines, Areas)
// ---------------------------------------------------------------------------

function CompanyDetail({ mode, companyId, onBack, onOpenMachine }) {
  const rates = mode === 'rates'
  const company = useLiveQuery(async () => (await getCompany(companyId)) ?? null, [companyId])
  const machines = useLiveQuery(() => listMachines({ companyId, includeInactive: true }), [companyId], [])
  const operatorsAll = useLiveQuery(() => listOperators({ includeInactive: true }), [], [])
  const areas = useLiveQuery(() => listAreas({ companyId, includeInactive: true }), [companyId], [])
  const operators = (operatorsAll || []).filter((o) => o.companyId === companyId)

  const [machineEditing, setMachineEditing] = useState(null)
  const [operatorEditing, setOperatorEditing] = useState(null)
  const [areaEditing, setAreaEditing] = useState(null)

  if (company === undefined) {
    return (
      <div className="flex justify-center py-20 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )
  }
  if (company === null) {
    onBack()
    return null
  }

  return (
    <div className="space-y-4 pb-6">
      <PageHeader
        title={company.name}
        onBack={onBack}
      />

      {!rates && (
      <SectionCard title="Operators" count={operators.length}>

        {operators.map((o) => {
          const n = o.machineIds?.length || 0
          return (
            <ListRow
              key={o.id}
              title={o.name}
              dim={!o.active}
              value={`${n} machine${n === 1 ? '' : 's'}${o.active ? '' : ' · inactive'}`}
              onClick={() => setOperatorEditing(o)}
            />
          )
        })}
        {operators.length === 0 && <p className="text-sm text-slate-500">No operators yet. Set a driver on a machine in Machinery Profile.</p>}
      </SectionCard>
      )}

      <SectionCard title="Machines" count={machines?.length}>
        {(machines || []).map((m) => (
          <ListRow
            key={m.id}
            title={m.name}
            dim={!m.active}
            value={[!rates && m.showOnDashboard === false ? 'Hidden from dashboard' : '', m.active ? '' : 'Inactive'].filter(Boolean).join(' · ')}
            onClick={() => (rates ? onOpenMachine(m.id) : setMachineEditing(m))}
          />
        ))}
        {machines && machines.length === 0 && (
          <p className="text-sm text-slate-500">No machines in this company. Add them in CMMS 2 → Machinery Profile.</p>
        )}
      </SectionCard>

      {!rates && (
      <>
      <SectionCard
        title="Areas"
        count={areas?.length}
        onAdd={() => setAreaEditing('new')}
        addLabel="Add area"
      >
        {(areas || []).map((a) => (
          <ListRow key={a.id} title={a.name} dim={!a.active} onClick={() => setAreaEditing(a)} />
        ))}
        {areas && areas.length === 0 && <p className="text-sm text-slate-500">No areas in this company.</p>}
      </SectionCard>

      <BoundarySection company={company} />
      </>
      )}

      <MachineEditor
        key={editorKey(machineEditing)}
        editing={machineEditing}
        onClose={() => setMachineEditing(null)}
      />
      <OperatorEditor
        key={editorKey(operatorEditing)}
        editing={operatorEditing}
        onClose={() => setOperatorEditing(null)}
      />
      <AreaEditor
        key={editorKey(areaEditing)}
        editing={areaEditing}
        companyId={companyId}
        onClose={() => setAreaEditing(null)}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Company boundary — a KML/GPX site outline shown on every map for the company
// ---------------------------------------------------------------------------

function BoundarySection({ company }) {
  const fileRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const boundary = company?.boundary || null
  const shapes = boundary?.features?.length || 0

  async function onFile(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setErr('')
    setMsg('')
    setBusy(true)
    try {
      const parsed = parseGeoFile(await file.text(), file.name)
      await upsertCompany({ ...company, boundary: { ...parsed, fileName: file.name } })
      setMsg(
        `Loaded ${parsed.features.length} shape${parsed.features.length === 1 ? '' : 's'}` +
          (parsed.truncated ? ' (file was very large — trimmed)' : '')
      )
    } catch (e2) {
      setErr(e2.message || 'Could not read that file.')
    } finally {
      setBusy(false)
    }
  }

  async function clear() {
    if (!window.confirm('Remove this boundary from all maps for this company?')) return
    setErr('')
    setMsg('')
    await upsertCompany({ ...company, boundary: null })
  }

  return (
    <Card className="p-4">
      <h2 className="font-semibold text-slate-800">Boundary</h2>
      <p className="mb-2 mt-0.5 text-xs text-slate-500">
        Upload a KML or GPX outline of this company’s site. It shows on every map — for operators and
        admins — behind the recorded paths. After a device syncs it once, the boundary stays available
        on that device offline.
      </p>

      <input ref={fileRef} type="file" accept=".kml,.gpx,application/vnd.google-earth.kml+xml,application/gpx+xml,text/xml" hidden onChange={onFile} />

      {boundary ? (
        <div className="rounded-lg border border-slate-200 px-3 py-2">
          <p className="truncate text-sm font-medium text-slate-800">{boundary.fileName || boundary.name || 'Boundary'}</p>
          <p className="text-xs text-slate-500">
            {shapes} shape{shapes === 1 ? '' : 's'} · {countPoints(boundary).toLocaleString()} points
          </p>
        </div>
      ) : (
        <p className="text-sm text-slate-500">No boundary uploaded.</p>
      )}

      {err && <p className="mt-2 text-xs text-red-500">{err}</p>}
      {msg && <p className="mt-2 text-xs text-green-600">{msg}</p>}

      <div className="mt-3 flex gap-2">
        <Button variant="secondary" full onClick={() => fileRef.current?.click()} disabled={busy}>
          {busy ? 'Reading…' : boundary ? 'Replace file' : 'Upload KML / GPX'}
        </Button>
        {boundary && (
          <Button variant="danger" onClick={clear} disabled={busy}>
            <IconTrash width={16} height={16} />
          </Button>
        )}
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Level 2 — a machine (its piece rates)
// ---------------------------------------------------------------------------

function MachineDetail({ companyId, machineId, onBack }) {
  const machine = useLiveQuery(async () => (await getMachine(machineId)) ?? null, [machineId])
  const rates = useLiveQuery(() => listPieceRates({ machineId, includeInactive: true }), [machineId], [])
  const [rateEditing, setRateEditing] = useState(null)
  const [editHourly, setEditHourly] = useState(false)

  if (machine === undefined) {
    return (
      <div className="flex justify-center py-20 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )
  }
  if (machine === null) {
    onBack()
    return null
  }

  return (
    <div className="space-y-4 pb-6">
      <PageHeader
        title={machine.name}
        onBack={onBack}
      />

      <SectionCard
        title="Piece rates"
        count={rates?.length}
        onAdd={() => setRateEditing('new')}
        addLabel="Add piece rate"
      >
        {(rates || []).map((r) => (
          <ListRow
            key={r.id}
            title={r.name}
            dim={!r.active}
            value={`${formatRate(r.price, CURRENCY)} / ${r.unit}${r.active ? '' : ' · hidden'}`}
            onClick={() => setRateEditing(r)}
          />
        ))}
        {rates && rates.length === 0 && <p className="text-sm text-slate-500">No piece rates yet.</p>}
      </SectionCard>

      <SectionCard title="Hourly rate">
        <ListRow
          title={HOURLY_RATE_NAME}
          value={Number(machine.hourlyRate) > 0 ? `${formatRate(machine.hourlyRate, CURRENCY)} / ${HOURLY_RATE_UNIT}` : 'Not set'}
          onClick={() => setEditHourly(true)}
        />
      </SectionCard>

      <HourlyRateEditor
        key={editHourly ? 'hourly-open' : 'hourly-closed'}
        open={editHourly}
        machine={machine}
        onClose={() => setEditHourly(false)}
      />

      <RateEditor
        key={editorKey(rateEditing)}
        editing={rateEditing}
        machineId={machineId}
        onClose={() => setRateEditing(null)}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Editors
// ---------------------------------------------------------------------------

// The machine's hourly rate ("Kerja jam"): offered as work when recording a
// task on this machine, and the "old" side of the dashboard comparison.
function HourlyRateEditor({ open, machine, onClose }) {
  const [rate, setRate] = useState(machine?.hourlyRate ?? '')

  async function save() {
    await upsertMachine({ ...machine, hourlyRate: rate === '' ? null : rate })
    onClose()
  }

  return (
    <Modal open={open} onClose={onClose} title="Hourly rate">
      <div className="space-y-3">
        <Field label={`${HOURLY_RATE_NAME} (${CURRENCY}/${HOURLY_RATE_UNIT})`} hint="Selectable as work on this machine + drives the dashboard comparison">
          <NumberInput value={rate} onChange={(e) => setRate(e.target.value)} placeholder="0.00" autoFocus />
        </Field>
        <Button full onClick={save}>
          Save
        </Button>
      </div>
    </Modal>
  )
}

// Name and active come from Machinery Profile; only MachTrek's own tick is set here.
function MachineEditor({ editing, onClose }) {
  const item = editing
  const open = editing != null
  const [showOnDashboard, setShowOnDashboard] = useState(item?.showOnDashboard !== false)

  async function save() {
    await upsertMachine({ id: item.id, companyId: item.companyId, name: item.name, active: item.active, showOnDashboard })
    onClose()
  }

  return (
    <Modal open={open} onClose={onClose} title={item?.name || 'Machine'}>
      <div className="space-y-3">
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={showOnDashboard} onChange={(e) => setShowOnDashboard(e.target.checked)} />
          Show on dashboard
        </label>
        <Button full onClick={save}>
          Save
        </Button>
      </div>
    </Modal>
  )
}

// Who the operator is (name, machines) comes from Machinery Profile and their
// own login; only the pay defaults of the claim form are kept here.
function OperatorEditor({ editing, onClose }) {
  const item = editing
  const open = editing != null
  const [active, setActive] = useState(item?.active !== false)
  const [basicSalary, setBasicSalary] = useState(item?.basicSalary ?? '')
  const [phoneAllowance, setPhoneAllowance] = useState(item?.phoneAllowance ?? '')
  const [dieselSubsidy, setDieselSubsidy] = useState(item?.dieselSubsidy ?? '')
  const [error, setError] = useState('')

  async function save() {
    try {
      await setOperatorPay(item.id, {
        active,
        basicSalary: basicSalary === '' ? null : basicSalary,
        phoneAllowance: phoneAllowance === '' ? null : phoneAllowance,
        dieselSubsidy: dieselSubsidy === '' ? null : dieselSubsidy
      })
      onClose()
    } catch (e) {
      setError(e.message)
    }
  }
  async function remove() {
    if (!confirm(`Remove operator "${item.name}" from MachTrek? Their records stay in the system.`)) return
    await deleteOperator(item.id)
    onClose()
  }

  return (
    <Modal open={open} onClose={onClose} title={item?.name || 'Operator'}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Basic salary" hint="Gaji Bulanan in claim form">
            <NumberInput value={basicSalary} onChange={(e) => setBasicSalary(e.target.value)} placeholder="0.00" />
          </Field>
          <Field label="Phone allowance" hint="Elaun telephone in claim form">
            <NumberInput value={phoneAllowance} onChange={(e) => setPhoneAllowance(e.target.value)} placeholder="0.00" />
          </Field>
          <Field label="Diesel subsidy" hint="Subsidi diesel in claim form" error={error}>
            <NumberInput value={dieselSubsidy} onChange={(e) => setDieselSubsidy(e.target.value)} placeholder="0.00" />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Active (listed in payroll and when adding a record)
        </label>
        <Button full onClick={save}>
          Save
        </Button>
        <Button full variant="danger" onClick={remove}>
          <IconTrash width={16} height={16} /> Remove
        </Button>
      </div>
    </Modal>
  )
}

function AreaEditor({ editing, companyId, onClose }) {
  const isNew = editing === 'new'
  const item = isNew ? null : editing
  const open = editing != null
  const [name, setName] = useState(item?.name || '')
  const [active, setActive] = useState(item?.active !== false)
  const [error, setError] = useState('')

  async function save() {
    if (!name.trim()) return setError('Enter an area name.')
    await upsertArea({ id: item?.id, companyId, name, active })
    onClose()
  }
  async function remove() {
    if (!confirm(`Delete area "${item.name}"?`)) return
    await deleteArea(item.id)
    onClose()
  }

  return (
    <Modal open={open} onClose={onClose} title={isNew ? 'New area' : 'Edit area'}>
      <div className="space-y-3">
        <Field label="Area name" required error={error}>
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Zone A" autoFocus />
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Show this area to operators
        </label>
        <Button full onClick={save}>
          Save
        </Button>
        {!isNew && (
          <Button full variant="danger" onClick={remove}>
            <IconTrash width={16} height={16} /> Delete
          </Button>
        )}
      </div>
    </Modal>
  )
}

function RateEditor({ editing, machineId, onClose }) {
  const isNew = editing === 'new'
  const item = isNew ? null : editing
  const open = editing != null
  const [name, setName] = useState(item?.name || '')
  const [unit, setUnit] = useState(item?.unit || '')
  const [price, setPrice] = useState(item?.price ?? '')
  const [active, setActive] = useState(item?.active !== false)
  const [error, setError] = useState('')

  async function save() {
    if (!name.trim() || !unit.trim()) return setError('Enter a work name and unit.')
    await upsertPieceRate({ id: item?.id, machineId: item?.machineId ?? machineId, name, unit, price, active })
    onClose()
  }
  async function remove() {
    if (!confirm(`Delete piece rate "${item.name}"? Existing records keep their saved values.`)) return
    await deletePieceRate(item.id)
    onClose()
  }

  return (
    <Modal open={open} onClose={onClose} title={isNew ? 'New piece rate' : 'Edit piece rate'}>
      <div className="space-y-3">
        <Field label="Work name" required error={error}>
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Repair road" autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Field label="Unit" required>
              <TextInput value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="m" />
            </Field>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {UNIT_PRESETS.map((u) => {
                const on = normUnit(unit) === u
                return (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setUnit(u)}
                    className={
                      'rounded-full border px-2 py-0.5 text-xs ' +
                      (on
                        ? 'border-brand bg-brand/10 font-semibold text-brand'
                        : 'border-slate-200 text-slate-500 active:bg-slate-100')
                    }
                  >
                    {u}
                  </button>
                )
              })}
            </div>
            {normUnit(unit) && (
              <p className="mt-1 text-[11px] text-slate-500">
                {isDistanceUnit(unit)
                  ? '→ groups into “Road & Drain works” (m/jam)'
                  : `→ its own speed chart (${normUnit(unit)}/jam)`}
              </p>
            )}
          </div>
          <Field label="Price per unit" required>
            <NumberInput value={price} onChange={(e) => setPrice(e.target.value)} placeholder="25" />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Show this rate to operators
        </label>
        <Button full onClick={save}>
          Save
        </Button>
        {!isNew && (
          <Button full variant="danger" onClick={remove}>
            <IconTrash width={16} height={16} /> Delete
          </Button>
        )}
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// Security + About
// ---------------------------------------------------------------------------

function AboutSection() {
  const lastSyncAt = useLiveQuery(() => getMeta('lastSyncAt', null), [], null)
  return (
    <Card className="p-4">
      <p className="text-sm text-slate-500">MachTrek · inside CMMS 2</p>
      <p className="text-sm text-slate-500">
        Last successful sync: {lastSyncAt ? new Date(lastSyncAt).toLocaleString() : 'never'}
      </p>
    </Card>
  )
}

import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { getMeta } from '../../db/database.js'
import { formatMoney, formatRate } from '../../lib/format.js'
import { parseGeoFile, countPoints } from '../../lib/geofile.js'
import { isDistanceUnit } from '../../lib/dashboard.js'
import { HOURLY_RATE_NAME, HOURLY_RATE_UNIT } from '../../db/models.js'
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
  return <CompanyRates companyId={companyId} companyName={user.companyName} onOpenMachine={setMachineId} />
}

function CompanyRates({ companyId, companyName, onOpenMachine }) {
  const machines = useLiveQuery(() => listMachines({ companyId, includeInactive: true }), [companyId])
  const allRates = useLiveQuery(() => listPieceRates({ includeInactive: true }), [], [])
  const [q, setQ] = useState('')
  if (!machines)
    return (
      <div className="flex justify-center py-20 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )
  const by = new Map()
  for (const r of allRates || []) {
    if (r.name === HOURLY_RATE_NAME) continue
    if (!by.has(r.machineId)) by.set(r.machineId, [])
    by.get(r.machineId).push(r)
  }
  const t = q.trim().toLowerCase()
  const list = machines
    .filter((m) => !t || m.name.toLowerCase().includes(t) || (by.get(m.id) || []).some((r) => r.name.toLowerCase().includes(t)))
    // machines that already have rates first, then by name
    .sort((a, b) => Number(Boolean(by.get(b.id)?.length)) - Number(Boolean(by.get(a.id)?.length)) || a.name.localeCompare(b.name, undefined, { numeric: true }))
  const withRates = machines.filter((m) => by.get(m.id)?.length).length
  return (
    <div className="space-y-4 pb-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Machinery Piece Rate</h1>
          <p className="text-sm text-slate-500">
            {companyName} · {withRates} of {machines.length} machines have rates
          </p>
        </div>
        <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search machine or work…" className="h-10 sm:w-72" />
      </div>
      <Card className="overflow-hidden">
        {list.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">{machines.length ? 'Nothing matches the search.' : 'No machines in this company. Add them in Machinery Profile.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2.5">Machine</th>
                  <th className="px-3 py-2.5">Work</th>
                  <th className="px-3 py-2.5">Unit</th>
                  <th className="px-3 py-2.5 text-right">Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((m) => {
                  const rs = by.get(m.id) || []
                  const rows = rs.length ? rs : [null]
                  return rows.map((r, i) => (
                    <tr key={m.id + (r?.id || '')} onClick={() => onOpenMachine(m.id)} className="cursor-pointer hover:bg-slate-50">
                      {i === 0 && (
                        <td rowSpan={rows.length} className="border-r border-slate-100 px-4 py-2.5 align-top">
                          <span className={`font-semibold ${m.active ? 'text-slate-800' : 'text-slate-500'}`}>{m.name}</span>
                          {!m.active && <span className="ml-2 text-xs text-slate-500">Inactive</span>}
                        </td>
                      )}
                      {r ? (
                        <>
                          <td className={`px-3 py-2.5 ${r.active ? 'text-slate-800' : 'text-slate-500 line-through'}`}>{r.name}</td>
                          <td className="px-3 py-2.5 text-slate-600">{r.unit}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-slate-800">{formatRate(r.price)}</td>
                        </>
                      ) : (
                        <td colSpan={3} className="px-3 py-2.5 text-slate-500">
                          No rate yet. Click to add.
                        </td>
                      )}
                    </tr>
                  ))
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="text-xs text-slate-500">Click a machine to add or change its rates and its hourly rate.</p>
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

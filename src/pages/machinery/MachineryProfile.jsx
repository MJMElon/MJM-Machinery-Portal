import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Badge, Button, Card, Spinner, TextInput } from '../../components/ui.jsx'
import { IconClock, IconEye, IconPencil, IconPlus, IconTrash } from '../../components/icons.jsx'
import { MultiPick } from '../../components/diesel/MultiPick.jsx'
import { deleteMachine, listMachines, listPortalPeople, machineNo, machineStatus, removeMachineFile, useCmmsAccess, userLabel } from '../../lib/cmms.js'
import { listLocations } from '../../lib/companies.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { printMachineLabels } from '../../lib/machineMatch.js'

// Machinery Profile: every machine AND vehicle of the company. Cases link to
// these, suppliers list which ones they handle, and Fuel Manage uses them as
// the vehicles for claims, fleet cards and fill-ups. Each row opens a full
// profile page (particulars, insurance / road tax / Puspakom, photos, files,
// drivers). Rows marked "general use" are offered to everyone in fuel claims.
// Listing tabs. Active machines are split by the "HQ vehicle" tick.
const LIST_TABS = {
  estate: { label: 'Estate machinery' },
  hq: { label: 'HQ vehicle' },
  insurance_only: { label: 'Insurance only' },
  inactive: { label: 'Inactive' }
}
// The value a column filter looks at
function colValue(m, k) {
  const v = k === 'type' ? m.machine_type : k === 'brand' ? m.brand : k === 'model' ? m.model : m.reg_no || m.name
  return String(v || '').trim()
}
function inListTab(m, tab) {
  const st = machineStatus(m)
  if (tab === 'estate') return st === 'active' && !m.hq_vehicle
  if (tab === 'hq') return st === 'active' && Boolean(m.hq_vehicle)
  return st === tab
}

// Order of the listing: the main machine types first (heavy machine, light vehicle, lorry / van,
// tractor), then generator sets, then water pumps, then every other type by name; machines with
// no type and the fuel / diesel record entries always come last. Inside a type: by name.
const TYPE_ORDER = [/^HEAVY MACHINE/, /^LIGHT VEHICLE/, /^LORRY|^VAN\b/, /^TRACTOR/, /^GENERATOR|^GENSET/, /^WATER PUMP/]
function typeRank(m) {
  const t = String(m.machine_type || '').trim().toUpperCase()
  if (!t || /^[-–—.]+$/.test(t) || /^(FUEL|DIESEL|FIELD)[ _]RECORD/.test(t)) return TYPE_ORDER.length + 1
  const i = TYPE_ORDER.findIndex((r) => r.test(t))
  return i >= 0 ? i : TYPE_ORDER.length
}
const typeName = (m) => String(m.machine_type || '').trim().toUpperCase()
const byType = (a, b) =>
  typeRank(a) - typeRank(b) || typeName(a).localeCompare(typeName(b)) || String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true })

export default function MachineryProfile() {
  const { current } = useCompany()
  const navigate = useNavigate()
  const access = useCmmsAccess(current?.id)
  const [rows, setRows] = useState([])
  const [people, setPeople] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  // Tabs: Estate machinery (active, not HQ) · HQ vehicle (active, HQ vehicle tick)
  // · Inactive (estate and HQ together) · Insurance only
  const [tab, setTab] = useState('estate')
  // Column filters (click Type / Brand / Model / Reg. no. in the header): several values per column, and columns combine
  const [colF, setColF] = useState({ type: [], brand: [], model: [], reg: [], loc: [] })
  const [locations, setLocations] = useState([])
  const [busyId, setBusyId] = useState(null)

  const load = useCallback(async () => {
    if (!current) return
    try {
      const [m, p, l] = await Promise.all([listMachines(current.id), listPortalPeople().catch(() => []), listLocations(current.id).catch(() => [])])
      setRows(m)
      setLocations(l)
      setPeople(p)
      setError('')
    } catch (e) {
      setError(e.message || 'Could not load machines.')
    } finally {
      setLoading(false)
    }
  }, [current])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  const person = useMemo(() => new Map(people.map((p) => [p.user_id, p])), [people])
  const drivers = (m) => (m.driver_ids?.length ? m.driver_ids : m.driver_id ? [m.driver_id] : []).map((id) => userLabel(person.get(id)))

  // Locations come from Settings → Company profile; the column and filter only show when the company has some.
  const hasLocations = locations.length > 0
  const locationName = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations])
  const locationShort = useMemo(() => new Map(locations.map((l) => [l.id, l.short_name || l.name])), [locations])
  // the Location filter goes by the location (blank: no location)
  const valueOf = (m, k) => (k === 'loc' ? (locationName.has(m.location_id) ? m.location_id : '') : colValue(m, k))
  const countIn = (id) => rows.filter((m) => (id === 'none' ? !locationName.has(m.location_id) : m.location_id === id)).length

  const countStatus = (k) => rows.filter((m) => inListTab(m, k)).length
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    const inTab = rows.filter((m) => inListTab(m, tab))
    const inLoc = inTab.filter((m) => Object.entries(colF).every(([k, vals]) => !vals.length || vals.includes(valueOf(m, k))))
    inLoc.sort(byType)
    if (!t) return inLoc
    return inLoc.filter((m) =>
      [machineNo(m), m.name, m.reg_no, m.machine_type, m.brand, m.model, m.acc_code, locationName.get(m.location_id), ...drivers(m)].some((v) =>
        String(v || '').toLowerCase().includes(t)
      )
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, people, locationName, tab, colF])

  async function remove(m) {
    if (!window.confirm(`Delete ${m.name}? This cannot be undone.`)) return
    setBusyId(m.id)
    setError('')
    try {
      await deleteMachine(m.id)
      ;[...(m.photos || []), m.reg_card_path, m.resolution_path].forEach(removeMachineFile)
      await load()
    } catch (e) {
      setError(e.message || 'Could not delete.')
    } finally {
      setBusyId(null)
    }
  }

  const canAdd = access.can('machines', 'add')
  const canEdit = access.can('machines', 'edit')
  const canDelete = access.can('machines', 'delete')
  // Filter choices: the values found in this tab (blank shown as "(none)")
  const tabRows = rows.filter((m) => inListTab(m, tab))
  const optionsOf = (k) =>
    k === 'loc'
      ? [...locations.map((l) => ({ value: l.id, label: `${l.short_name || l.name} (${countIn(l.id)})` })), { value: '', label: `No location (${countIn('none')})` }]
      : [...new Set(tabRows.map((m) => colValue(m, k)))]
      .sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
      .map((v) => ({ value: v, label: v || '(none)' }))
  const filtering = Object.values(colF).some((v) => v.length)
  const colHead = (k, label) => (
    <MultiPick head searchable label={label} allLabel={`All`} options={optionsOf(k)} value={colF[k]} onChange={(v) => setColF((f) => ({ ...f, [k]: v }))} />
  )

  return (
    <div className="space-y-4">
      <PageHeader
        title="Machinery Profile"
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              disabled={!shown.length}
              onClick={() => {
                try {
                  printMachineLabels(shown, current.name)
                } catch (e) {
                  setError(e.message)
                }
              }}
              title="Code labels of the machines listed below (this tab and filters), to stick next to the fuel filler of machines without a number plate; Worker CMMS reads them when diesel is taken"
            >
              Print labels ({shown.length})
            </Button>
            {canAdd && (
              <Button variant="secondary" onClick={() => navigate('/cmms/machines/import')}>
                Import Excel
              </Button>
            )}
            {canAdd && (
              <Button onClick={() => navigate('/cmms/machines/new')}>
                <IconPlus width={18} height={18} /> New machine / vehicle
              </Button>
            )}
          </div>
        }
      />
      {error && <p className="rounded-xl bg-red-100 p-3 text-sm text-red-700">{error}</p>}

      <Card className="overflow-hidden">
        {/* Tabs: Estate machinery / HQ vehicle / Inactive / Insurance only */}
        <div className="flex flex-wrap border-b border-slate-200 bg-slate-50/60">
          {Object.entries(LIST_TABS).map(([k, v]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              title={k === 'inactive' ? 'Inactive machines (history)' : undefined}
              className={`relative px-6 py-3 text-sm font-bold transition ${
                tab === k ? 'bg-white text-brand' : 'text-slate-600 hover:bg-white/60'
              }`}
            >
              {k === 'inactive' ? <IconClock width={18} height={18} className="inline-block align-[-4px]" aria-label="Inactive" /> : v.label}
              <span className="ml-1.5 rounded-full bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">{countStatus(k)}</span>
              {tab === k && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-brand" />}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-3">
            <h3 className="font-semibold text-slate-800">Listing</h3>
            {filtering && (
              <button type="button" onClick={() => setColF({ type: [], brand: [], model: [], reg: [], loc: [] })} className="text-sm font-medium text-brand hover:underline">
                Clear filters ({shown.length} shown)
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Location: the same filter as the Location column heading (one location, or all) */}
            {hasLocations && (
              <select
                value={colF.loc.length === 1 ? (colF.loc[0] === '' ? 'none' : colF.loc[0]) : colF.loc.length ? 'some' : ''}
                onChange={(e) => setColF((f) => ({ ...f, loc: e.target.value === '' ? [] : [e.target.value === 'none' ? '' : e.target.value] }))}
                aria-label="Location"
                title="Show the machines of one location"
                className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700"
              >
                <option value="">All locations</option>
                {colF.loc.length > 1 && <option value="some" disabled>{colF.loc.length} locations</option>}
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name || l.short_name} ({countIn(l.id)})
                  </option>
                ))}
                <option value="none">No location ({countIn('none')})</option>
              </select>
            )}
            <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="h-10 sm:w-80" />
          </div>
        </div>
        {loading ? (
          <div className="flex justify-center py-12 text-brand">
            <Spinner className="h-7 w-7" />
          </div>
        ) : shown.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">{rows.length ? (q.trim() || filtering ? 'Nothing matches the search or filters.' : `Nothing under ${LIST_TABS[tab].label}.`) : 'No machines or vehicles yet.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] table-fixed text-sm">
              <colgroup>
                <col className="w-16" />
                {hasLocations && <col className="w-[12%]" />}
                <col className="w-[22%]" />
                <col />
                <col className="w-[13%]" />
                <col className="w-[15%]" />
                <col className="w-32" />
              </colgroup>
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-5 py-2.5">No.</th>
                  {hasLocations && <th className="px-3 py-2.5">{colHead('loc', 'Location')}</th>}
                  <th className="px-3 py-2.5">{colHead('reg', 'Reg. no.')}</th>
                  <th className="px-3 py-2.5">{colHead('type', 'Type')}</th>
                  <th className="px-3 py-2.5">{colHead('brand', 'Brand')}</th>
                  <th className="px-3 py-2.5">{colHead('model', 'Model')}</th>
                  <th className="px-3 py-2.5 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((m, i) => {
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3 font-semibold tabular-nums text-slate-500" title={machineNo(m)}>{i + 1}</td>
                      {hasLocations && <td className="px-3 py-3 text-slate-700" title={locationName.get(m.location_id) || ''}>{locationShort.get(m.location_id) || '—'}</td>}
                      <td className="break-words px-3 py-3">
                        <Link to={`/cmms/machines/${m.id}`} title={m.name} className="font-semibold text-slate-800 hover:text-brand">
                          {m.reg_no || m.name}
                        </Link>
                      </td>
                      <td className="break-words px-3 py-3 text-slate-700">
                        {m.machine_type || '—'}
                        {m.hq_vehicle && <Badge color="violet" className="ml-1.5">HQ</Badge>}
                        {m.general_use && <Badge color="blue" className="ml-1.5">General-use car</Badge>}
                        {m.daily_status && <Badge color="amber" className="ml-1.5">Daily update</Badge>}
                      </td>
                      <td className="break-words px-3 py-3 text-slate-700">{m.brand || '—'}</td>
                      <td className="break-words px-3 py-3 text-slate-700">{m.model || '—'}</td>
                      <td className="px-3 py-3">
                        <div className="flex items-center justify-center gap-0.5">
                          <Action to={`/cmms/machines/${m.id}`} label="View" Icon={IconEye} />
                          <Action to={canEdit ? `/cmms/machines/${m.id}/edit` : null} label="Edit" Icon={IconPencil} />
                          <Action onClick={canDelete ? () => remove(m) : null} label="Delete" Icon={IconTrash} danger disabled={busyId === m.id} />
                        </div>
                      </td>
                    </tr>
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

function Action({ to, onClick, label, Icon, danger, disabled }) {
  const cls = `flex h-9 w-9 items-center justify-center rounded-lg ${
    danger ? 'text-slate-400 hover:bg-red-50 hover:text-red-600' : 'text-slate-500 hover:bg-slate-100 hover:text-brand'
  } disabled:cursor-not-allowed disabled:opacity-30`
  if (!to && !onClick)
    return (
      <span className={`${cls} cursor-not-allowed opacity-30`} title={`${label} not available`} aria-hidden="true">
        <Icon width={18} height={18} />
      </span>
    )
  if (to)
    return (
      <Link to={to} className={cls} title={label} aria-label={label}>
        <Icon width={18} height={18} />
      </Link>
    )
  return (
    <button onClick={onClick} disabled={disabled} className={cls} title={label} aria-label={label}>
      <Icon width={18} height={18} />
    </button>
  )
}

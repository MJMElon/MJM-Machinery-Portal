import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, useOutletContext } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Button, Card, Modal, Select, TextInput } from '../../components/ui.jsx'
import { IconDownload, IconImage, IconPencil, IconPlus, IconTrash } from '../../components/icons.jsx'
import { Empty, ErrorBox, F, Loading, MonthSelect, Stats, inputCls, monthsOf } from '../../components/diesel/shared.jsx'
import { deleteFuelRecord, listFuelRecords, listTanks, listVehicles, recordPhotos, removeRecordPhoto, saveFuelRecord, tanksFor, vehicleLabel } from '../../lib/diesel.js'
import { PhotoGallery, PhotoStrip } from '../../components/diesel/PhotoGallery.jsx'
import FuelRecordGrid from '../../components/diesel/FuelRecordGrid.jsx'
import { listLocations } from '../../lib/companies.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { day, downloadCsv, num, sum, thisMonth, today } from '../../lib/format.js'

// Estate Fuel Record: fuel issued to each machine from the company's own tank
// (date, machine, litres, who issued it). A record's location
// is the machine's location in Machinery Profile, so the list filters and
// totals by location when the company has locations.
export default function FuelRecords() {
  const { company, access } = useOutletContext()
  const [records, setRecords] = useState([])
  const [machines, setMachines] = useState([])
  const [locations, setLocations] = useState([])
  const [tanks, setTanks] = useState([]) // diesel tanks (Fuel Manage → System master setting)
  const [tank, setTank] = useState('') // '' = all, 'none' = records without a tank, else a tank id
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [month, setMonth] = useState(thisMonth())
  const [loc, setLoc] = useState('') // '' = all, 'none' = machines without a location, else a location id
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState(null)
  const [viewing, setViewing] = useState(null) // { photos, title, start } open in the photo window // null | {} (new) | record
  const [busyId, setBusyId] = useState(null)
  const [view, setView] = useState('grid') // 'grid' = the month, machines × days 1–31; 'list' = one line per record

  const load = useCallback(async () => {
    try {
      const [r, m, l, tk] = await Promise.all([listFuelRecords(company.id), listVehicles(company.id), listLocations(company.id).catch(() => []), listTanks(company.id).catch(() => [])])
      setRecords(r)
      setMachines(m)
      setLocations(l)
      setTanks(tk)
      setError('')
    } catch (e) {
      setError(e.message || 'Could not load the records.')
    } finally {
      setLoading(false)
    }
  }, [company.id])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  const machineById = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines])
  const locationName = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations])
  const hasLocations = locations.length > 0
  const tankName = useMemo(() => new Map(tanks.map((x) => [x.id, x.name])), [tanks])
  const hasTanks = tanks.length > 0
  const tankOf = (r) => (tankName.has(r.tank_id) ? r.tank_id : 'none')
  const locOf = (r) => {
    const id = machineById.get(r.machine_id)?.location_id
    return locationName.has(id) ? id : 'none'
  }

  const months = monthsOf(records.map((r) => r.record_date), thisMonth())
  const inMonth = records.filter((r) => !month || r.record_date.startsWith(month))
  const t = q.trim().toLowerCase()
  const rows = inMonth.filter((r) => {
    if (hasLocations && loc && locOf(r) !== loc) return false
    if (hasTanks && tank && tankOf(r) !== tank) return false
    if (!t) return true
    const m = machineById.get(r.machine_id)
    return [m?.name, m?.reg_no, m?.machine_type, r.issued_by, r.remark].some((v) => String(v || '').toLowerCase().includes(t))
  })
  // Litres of the month per location (all machines of the month, not the search).
  const byLocation = [...locations.map((l) => [l.id, l.name]), ['none', 'No location']]
    .map(([id, name]) => {
      const list = inMonth.filter((r) => locOf(r) === id)
      return { id, name, count: list.length, litres: sum(list, 'litres') }
    })
    .filter((x) => x.count > 0)
  // Litres of the month out of each tank (the location filter applied, not the search).
  const byTank = !hasTanks
    ? []
    : [...tanks.map((x) => [x.id, x.name]), ['none', 'No tank']]
        .map(([id, name]) => {
          const list = inMonth.filter((r) => tankOf(r) === id && (!hasLocations || !loc || locOf(r) === loc))
          return { id, name, count: list.length, litres: sum(list, 'litres') }
        })
        .filter((x) => x.count > 0)

  // The grid: every machine (location / search applied) down the left; a machine no longer active
  // only when it has fuel in the month.
  const gridMonth = month || thisMonth()
  // The grid's records: with a tank chosen, only that tank's
  const gridRecords = hasTanks && tank ? records.filter((r) => tankOf(r) === tank) : records
  const chosenTank = tanks.find((x) => x.id === tank)
  const gridMachines = machines.filter((mc) => {
    if (hasLocations && loc && (locationName.has(mc.location_id) ? mc.location_id : 'none') !== loc) return false
    if (t && ![mc.name, mc.reg_no, mc.machine_type].some((v) => String(v || '').toLowerCase().includes(t))) return false
    const fuelled = gridRecords.some((r) => r.machine_id === mc.id && r.record_date.startsWith(gridMonth))
    // A tank chosen: the machines fuelled from it this month, and the active machines of the locations it serves
    if (hasTanks && tank) return fuelled || (chosenTank && mc.is_active !== false && (chosenTank.location_ids || []).includes(mc.location_id))
    return mc.is_active !== false || fuelled
  })

  const canAdd = access.can('fuel_record', 'add')
  // Site workers (Add only, no View) get the phone form straight away.
  if (!access.can('fuel_record', 'view') && canAdd) return <Navigate to="/app/fuel" replace />
  const canEdit = access.can('fuel_record', 'edit')
  const canDelete = access.can('fuel_record', 'delete')

  async function remove(r) {
    if (!window.confirm(`Delete the record of ${day(r.record_date)} · ${vehicleLabel(machineById.get(r.machine_id))} · ${num(r.litres, 3, 3)} L?`)) return
    setBusyId(r.id)
    try {
      await deleteFuelRecord(r.id)
      ;[r.photo_path, r.qr_photo_path, r.zero_photo_path].forEach(removeRecordPhoto)
      await load()
    } catch (e) {
      setError(e.message || 'Could not delete.')
    } finally {
      setBusyId(null)
    }
  }

  function exportCsv() {
    downloadCsv(
      `fuel-usage-record-${month || 'all'}.csv`,
      [
        { header: 'Date', value: (r) => r.record_date },
        { header: 'Machine', value: (r) => vehicleLabel(machineById.get(r.machine_id)) },
        { header: 'Type', value: (r) => machineById.get(r.machine_id)?.machine_type || '' },
        ...(hasLocations ? [{ header: 'Location', value: (r) => locationName.get(machineById.get(r.machine_id)?.location_id) || '' }] : []),
        ...(hasTanks ? [{ header: 'Tank', value: (r) => tankName.get(r.tank_id) || '' }] : []),
        { header: 'Litres', value: (r) => r.litres },
        { header: 'Issued by', value: (r) => r.issued_by || '' },
        { header: 'Remark', value: (r) => r.remark || '' }
      ],
      rows
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader
        right={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={exportCsv} disabled={loading || rows.length === 0}>
              <IconDownload width={18} height={18} /> CSV
            </Button>
            {canAdd && (
              <Button onClick={() => setEditing({})} disabled={loading}>
                <IconPlus width={18} height={18} /> New record
              </Button>
            )}
          </div>
        }
      />
      <ErrorBox>{error}</ErrorBox>

      <Stats
        items={[
          ['Records', num(rows.length, 0)],
          ['Litres issued', `${num(sum(rows, 'litres'), 3, 3)} L`],
          ['Machines fuelled', num(new Set(rows.map((r) => r.machine_id)).size, 0)],
          ['Average per record', rows.length ? `${num(sum(rows, 'litres') / rows.length, 1)} L` : '—']
        ]}
      />

      {hasLocations && byLocation.length > 0 && (
        <Card className="p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Litres by location{month ? '' : ' (all months)'}</p>
          <div className="flex flex-wrap gap-2">
            {byLocation.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => setLoc(loc === x.id ? '' : x.id)}
                className={`rounded-xl border px-3 py-2 text-left text-sm ${loc === x.id ? 'border-brand bg-brand-light/50' : 'border-slate-200 hover:border-brand'}`}
              >
                <span className="block font-medium text-slate-800">{x.name}</span>
                <span className="text-slate-500">
                  {num(x.litres, 3, 3)} L · {x.count} record{x.count === 1 ? '' : 's'}
                </span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {byTank.length > 0 && (
        <Card className="p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Litres by diesel tank{month ? '' : ' (all months)'}</p>
          <div className="flex flex-wrap gap-2">
            {byTank.map((x) => (
              <button
                key={x.id}
                type="button"
                onClick={() => setTank(tank === x.id ? '' : x.id)}
                className={`rounded-xl border px-3 py-2 text-left text-sm ${tank === x.id ? 'border-brand bg-brand-light/50' : 'border-slate-200 hover:border-brand'}`}
              >
                <span className="block font-medium text-slate-800">{x.name}</span>
                <span className="text-slate-500">
                  {num(x.litres, 3, 3)} L · {x.count} record{x.count === 1 ? '' : 's'}
                </span>
              </button>
            ))}
          </div>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-5 py-3">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5" role="tablist" aria-label="View">
            {[
              ['grid', 'Monthly table'],
              ['list', 'List']
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={view === k}
                onClick={() => {
                  setView(k)
                  if (k === 'grid' && !month) setMonth(thisMonth())
                }}
                className={`h-9 rounded-md px-3 text-sm font-semibold ${view === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <MonthSelect months={months} value={view === 'grid' ? gridMonth : month} onChange={setMonth} allLabel={view === 'grid' ? undefined : 'All months'} />
          {hasLocations && (
            <div className="sm:w-56">
              <Select value={loc} onChange={(e) => setLoc(e.target.value)} className="h-10" aria-label="Location">
                <option value="">All locations</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
                <option value="none">No location</option>
              </Select>
            </div>
          )}
          {tanks.length > 1 && (
            <div className="sm:w-48">
              <Select value={tank} onChange={(e) => setTank(e.target.value)} className="h-10" aria-label="Diesel tank">
                <option value="">All tanks</option>
                {tanks.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
                <option value="none">No tank</option>
              </Select>
            </div>
          )}
          <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search machine, issued by, remark…" className="h-10 sm:ml-auto sm:w-72" />
        </div>
        {loading ? (
          <Loading />
        ) : view === 'grid' ? (
          gridMachines.length === 0 ? (
            <Empty>{machines.length ? 'No machine matches.' : 'No machines yet.'}</Empty>
          ) : (
            <div className="p-3">
              <FuelRecordGrid
                month={gridMonth}
                machines={gridMachines}
                records={gridRecords}
                onOpen={
                  canEdit
                    ? (rs) => {
                        // one record: open it; more on the same day: the list of that machine and month
                        if (rs.length === 1) return setEditing(rs[0])
                        const mc = machineById.get(rs[0].machine_id)
                        setMonth(gridMonth)
                        setQ(mc?.reg_no || mc?.name || '')
                        setView('list')
                      }
                    : undefined
                }
              />
              <p className="mt-2 text-xs text-slate-500">Litres filled each day, from the records keyed in (Mantap or here). Hover a box to see who issued it{canEdit ? '; click it to open the record' : ''}.</p>
            </div>
          )
        ) : rows.length === 0 ? (
          <Empty>{records.length ? 'No records match.' : canAdd ? 'No records yet. Press “New record” to add the first one.' : 'No records yet.'}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-5 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Machine</th>
                  {hasLocations && <th className="px-3 py-2.5">Location</th>}
                  {hasTanks && <th className="px-3 py-2.5">Tank</th>}
                  <th className="px-3 py-2.5 text-right">Litres</th>
                  <th className="px-3 py-2.5">Issued by</th>
                  <th className="px-3 py-2.5">Remark</th>
                  {(canEdit || canDelete) && <th className="w-24 px-3 py-2.5 text-center">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const m = machineById.get(r.machine_id)
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/60">
                      <td className="whitespace-nowrap px-5 py-3 text-slate-700">{day(r.record_date)}</td>
                      <td className="px-3 py-3">
                        <span className="font-semibold text-slate-800">{vehicleLabel(m)}</span>
                        {m?.machine_type && <span className="block text-xs text-slate-500">{m.machine_type}</span>}
                      </td>
                      {hasLocations && <td className="px-3 py-3 text-slate-700">{locationName.get(m?.location_id) || '—'}</td>}
                      {hasTanks && <td className="px-3 py-3 text-slate-700">{tankName.get(r.tank_id) || '—'}</td>}
                      <td className="px-3 py-3 text-right font-medium tabular-nums text-slate-800">
                        <span className="inline-flex items-center justify-end gap-1.5">
                          {/* Photos from Worker CMMS (QR label, Before, After): one icon opens them all */}
                          {recordPhotos(r).length > 0 && (
                            <button
                              onClick={() => setViewing({ photos: recordPhotos(r), title: `${day(r.record_date)} · ${vehicleLabel(m)}` })}
                              className="text-slate-400 hover:text-brand"
                              title="View photos"
                              aria-label="View photos"
                            >
                              <IconImage width={18} height={18} />
                            </button>
                          )}
                          {num(r.litres, 3, 3)}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-slate-700">{r.issued_by || '—'}</td>
                      <td className="max-w-xs px-3 py-3 text-slate-500">{r.remark || ''}</td>
                      {(canEdit || canDelete) && (
                        <td className="px-3 py-3">
                          <div className="flex items-center justify-center gap-0.5">
                            {canEdit && (
                              <button onClick={() => setEditing(r)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-brand" title="Edit" aria-label="Edit">
                                <IconPencil width={18} height={18} />
                              </button>
                            )}
                            {canDelete && (
                              <button onClick={() => remove(r)} disabled={busyId === r.id} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30" title="Delete" aria-label="Delete">
                                <IconTrash width={18} height={18} />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50/80 font-semibold text-slate-800">
                  <td className="px-5 py-2.5" colSpan={2 + (hasLocations ? 1 : 0) + (hasTanks ? 1 : 0)}>
                    Total
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(sum(rows, 'litres'), 3, 3)}</td>
                  <td colSpan={canEdit || canDelete ? 3 : 2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <RecordModal
          company={company}
          record={editing}
          machines={machines}
          locations={locations}
          tanks={tanks}
          startLocation={loc && loc !== 'none' ? loc : ''}
          onClose={() => setEditing(null)}
          onSaved={load}
          onViewPhotos={(start) => setViewing({ photos: recordPhotos(editing), title: 'Edit fuel usage record', start })}
        />
      )}
      {viewing && <PhotoGallery photos={viewing.photos} start={viewing.start || 0} title={viewing.title} onClose={() => setViewing(null)} />}
    </div>
  )
}

// Add / edit one record. With locations, a Location box narrows the machine list.
function RecordModal({ company, record, machines, locations, tanks, startLocation, onClose, onSaved, onViewPhotos }) {
  const { user } = useAuth()
  const isNew = !record.id
  const [f, setF] = useState({
    record_date: record.record_date || today(),
    machine_id: record.machine_id || '',
    litres: record.litres ?? '',
    issued_by: record.issued_by ?? (isNew ? user?.fullName || '' : ''),
    remark: record.remark || '',
    tank_id: record.tank_id || ''
  })
  const [loc, setLoc] = useState(isNew ? startLocation : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))

  // Active machines that take fuel (plus the record's own machine when editing).
  const choices = machines.filter(
    (m) => m.id === f.machine_id || (m.is_active !== false && m.fuel_type !== 'none' && (!loc || (loc === 'none' ? !m.location_id : m.location_id === loc)))
  )
  const machine = machines.find((m) => m.id === f.machine_id)
  const overTank = machine?.tank_capacity_l && Number(f.litres) > Number(machine.tank_capacity_l)
  // Diesel tanks of the machine's location (all tanks when it has none), plus the record's own tank
  const tankChoices = tanks.filter((x) => x.id === f.tank_id || tanksFor(tanks, machine?.location_id).includes(x))
  // A new record of a machine whose location has one tank: that tank
  useEffect(() => {
    if (!isNew || !machine) return
    const here = tanksFor(tanks, machine.location_id)
    setF((x) => (here.some((t) => t.id === x.tank_id) ? x : { ...x, tank_id: here.length === 1 ? here[0].id : '' }))
  }, [machine?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e) {
    e.preventDefault()
    if (!f.machine_id) return setError('Choose a machine.')
    if (!(Number(f.litres) > 0)) return setError('Litres must be more than 0.')
    setBusy(true)
    setError('')
    try {
      await saveFuelRecord(company.id, {
        id: record.id,
        record_date: f.record_date,
        machine_id: f.machine_id,
        litres: Number(f.litres),
        issued_by: f.issued_by.trim() || null,
        remark: f.remark.trim() || null,
        // only once tanks are set up (before the migration the column is not there)
        ...(tanks.length || record.tank_id ? { tank_id: f.tank_id || null } : {})
      })
      await onSaved()
      onClose()
    } catch (e2) {
      setError(e2.message || 'Could not save.')
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={isNew ? 'New fuel usage record' : 'Edit fuel usage record'}>
      <form onSubmit={save} className="space-y-3">
        <ErrorBox>{error}</ErrorBox>
        <div className="grid grid-cols-2 gap-3">
          <F label="Date">
            <input type="date" required max={today()} value={f.record_date} onChange={set('record_date')} className={inputCls} />
          </F>
          {locations.length > 0 ? (
            <F label="Location">
              <select value={loc} onChange={(e) => setLoc(e.target.value)} className={inputCls}>
                <option value="">All locations</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
                <option value="none">No location</option>
              </select>
            </F>
          ) : (
            <span />
          )}
          <F label="Machine" span hint={choices.length === 0 ? 'No active machine here. Add machines in Machinery Manage → Machinery Profile.' : null}>
            <select required value={f.machine_id} onChange={set('machine_id')} className={inputCls}>
              <option value="">Choose a machine…</option>
              {choices.map((m) => (
                <option key={m.id} value={m.id}>
                  {vehicleLabel(m)}
                  {m.machine_type ? ` · ${m.machine_type}` : ''}
                </option>
              ))}
            </select>
          </F>
          {tanks.length > 0 && (
            <F label="Diesel tank" span hint={machine && tankChoices.length === 0 ? 'No tank gives diesel to this machine’s location (Fuel Manage → System master setting).' : null}>
              <select value={f.tank_id} onChange={set('tank_id')} className={inputCls}>
                <option value="">—</option>
                {tankChoices.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </F>
          )}
          <F label="Litres" span hint={overTank ? `More than the tank (${num(machine.tank_capacity_l, 0)} L). Check the figure.` : null}>
            <input type="number" inputMode="decimal" required min="0.001" step="0.001" value={f.litres} onChange={set('litres')} className={inputCls} />
          </F>
          <F label="Issued by" span>
            <input value={f.issued_by} onChange={set('issued_by')} maxLength={120} className={inputCls} placeholder="Who pumped the fuel" />
          </F>
          <F label="Remark" span>
            <input value={f.remark} onChange={set('remark')} maxLength={400} className={inputCls} placeholder="Optional" />
          </F>
          {/* Photos taken in Worker CMMS: view only (tap one to see it large) */}
          {recordPhotos(record).length > 0 && (
            <div className="col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-600">Photos</span>
              <PhotoStrip photos={recordPhotos(record)} onOpen={onViewPhotos} />
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

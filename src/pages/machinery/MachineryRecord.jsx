import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Button, Card, Select } from '../../components/ui.jsx'
import { IconPlus } from '../../components/icons.jsx'
import { DipRecordForm, MeterReadingForm } from '../../components/machinery/RecordForms.jsx'
import { Empty, ErrorBox, Loading, MonthSelect, Stats, monthsOf } from '../../components/diesel/shared.jsx'
import MeterReadingGrid from '../../components/machinery/MeterReadingGrid.jsx'
import DipYearGrid from '../../components/machinery/DipYearGrid.jsx'
import { listTanks, listVehicles, vehicleLabel } from '../../lib/diesel.js'
import { listLocations } from '../../lib/companies.js'
import { deleteDipRecord, deleteMeterReading, listDipRecords, listMeterReadings, meterMonth, saveDipRecord, saveMeterReading } from '../../lib/machineryRecords.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { usePerms } from '../../lib/perms.js'
import { num, thisMonth, today } from '../../lib/format.js'

const TABS = [
  ['meter', 'Meter Reading'],
  ['dipping', 'Dipping']
]

// Machinery Manage → Machinery Record: the machines' SMU / meter readings by
// month (usage = latest reading − 1st day of the month) and the diesel tanks'
// dipping records.
export default function MachineryRecord() {
  const { current: company } = useCompany()
  const perms = usePerms(company?.id)
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'dipping' ? 'dipping' : 'meter'
  const [machines, setMachines] = useState([])
  const [locations, setLocations] = useState([])
  const [tanks, setTanks] = useState([])
  const [readings, setReadings] = useState([])
  const [dips, setDips] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [month, setMonth] = useState(thisMonth())
  const [loc, setLoc] = useState('') // '' = all, 'none' = no location, else a location id
  const [machineId, setMachineId] = useState('')
  const [year, setYear] = useState(thisMonth().slice(0, 4))
  const [tankId, setTankId] = useState('')
  const [editReading, setEditReading] = useState(null) // null | {} new | reading
  const [editDip, setEditDip] = useState(null)

  const load = useCallback(async () => {
    if (!company) return
    try {
      const [m, l, t, r, d] = await Promise.all([
        listVehicles(company.id),
        listLocations(company.id).catch(() => []),
        listTanks(company.id).catch(() => []),
        listMeterReadings(company.id),
        listDipRecords(company.id)
      ])
      setMachines(m)
      setLocations(l.filter((x) => x.is_active !== false))
      setTanks(t)
      setReadings(r)
      setDips(d)
      setError('')
    } catch (e) {
      setError(e.message || 'Could not load the records.')
    } finally {
      setLoading(false)
    }
  }, [company])
  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  const locationName = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations])
  const hasLocations = locations.length > 0
  const byMachine = useMemo(() => {
    const m = new Map()
    for (const r of readings) m.set(r.machine_id, [...(m.get(r.machine_id) || []), r])
    return m
  }, [readings])
  const readingsOf = (id) => byMachine.get(id) || []
  const locOf = (mc) => (locationName.has(mc.location_id) ? mc.location_id : 'none')

  // Machines of the location chosen; a machine no longer active only when it has readings in the month.
  const inLoc = machines.filter((mc) => !hasLocations || !loc || locOf(mc) === loc)
  const gridMachines = inLoc.filter((mc) => (!machineId || mc.id === machineId) && (mc.is_active !== false || readingsOf(mc.id).some((r) => r.reading_date.startsWith(month))))
  const months = monthsOf(readings.map((r) => r.reading_date), thisMonth())
  const usages = gridMachines.map((mc) => meterMonth(readingsOf(mc.id), month))
  // Dipping: the years with records and this year, newest first; tanks in use, or with dips that year.
  const years = [...new Set([thisMonth().slice(0, 4), ...dips.map((d) => String(d.dip_date).slice(0, 4))])].sort().reverse()
  const gridTanks = tanks.filter((t) => (!tankId || t.id === tankId) && (t.is_active !== false || dips.some((d) => d.tank_id === t.id && String(d.dip_date).startsWith(year))))

  const canAdd = perms.can('records', 'add')
  const canEdit = perms.can('records', 'edit')
  const canDelete = perms.can('records', 'delete')
  // The reading of a machine just before a date (to warn of a lower number).
  const lastBefore = (machineId, date, exceptId) => {
    const before = readingsOf(machineId).filter((r) => r.id !== exceptId && r.reading_date <= date)
    return before.length ? before[before.length - 1] : null
  }
  // A box of the month: the day's reading opens (edit), an empty box adds one for that machine and day.
  function openDay(mc, date) {
    const rs = readingsOf(mc.id).filter((r) => r.reading_date === date)
    if (rs.length) return canEdit || canDelete ? setEditReading(rs[rs.length - 1]) : undefined
    if (canAdd && date <= today()) setEditReading({ machine_id: mc.id, reading_date: date })
  }
  // A month of a tank: its dipping opens (edit); none: a new one on that month (today, or the month's last day).
  function openMonth(t, m, d) {
    if (d) return canEdit || canDelete ? setEditDip(d) : undefined
    const ym = `${year}-${String(m).padStart(2, '0')}`
    if (!canAdd || ym > thisMonth()) return
    const last = `${ym}-${String(new Date(Number(year), m, 0).getDate()).padStart(2, '0')}`
    setEditDip({ tank_id: t.id, dip_date: ym === thisMonth() ? today() : last })
  }

  if (!perms.loaded) return null
  if (!perms.can('records', 'view')) return <p className="mx-auto mt-10 max-w-md text-center text-sm text-slate-500">No access to Machinery Record. Ask your admin to give you access in CMMS 2 User Access.</p>

  return (
    <div className="space-y-4">
      <PageHeader
        title="Machinery Record"
        subtitle={`${company?.name || ''} · machine meter readings and diesel tank dipping`}
        right={
          canAdd && (
            <Button onClick={() => (tab === 'meter' ? setEditReading({ machine_id: machineId || '' }) : setEditDip({ tank_id: tankId || '' }))} disabled={loading || (tab === 'dipping' && tanks.length === 0)}>
              <IconPlus width={18} height={18} /> {tab === 'meter' ? 'New reading' : 'New dipping'}
            </Button>
          )
        }
      />
      <ErrorBox>{error}</ErrorBox>

      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5" role="tablist" aria-label="Record">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setParams(k === 'meter' ? {} : { tab: k }, { replace: true })}
            className={`h-10 rounded-md px-4 text-sm font-semibold ${tab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'meter' ? (
        <>
          <Stats
            items={[
              ['Machines', num(gridMachines.length, 0)],
              ['With readings this month', num(usages.filter((u) => u.count > 0).length, 0)],
              ['Readings this month', num(usages.reduce((s, u) => s + u.count, 0), 0)],
              ['Total usage', num(usages.reduce((s, u) => s + (u.usage || 0), 0), 1)]
            ]}
          />
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-5 py-3">
              <MonthSelect months={months} value={month} onChange={setMonth} />
              {hasLocations && (
                <div className="sm:w-56">
                  <Select
                    value={loc}
                    onChange={(e) => {
                      setLoc(e.target.value)
                      setMachineId('')
                    }}
                    className="h-10"
                    aria-label="Location"
                  >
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
              <div className="sm:w-64">
                <Select value={machineId} onChange={(e) => setMachineId(e.target.value)} className="h-10" aria-label="Machine">
                  <option value="">All machines</option>
                  {inLoc
                    .filter((mc) => mc.is_active !== false || readingsOf(mc.id).length)
                    .map((mc) => (
                      <option key={mc.id} value={mc.id}>
                        {vehicleLabel(mc)}
                      </option>
                    ))}
                </Select>
              </div>
            </div>
            {loading ? (
              <Loading />
            ) : gridMachines.length === 0 ? (
              <Empty>{machines.length ? 'No machine matches.' : 'No machines yet.'}</Empty>
            ) : (
              <div className="p-3">
                <MeterReadingGrid month={month} machines={gridMachines} readingsOf={readingsOf} onOpen={canAdd || canEdit || canDelete ? openDay : undefined} />
                <p className="mt-2 text-xs text-slate-500">
                  The meter reading (SMU) of each day. Usage = latest reading of the month − reading of the 1st day. No reading on the 1st: the month starts from the last reading before it (shown in grey italics). Hover a box for its details.
                  {canAdd ? ' Click an empty box to add that day’s reading; click a reading to edit it.' : canEdit ? ' Click a reading to edit it.' : ''}
                </p>
              </div>
            )}
          </Card>
        </>
      ) : (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-5 py-3">
            <div className="sm:w-32">
              <Select value={year} onChange={(e) => setYear(e.target.value)} className="h-10" aria-label="Year">
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </Select>
            </div>
            {tanks.length > 1 && (
              <div className="sm:w-56">
                <Select value={tankId} onChange={(e) => setTankId(e.target.value)} className="h-10" aria-label="Diesel tank">
                  <option value="">All tanks</option>
                  {tanks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>
          {loading ? (
            <Loading />
          ) : gridTanks.length === 0 ? (
            <Empty>No diesel tank yet. Add the tanks in Fuel Manage → System setting.</Empty>
          ) : (
            <div className="p-3">
              <DipYearGrid year={year} tanks={gridTanks} dips={dips} onOpen={canAdd || canEdit || canDelete ? openMonth : undefined} />
              <p className="mt-2 text-xs text-slate-500">
                Each tank is dipped once a month: litres in the tank (from its tank chart) and the dip height. Hover a box for the date and who dipped.
                {canAdd ? ' Click an empty month to add its dipping; click a dipping to edit it.' : canEdit ? ' Click a dipping to edit it.' : ''}
              </p>
            </div>
          )}
        </Card>
      )}

      {editReading && (
        <MeterReadingForm
          record={editReading}
          machines={machines.filter((mc) => mc.is_active !== false || mc.id === editReading.machine_id)}
          lastBefore={lastBefore}
          canDelete={canDelete}
          onSave={async (row) => {
            await saveMeterReading(company.id, row)
            await load()
          }}
          onDelete={async (id) => {
            await deleteMeterReading(id)
            await load()
          }}
          onClose={() => setEditReading(null)}
        />
      )}
      {editDip && (
        <DipRecordForm
          record={editDip}
          tanks={tanks.filter((t) => t.is_active !== false || t.id === editDip.tank_id)}
          canDelete={canDelete}
          onSave={async (row) => {
            await saveDipRecord(company.id, row)
            await load()
          }}
          onDelete={async (id) => {
            await deleteDipRecord(id)
            await load()
          }}
          onClose={() => setEditDip(null)}
        />
      )}
    </div>
  )
}

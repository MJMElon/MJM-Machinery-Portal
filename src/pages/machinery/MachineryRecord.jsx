import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Card, Select } from '../../components/ui.jsx'
import { Empty, ErrorBox, Loading, MonthSelect, Stats, monthsOf } from '../../components/diesel/shared.jsx'
import MeterReadingGrid from '../../components/machinery/MeterReadingGrid.jsx'
import DipYearGrid from '../../components/machinery/DipYearGrid.jsx'
import { listTanks, listVehicles, vehicleLabel } from '../../lib/diesel.js'
import { listLocations } from '../../lib/companies.js'
import { listDipRecords, listMeterReadings, meterMonth } from '../../lib/machineryRecords.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { usePerms } from '../../lib/perms.js'
import { num, thisMonth } from '../../lib/format.js'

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

  if (!perms.loaded) return null
  if (!perms.can('records', 'view')) return <p className="mx-auto mt-10 max-w-md text-center text-sm text-slate-500">No access to Machinery Record. Ask your admin to give you access in CMMS 2 User Access.</p>

  return (
    <div className="space-y-4">
      <PageHeader title="Machinery Record" subtitle={`${company?.name || ''} · machine meter readings and diesel tank dipping`} />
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
                <MeterReadingGrid month={month} machines={gridMachines} readingsOf={readingsOf} />
                <p className="mt-2 text-xs text-slate-500">
                  The meter reading (SMU) of each day. Usage = latest reading of the month − reading of the 1st day. No reading on the 1st: the month starts from the last reading before it (shown in grey italics). Hover a box for its details.
                  {readings.length === 0 && ' No meter readings yet: they show here once their source is connected.'}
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
              <DipYearGrid year={year} tanks={gridTanks} dips={dips} />
              <p className="mt-2 text-xs text-slate-500">
                Each tank is dipped once a month: litres in the tank (from its tank chart) and the dip height. Hover a box for the date and who dipped.
                {dips.length === 0 && ' No dipping records yet: they show here once their source is connected.'}
              </p>
            </div>
          )}
        </Card>
      )}
    </div>
  )
}

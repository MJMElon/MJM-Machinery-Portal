import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { getMonthTasks, listCompanies, listMachines, listPieceRates, isMonthLocked } from '../../db/repo.js'
import { liveAmount, rateBook } from '../../lib/claimRate.js'
import { formatHours } from '../../lib/duration.js'
import { TaskStatus } from '../../db/models.js'
import { monthKeyOf, monthLabel, shiftMonth, formatMoney, personName } from '../../lib/format.js'

// "3,808 unit", "105.6 jam": thousands separated, at most 2 decimal places
const qtyText = (v, unit) => `${(Number(v) || 0).toLocaleString('en-MY', { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ''}`
// the plot (block) of an area "UNN 1 · U10" → "U10"; none for an area that is only a location
const plotOf = (area) => (String(area || '').includes(' · ') ? String(area).split(' · ').slice(1).join(' · ') : '')
import { Button, Card, Select, Spinner, TextInput } from '../../components/ui.jsx'
import { IconChevron, IconPlus } from '../../components/icons.jsx'
import { useAuth } from '../../auth/AuthContext.jsx'
import AddWorkModal from './AddWorkModal.jsx'

// MachTrek (office) → Work listing: every piece of work the operators sent in from MachTrek on
// the phone, one row each: the day, the machine, who, what work (its piece rate) and how much
// was done in that work's own unit (trip, m, jam …). All operators of a month in one list.
const day = (k) => (k ? new Date(k + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')

export default function WorkListing() {
  const navigate = useNavigate()
  const [monthKey, setMonthKey] = useState(monthKeyOf(new Date()))
  const { user } = useAuth()
  // opens on the company chosen in CMMS 2
  const companyId = user?.companyId || '' // the company chosen in CMMS 2 (top left)
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState('')
  const [machineF, setMachineF] = useState('') // filter: one machine ('' = all)
  const [operatorF, setOperatorF] = useState('') // filter: one operator ('' = all)
  // the amounts at each machine's own piece rates (a locked month keeps its figures)
  const locked = useLiveQuery(() => isMonthLocked(monthKey), [monthKey], false)
  const allMachines = useLiveQuery(() => listMachines({ includeInactive: true }), [], [])
  const allRates = useLiveQuery(() => listPieceRates({ includeInactive: true }), [], [])
  const book = useMemo(() => (locked ? null : rateBook(allMachines, allRates)), [locked, allMachines, allRates])
  const companies = useLiveQuery(() => listCompanies({ includeInactive: true }), [], [])
  const tasks = useLiveQuery(() => getMonthTasks({ monthKey }), [monthKey], undefined)
  const companyName = useMemo(() => new Map((companies || []).map((c) => [c.id, c.shortName || c.name])), [companies])
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(monthKeyOf(new Date()), -i))

  // the machines and operators of this month (this company), for the two filters
  const inCompany = useMemo(() => (tasks || []).filter((r) => !companyId || r.companyId === companyId), [tasks, companyId])
  const pickList = (idOf, nameOf) => [...new Map(inCompany.filter((r) => idOf(r)).map((r) => [idOf(r), nameOf(r) || '—'])).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1]), undefined, { numeric: true }))
  const machineList = pickList((r) => r.machineId, (r) => r.machineName)
  const operatorList = pickList((r) => r.operatorId, (r) => personName(r.operatorName))

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    return inCompany
      .filter((r) => (!machineF || r.machineId === machineF) && (!operatorF || r.operatorId === operatorF) && (!t || [r.machineName, r.operatorName, r.pieceRateName, r.areaName, r.notes].some((v) => String(v || '').toLowerCase().includes(t))))
      .sort((a, b) => String(b.dayKey).localeCompare(String(a.dayKey)) || String(b.startTime || '').localeCompare(String(a.startTime || '')))
  }, [inCompany, q, machineF, operatorF])

  // the month summary of what is listed: amount, records, working days, hours
  const summary = useMemo(() => {
    const done = rows.filter((r) => r.status === TaskStatus.COMPLETED)
    return {
      amount: done.reduce((s, r) => s + (book ? liveAmount(r, book) : Number(r.amount) || 0), 0),
      records: rows.length,
      days: new Set(done.map((r) => r.dayKey).filter(Boolean)).size,
      minutes: done.reduce((s, r) => s + (Number(r.durationMinutes) || 0), 0),
      open: rows.length - done.length
    }
  }, [rows, book])
  const atCurrent = monthKey >= monthKeyOf(new Date())

  // the unit of a record: its piece rate's own unit (Machinery Piece Rate), else what it carried
  const rateUnit = useMemo(() => new Map((allRates || []).map((x) => [x.id, x.unit])), [allRates])
  const unitOf = (r) => String((r.pieceRateId && rateUnit.get(r.pieceRateId)) || r.unit || '').trim()
  // the total of each unit (trips with trips, metres with metres)
  const totals = useMemo(() => {
    const m = new Map()
    for (const r of rows) if (r.status === TaskStatus.COMPLETED && r.quantity != null) m.set(unitOf(r), (m.get(unitOf(r)) || 0) + Number(r.quantity))
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [rows])

  return (
    <div className="space-y-3 pb-4">
      {/* The month: what the listed work comes to (each machine's own piece rates) */}
      <Card className="p-4">
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => setMonthKey(shiftMonth(monthKey, -1))} className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Previous month">
            <IconChevron width={20} height={20} className="rotate-180" />
          </button>
          <div className="text-center">
            <p className="text-sm font-semibold text-slate-700">{monthLabel(monthKey)}</p>
            <p className="text-2xl font-bold text-slate-900">{formatMoney(summary.amount, 'RM')}</p>
          </div>
          <button type="button" onClick={() => setMonthKey(shiftMonth(monthKey, 1))} disabled={atCurrent} className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30" aria-label="Next month">
            <IconChevron width={20} height={20} />
          </button>
        </div>
        <div className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-slate-500">
          <span>{summary.records} records</span>
          <span>·</span>
          <span>{summary.days} working days</span>
          <span>·</span>
          <span>{formatHours(summary.minutes)}</span>
          {summary.open > 0 && (
            <>
              <span>·</span>
              <span className="text-amber-600">{summary.open} unfinished</span>
            </>
          )}
        </div>
      </Card>
      <Card className="overflow-hidden">
        <h2 className="border-b border-slate-200 px-4 py-3 text-center font-display text-lg font-extrabold tracking-tight text-slate-900 sm:text-xl">Machinery Work Done Record</h2>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
          <Select value={monthKey} onChange={(e) => setMonthKey(e.target.value)} className="h-10 sm:w-44" aria-label="Month">
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </Select>
          <Select value={machineF} onChange={(e) => setMachineF(e.target.value)} className="h-10 sm:w-56" aria-label="Machine">
            <option value="">All machines</option>
            {machineList.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
          <Select value={operatorF} onChange={(e) => setOperatorF(e.target.value)} className="h-10 sm:w-48" aria-label="Operator">
            <option value="">All operators</option>
            {operatorList.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
          <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="h-10 sm:ml-auto sm:w-64" />
          <Button size="sm" onClick={() => setAdding(true)} className="h-10">
            <IconPlus width={18} height={18} /> Add work
          </Button>
        </div>
        {tasks === undefined ? (
          <div className="flex justify-center py-12 text-brand">
            <Spinner className="h-7 w-7" />
          </div>
        ) : rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">No work recorded in {monthLabel(monthKey)}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] table-fixed text-sm">
              <colgroup>
                <col className="w-14" />
                <col className="w-[13%]" />
                <col className="w-[17%]" />
                <col className="w-[17%]" />
                <col />
                <col className="w-[13%]" />
                <col className="w-[13%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2.5">No.</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Machine</th>
                  <th className="px-3 py-2.5">Operator</th>
                  <th className="px-3 py-2.5">Work</th>
                  <th className="px-3 py-2.5 text-right">Quantity</th>
                  <th className="px-3 py-2.5">Area</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r, i) => {
                  const done = r.status === TaskStatus.COMPLETED
                  return (
                    <tr key={r.id} onClick={() => navigate(`/machtrek/task/${r.id}`)} className="cursor-pointer hover:bg-slate-50/60" title="Open this record">
                      <td className="px-4 py-2.5 font-semibold tabular-nums text-slate-500">{i + 1}</td>
                      <td className="px-3 py-2.5 text-slate-700">{day(r.dayKey)}</td>
                      <td className="break-words px-3 py-2.5 font-semibold text-slate-800">
                        {r.machineName || '—'}
                        {!companyId && r.companyId && <span className="block text-xs font-normal text-slate-400">{companyName.get(r.companyId) || ''}</span>}
                      </td>
                      <td className="break-words px-3 py-2.5 text-slate-700">{personName(r.operatorName) || '—'}</td>
                      <td className="break-words px-3 py-2.5 text-slate-700">
                        {r.pieceRateName || <span className="text-amber-600">In progress</span>}
                        {/* where the work was done: the plot, e.g. loading soil at U10 */}
                        {plotOf(r.areaName) && <span className="block text-xs font-semibold text-slate-500">Plot {plotOf(r.areaName)}</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">{done && r.quantity != null ? qtyText(r.quantity, unitOf(r)) : '—'}</td>
                      <td className="break-words px-3 py-2.5 text-slate-700">{r.areaName || '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > 0 && (
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-slate-200 bg-slate-50 px-4 py-3 text-sm">
            <span className="font-bold text-slate-800">{rows.length} records</span>
            <span className="flex flex-wrap gap-x-5 tabular-nums text-slate-600">
              {totals.map(([unit, n]) => (
                <span key={unit}>
                  Total <b className="text-slate-900">{qtyText(n, unit)}</b>
                </span>
              ))}
            </span>
          </div>
        )}
      </Card>
      {adding && <AddWorkModal companyId={companyId || user?.companyId || ''} onClose={() => setAdding(false)} />}
    </div>
  )
}

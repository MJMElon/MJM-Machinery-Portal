import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { getMonthTasks, listCompanies } from '../../db/repo.js'
import { TaskStatus } from '../../db/models.js'
import { monthKeyOf, monthLabel, shiftMonth, formatQty } from '../../lib/format.js'
import { Button, Card, Select, Spinner, TextInput } from '../../components/ui.jsx'
import { IconPlus } from '../../components/icons.jsx'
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
  const [companyId, setCompanyId] = useState(user?.companyId || '')
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState('')
  const companies = useLiveQuery(() => listCompanies({ includeInactive: true }), [], [])
  const tasks = useLiveQuery(() => getMonthTasks({ monthKey }), [monthKey], undefined)
  const companyName = useMemo(() => new Map((companies || []).map((c) => [c.id, c.shortName || c.name])), [companies])
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(monthKeyOf(new Date()), -i))

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (tasks || [])
      .filter((r) => (!companyId || r.companyId === companyId) && (!t || [r.machineName, r.operatorName, r.pieceRateName, r.areaName, r.notes].some((v) => String(v || '').toLowerCase().includes(t))))
      .sort((a, b) => String(b.dayKey).localeCompare(String(a.dayKey)) || String(b.startTime || '').localeCompare(String(a.startTime || '')))
  }, [tasks, companyId, q])

  // the total of each unit (trips with trips, metres with metres)
  const totals = useMemo(() => {
    const m = new Map()
    for (const r of rows) if (r.status === TaskStatus.COMPLETED && r.quantity != null) m.set(r.unit || '', (m.get(r.unit || '') || 0) + Number(r.quantity))
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [rows])

  return (
    <div className="space-y-3 pb-4">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
          <Select value={monthKey} onChange={(e) => setMonthKey(e.target.value)} className="h-10 sm:w-44" aria-label="Month">
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </Select>
          <Select value={companyId} onChange={(e) => setCompanyId(e.target.value)} className="h-10 sm:w-52" aria-label="Company">
            <option value="">All companies</option>
            {(companies || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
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
                      <td className="break-words px-3 py-2.5 text-slate-700">{r.operatorName || '—'}</td>
                      <td className="break-words px-3 py-2.5 text-slate-700">{r.pieceRateName || <span className="text-amber-600">In progress</span>}</td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">{done && r.quantity != null ? formatQty(r.quantity, r.unit || '') : '—'}</td>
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
                  Total <b className="text-slate-900">{formatQty(n, unit)}</b>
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

import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { ModuleTile, TileGrid } from '../../components/ModuleTile.jsx'
import { MachTrekIcon, ReportIcon, PieceRateIcon, UserAccessIcon } from '../../components/AppIcons.jsx'
import { IconConsolidate } from '../../components/icons.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { getMonthTasks } from '../../../machtrek/db/repo.js'
import { TaskStatus } from '../../../machtrek/db/models.js'
import { formatQty, monthKeyOf, monthLabel } from '../../../machtrek/lib/format.js'

// MachTrek main page: a status dashboard of the month on top (this company, or all companies
// with the consolidate icon), the modules as icons under it.
export default function MachTrekHome() {
  const { current } = useCompany()
  const [all, setAll] = useState(false)
  const monthKey = monthKeyOf(new Date())
  const today = new Date().toLocaleDateString('en-CA')
  const tasks = useLiveQuery(() => getMonthTasks({ monthKey }), [monthKey], [])
  const s = useMemo(() => {
    const rows = (tasks || []).filter((t) => all || t.companyId === current?.id)
    const done = rows.filter((t) => t.status === TaskStatus.COMPLETED)
    const units = new Map()
    for (const t of done) if (t.quantity != null) units.set(t.unit || '', (units.get(t.unit || '') || 0) + Number(t.quantity))
    return {
      done: done.length,
      today: done.filter((t) => t.dayKey === today).length,
      open: rows.length - done.length,
      operators: new Set(rows.map((t) => t.operatorId)).size,
      machines: new Set(rows.map((t) => t.machineId).filter(Boolean)).size,
      units: [...units.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    }
  }, [tasks, all, current?.id, today])

  return (
    <div className="pb-6">
      <section className="panel-3d mb-6 w-full rounded-3xl border border-slate-200 bg-white p-4 sm:p-6">
        <h2 className="text-center font-display text-lg font-extrabold uppercase tracking-[0.18em] text-slate-800 sm:text-xl">MachTrek dashboard</h2>
        <div className="mt-2 flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-slate-500">
            {monthLabel(monthKey)} · {all ? 'All companies' : current?.short_name || current?.name}
          </p>
          <button type="button" onClick={() => setAll((v) => !v)} aria-pressed={all} title={all ? 'All companies shown. Click for this company only' : 'Show all companies'} aria-label="All companies" className={`flex h-9 w-9 items-center justify-center rounded-lg border shadow-sm transition ${all ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'}`}>
            <IconConsolidate width={18} height={18} />
          </button>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Sum label="Work done this month" value={s.done} sub={`${s.today} today`} tone="green" />
          <Sum label="Work in progress" value={s.open} sub="started, not completed yet" tone={s.open ? 'amber' : 'green'} />
          <Sum label="Operators working" value={s.operators} sub="with a record this month" tone="slate" />
          <Sum label="Machines used" value={s.machines} sub="with a record this month" tone="slate" />
        </div>
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Quantity done this month</p>
          {s.units.length === 0 ? (
            <p className="mt-1 text-sm text-slate-400">No completed work yet.</p>
          ) : (
            <p className="mt-1 flex flex-wrap gap-x-6 gap-y-1 text-lg font-extrabold tabular-nums text-slate-900">
              {s.units.map(([unit, n]) => (
                <span key={unit}>{formatQty(Math.round(n * 100) / 100, unit)}</span>
              ))}
            </p>
          )}
        </div>
      </section>

      <section className="panel-3d w-full rounded-3xl border border-slate-200 bg-white px-4 pb-4 pt-3 sm:px-6 sm:pb-5">
        <h2 className="mb-3 text-xs font-bold uppercase tracking-[0.18em] text-slate-500">Modules</h2>
        <TileGrid orderKey="machtrek-home">
          <ModuleTile key="work" to="/machtrek/listing" label={'Machinery Work\nDone Record'} Icon={MachTrekIcon} />
          <ModuleTile key="payroll" to="/machtrek/payroll" label="Payroll" Icon={PieceRateIcon} />
          <ModuleTile key="report" to="/machtrek/dashboard" label="Report" Icon={ReportIcon} />
          <ModuleTile key="users" to="/machtrek/users" label="User Setting" Icon={UserAccessIcon} />
        </TileGrid>
      </section>
      <p className="mt-3 text-right text-xs text-slate-400">
        Companies, locations and machines come from CMMS 2 (linked with MJM Intranet).{' '}
        <Link to="/machtrek/settings" className="font-semibold text-slate-500 underline hover:text-brand">
          Work areas & operator pay
        </Link>
      </p>
    </div>
  )
}

function Sum({ label, value, sub, tone }) {
  const c = { green: 'text-emerald-600', amber: 'text-amber-600', slate: 'text-slate-900' }[tone]
  const glow = { green: 'from-emerald-100/80', amber: 'from-amber-100/80', slate: 'from-slate-100' }[tone]
  return (
    <div className={`flex min-h-[5.5rem] flex-col justify-between rounded-2xl border border-white/80 bg-gradient-to-br ${glow} via-white/70 to-white/40 px-5 py-3 shadow-[0_10px_30px_-10px_rgba(15,23,42,0.35),inset_0_1px_0_rgba(255,255,255,0.9)] ring-1 ring-slate-900/5`}>
      <span className="text-xs font-bold uppercase tracking-[0.12em] text-slate-600">{label}</span>
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-slate-400">{sub}</span>
        <span className={`text-4xl font-extrabold leading-none tabular-nums ${c}`}>{value}</span>
      </span>
    </div>
  )
}

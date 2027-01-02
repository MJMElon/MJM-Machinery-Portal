import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { Spinner } from '../ui.jsx'
import { CaseFiles } from '../CaseFiles.jsx'
import { IconConsolidate, IconPencil, IconRefresh, IconSend, IconX } from '../icons.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { caseNo, caseStage, caseSummary, jobMessage } from '../../lib/cases.js'
import { CASES_CHANGED, benchmarkOf, downtimeHours, daysText, hoursText, jobHours, jobStart, listBenchmarks, WORK_TAGS, supplierHandles, setCaseStopped, setCaseTag, addCaseNote, addCaseUpdate, caseStatusName, getMasterSetting, assignCase, closeCase, useCmmsAccess, listCaseActions, listFleet, listSuppliers, markCaseSent, listJobs, listOpenServices, listLocationsOf } from '../../lib/cmms.js'

// CMMS 2 main page → status dashboard, above the module boxes.
//   Machinery status   running / all active machines (not inactive, not insurance only, no HQ
//                      vehicles); a machine is down while it has an open repair request with
//                      "machine stopped" and no "fixed on" day. "All companies" shows one small
//                      block per company ("MJSB : 6/7").
//   Within benchmark   jobs finished this month that took no longer than their benchmark
//                      (Master setting → Benchmark).
//   Machine in repair  one block per open repair request: machine, downtime so far and its
//                      benchmark; click a block for its progress (reported, down, sent out,
//                      notes, completed).
//   Service            one block per service request still open, under its own company / location
//                      (shown only where there is one). Not a repair: it does not change the
//                      running count or the boxes on top.
const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })
const dmy = (d) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' })
const yearStart = () => ymd(new Date()).slice(0, 5) + '01-01' // the KPI row counts this year

export function StatusDashboard() {
  const { current, companies } = useCompany()
  const [all, setAll] = useState(() => localStorage.getItem('cmms.dash.all') === '1')
  const [fleet, setFleet] = useState(null)
  const [jobs, setJobs] = useState([])
  const [services, setServices] = useState([]) // service requests still open
  const [bench, setBench] = useState([])
  const [locs, setLocs] = useState([])
  const [error, setError] = useState('')
  const [openJob, setOpenJob] = useState(null)
  const [listOf, setListOf] = useState(null) // the column whose machine list is open
  const [tick, setTick] = useState(0) // refresh
  const loadedFor = useRef('')
  const [boardOf, setBoardOf] = useState(null) // the column whose own dashboard is open

  const scope = useMemo(() => {
    const list = (companies || []).filter((c) => c.cmms_enabled)
    return all ? list : list.filter((c) => c.id === current?.id)
  }, [all, companies, current?.id])
  const ids = scope.map((c) => c.id).join(',')

  useEffect(() => {
    if (!ids) return
    let live = true
    // another company: the spinner; a refresh keeps what is shown until the new figures are in
    if (loadedFor.current !== ids) setFleet(null)
    loadedFor.current = ids
    setError('')
    Promise.all([listFleet(ids.split(',')), listJobs(yearStart()), listBenchmarks().catch(() => []), listLocationsOf(ids.split(',')), listOpenServices()])
      .then(([f, j, b, l, s]) => {
        if (!live) return
        setFleet(f)
        setJobs(j)
        setBench(b)
        setLocs(l)
        setServices(s)
      })
      .catch((e) => live && (setError(e.message || 'Could not load the machinery status.'), setFleet([])))
    return () => {
      live = false
    }
  }, [ids, tick])
  // Keeps itself up to date: at once when a case is changed on this page (closed, sent, urgent …),
  // when the tab is looked at again, and every minute for what other people change.
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && setTick((n) => n + 1)
    window.addEventListener(CASES_CHANGED, again)
    document.addEventListener('visibilitychange', again)
    const t = setInterval(again, 60000)
    return () => {
      window.removeEventListener(CASES_CHANGED, again)
      document.removeEventListener('visibilitychange', again)
      clearInterval(t)
    }
  }, [])

  const toggle = (v) => {
    setAll(v)
    localStorage.setItem('cmms.dash.all', v ? '1' : '0')
  }

  if (!current) return null
  const byId = new Map((fleet || []).map((m) => [m.id, m]))
  const mine = jobs.filter((j) => byId.has(j.machine_id))
  const open = mine.filter((j) => j.status === 'pending' && j.case_type === 'repair_request')
  // repairs finished this year: how long a case took on average
  const done = mine.filter((j) => j.status === 'solved' && j.case_type === 'repair_request')
  const isDown = (j) => j.machine_stopped && !j.fixed_on
  const down = new Set(open.filter(isDown).map((j) => j.machine_id))

  // One column per location (a company with no locations: one column for the company).
  // Machines with no location, in a company that has locations: a "No location" column.
  const columns = []
  for (const co of scope) {
    const ms = (fleet || []).filter((m) => m.company_id === co.id)
    const coLocs = locs.filter((l) => l.company_id === co.id && l.is_active !== false)
    const coName = co.short_name || co.name
    const add = (key, name, list) => {
      const set = new Set(list.map((m) => m.id))
      const jobsHere = open.filter((j) => set.has(j.machine_id)).sort((a, b) => isDown(b) - isDown(a) || jobStart(a) - jobStart(b))
      columns.push({ key, name, company: all ? coName : '', total: list.length, running: list.filter((m) => !down.has(m.id)).length, jobs: jobsHere, services: services.filter((j) => set.has(j.machine_id)), machines: list })
    }
    if (!coLocs.length) {
      if (ms.length || all) add(co.id, all ? '' : 'All machines', ms)
      continue
    }
    for (const l of coLocs) {
      const here = ms.filter((m) => m.location_id === l.id)
      if (here.length) add(l.id, l.short_name || l.name, here)
    }
    const none = ms.filter((m) => !coLocs.some((l) => l.id === m.location_id))
    if (none.length) add(`${co.id}-none`, 'No location', none)
  }
  // All companies: the ones with a machine down first, then those with a repair, then a service, then the rest
  // (each group keeps its own order), so what needs attention is seen first.
  if (all) {
    const rank = (c) => (c.running < c.total ? 0 : c.jobs.length ? 1 : c.services.length ? 2 : 3)
    columns.forEach((c, i) => (c.i = i))
    columns.sort((a, b) => rank(a) - rank(b) || a.i - b.i)
  }

  return (
    <section className="panel-3d mb-6 w-full rounded-3xl border border-slate-200 bg-white p-4 print:hidden sm:p-6">
      {/* the title; one row under it, on the right: all companies (consolidate) and refresh */}
      <div className="mb-4">
        <h2 className="text-center font-display text-lg font-extrabold uppercase tracking-[0.18em] text-slate-800 sm:text-xl">Machine Repair Monitor</h2>
        <div className="mt-2 flex justify-end gap-2">
          <button type="button" onClick={() => toggle(!all)} aria-pressed={all} title={all ? 'All companies shown. Click for this company only' : 'Show all companies'} aria-label="All companies" className={`flex h-9 w-9 items-center justify-center rounded-lg border shadow-sm transition ${all ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'}`}>
            <IconConsolidate width={18} height={18} />
          </button>
          <button type="button" onClick={() => setTick((n) => n + 1)} disabled={fleet == null} title="Refresh" aria-label="Refresh" className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 shadow-sm transition hover:bg-slate-100 disabled:opacity-50">
            <IconRefresh width={18} height={18} className={fleet == null ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>
      {/* the sum of everything on the board: this company, or all companies */}
      {fleet != null && columns.length > 0 && (
        <div className="mb-5">
          <KpiRow
            urgent={mine.filter((j) => j.status === 'pending' && j.urgent).length}
            downMonth={downtimeHours(mine, new Date(new Date().getFullYear(), new Date().getMonth(), 1))}
            downYear={downtimeHours(mine, new Date(new Date().getFullYear(), 0, 1))}
            avgDays={done.length ? done.reduce((n, j) => n + jobHours(j), 0) / done.length / 24 : null}
          />
        </div>
      )}
      {error && <p className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {fleet == null ? (
        <div className="flex justify-center py-10 text-brand">
          <Spinner className="h-6 w-6" />
        </div>
      ) : columns.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">No active machine yet.</p>
      ) : (
        <div className="-mx-1 overflow-x-auto px-1 pb-2">
          <div className="flex min-w-full items-stretch divide-x-2 divide-slate-300/70">
            {columns.map((col) => (
              <div key={col.key} className="w-0 min-w-[270px] flex-1 px-4">
                {/* every title box the same size; click it for this company / location's own dashboard */}
                <button type="button" onClick={() => setBoardOf(col)} className="mb-3 flex h-16 w-full flex-col items-center justify-center rounded-xl bg-slate-200 px-3 text-center transition hover:bg-slate-300" title="Open this dashboard">
                  {col.company && col.name && <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">{col.company}</span>}
                  <span className="max-w-full truncate text-lg font-extrabold tracking-tight text-slate-800">{col.name || col.company || 'All machines'}</span>
                </button>
                <StatBlock n={col} onOpen={() => setListOf(col)} />
                <p className="mb-2 mt-4 text-center text-[11px] font-bold uppercase tracking-wide text-slate-400">
                  Machine in repair <span className="text-slate-400">({col.jobs.length})</span>
                </p>
                {col.jobs.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 px-3 py-3 text-center text-xs text-slate-500">All running</p>
                ) : (
                  <div className="space-y-2">
                    {col.jobs.map((j) => (
                      <RepairRow key={j.id} job={j} machine={byId.get(j.machine_id)} down={isDown(j)} onOpen={() => setOpenJob(j)} />
                    ))}
                  </div>
                )}
                {col.services.length > 0 && (
                  <>
                    <p className="mb-2 mt-4 text-center text-[11px] font-bold uppercase tracking-wide text-slate-400">Service ({col.services.length})</p>
                    <div className="space-y-2">
                      {col.services.map((j) => (
                        <ServiceRow key={j.id} job={j} machine={byId.get(j.machine_id)} onOpen={() => setOpenJob(j)} />
                      ))}
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {boardOf &&
        createPortal(
          <ColumnBoard col={boardOf} onClose={() => setBoardOf(null)} onMachines={() => setListOf(boardOf)} services={boardOf.services.map((j) => <ServiceRow key={j.id} job={j} machine={byId.get(j.machine_id)} onOpen={() => setOpenJob(j)} />)}>
            {boardOf.jobs.map((j) => (
              <RepairBlock key={j.id} job={j} machine={byId.get(j.machine_id)} bench={benchmarkOf(j, bench)} down={isDown(j)} onOpen={() => setOpenJob(j)} />
            ))}
          </ColumnBoard>,
          document.body
        )}
      {listOf && createPortal(<MachineList col={listOf} down={down} onClose={() => setListOf(null)} />, document.body)}
      {openJob && createPortal(<Progress job={openJob} machine={byId.get(openJob.machine_id)} company={scope.find((c) => c.id === byId.get(openJob.machine_id)?.company_id)} onClose={() => setOpenJob(null)} />, document.body)}
    </section>
  )
}

// The KPI row, the same on the CMMS 2 main page and in R&M Work Manage: urgent cases now, the
// machine downtime of this month with this year's sum under it, and the average handling
// time of the cases finished this year (it starts again every new year).
const downText = (h) => (h < 24 ? hoursText(h) : daysText(h))
export function KpiRow({ urgent, downMonth, downYear, avgDays }) {
  const box = 'flex min-h-[5.5rem] flex-col justify-between rounded-2xl border border-white/80 bg-gradient-to-br via-white/70 to-white/40 px-5 py-3 shadow-[0_10px_30px_-10px_rgba(15,23,42,0.35),inset_0_1px_0_rgba(255,255,255,0.9)] ring-1 ring-slate-900/5'
  const title = 'text-xs font-bold uppercase tracking-[0.12em] text-slate-600'
  const small = 'ml-1.5 text-xs font-semibold text-slate-500'
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className={`${box} from-red-100/80`}>
        <span className={title}>Urgent case</span>
        <span className="self-end text-4xl font-extrabold leading-none tabular-nums text-red-600">{urgent}</span>
      </div>
      <div className={`${box} from-amber-100/80`}>
        <span className={title}>Down time machine</span>
        <span className="self-end text-right">
          <span className="block text-4xl font-extrabold leading-none tabular-nums text-red-600">
            {downText(downMonth)}
            <span className={small}>/ this month</span>
          </span>
          <span className="mt-1 block text-base font-bold leading-none tabular-nums text-slate-700">
            {downText(downYear)}
            <span className={small}>/ this year</span>
          </span>
        </span>
      </div>
      <div className={`${box} from-emerald-100/80`}>
        <span className={title}>Avg. case handling time</span>
        <span className="self-end text-4xl font-extrabold leading-none tabular-nums text-amber-600">
          {avgDays == null ? '—' : avgDays.toLocaleString('en-MY', { maximumFractionDigits: 1 })}
          <span className={small}>days / case</span>
        </span>
      </div>
    </div>
  )
}

// A machine in repair on the board, short: case no. over the machine's name, the reg no. under it,
// the downtime in hours on the right with days + hours under it. Click for the details.
function RepairRow({ job, machine, down, onOpen }) {
  const h = jobHours(job)
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center justify-between gap-3 rounded-xl border border-white bg-white px-3 py-2.5 text-left shadow-sm transition hover:border-brand/30 hover:shadow-md">
      <span className="min-w-0">
        {job.case_no != null && <span className="block text-[11px] font-semibold tabular-nums text-slate-400">{caseNo(job)}</span>}
        <span className="block truncate text-sm font-bold text-slate-900">{machine?.name || machine?.reg_no || job.machine_name || 'Machine'}</span>
        {/* the reg no. under the machine's name, when there is one and it is not the name itself */}
        <span className="block truncate text-xs text-slate-500">{(machine?.name && machine?.reg_no !== machine.name && machine?.reg_no) || '—'}</span>
        {/* why the running count may still be full: this machine is in repair but not stopped */}
        <span className={`mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-bold ${down ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}>{down ? 'Down' : 'Still running'}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className={`block text-lg font-extrabold tabular-nums ${down ? 'text-red-600' : 'text-slate-900'}`}>{hoursText(h)}</span>
        {daysText(h) && <span className="block text-xs font-medium text-slate-400">{daysText(h)}</span>}
      </span>
    </button>
  )
}

// A service still open on the board: as a repair's row, with what service it is, where it stands
// (waiting approval, approved, sent …) and how long ago it was asked. Click for the details.
const STAGE_TONE = { red: 'bg-red-100 text-red-700', amber: 'bg-amber-100 text-amber-700', green: 'bg-emerald-100 text-emerald-700' }
function ServiceRow({ job, machine, onOpen }) {
  const h = jobHours(job)
  const stage = caseStage(job, machine)
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center justify-between gap-3 rounded-xl border border-white bg-white px-3 py-2.5 text-left shadow-sm transition hover:border-brand/30 hover:shadow-md">
      <span className="min-w-0">
        {job.case_no != null && <span className="block text-[11px] font-semibold tabular-nums text-slate-400">{caseNo(job)}</span>}
        <span className="block truncate text-sm font-bold text-slate-900">{machine?.name || machine?.reg_no || job.machine_name || 'Machine'}</span>
        <span className="block truncate text-xs text-slate-500">{(machine?.name && machine?.reg_no !== machine.name && machine?.reg_no) || '—'}</span>
        <span className="block text-xs text-slate-500">{caseSummary(job, machine)}</span>
        <span className={`mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-bold ${STAGE_TONE[stage.color] || 'bg-slate-100 text-slate-700'}`}>{stage.label}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-lg font-extrabold tabular-nums text-slate-900">{hoursText(h)}</span>
        {daysText(h) && <span className="block text-xs font-medium text-slate-400">{daysText(h)}</span>}
      </span>
    </button>
  )
}

// The float window of one company / location: its own dashboard (more to come here).
function ColumnBoard({ col, onClose, onMachines, services, children }) {
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-slate-900/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-slate-50 shadow-2xl">
        <div className="flex items-center justify-between gap-3 bg-slate-800 px-5 py-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">Machine Repair Monitor</p>
            <p className="truncate text-lg font-extrabold text-white">{[col.company, col.name].filter(Boolean).join(' · ') || 'All machines'}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white" aria-label="Close">
            <IconX width={18} height={18} />
          </button>
        </div>
        <div className="overflow-y-auto p-5">
          <div className="mx-auto max-w-xs">
            <StatBlock n={col} onOpen={onMachines} />
          </div>
          <p className="mb-2 mt-5 text-center text-[11px] font-bold uppercase tracking-wide text-slate-400">Machine in repair ({col.jobs.length})</p>
          {col.jobs.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 px-3 py-4 text-center text-sm text-slate-500">All running</p> : <div className="grid gap-3 sm:grid-cols-2">{children}</div>}
          {services.length > 0 && (
            <>
              <p className="mb-2 mt-5 text-center text-[11px] font-bold uppercase tracking-wide text-slate-400">Service ({services.length})</p>
              <div className="grid gap-3 sm:grid-cols-2">{services}</div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

// running / total of a location; click for the list of its machines
function StatBlock({ n, onOpen }) {
  const ok = n.total > 0 && n.running === n.total
  return (
    <button type="button" onClick={onOpen} className="block w-full rounded-xl border border-white bg-white px-4 py-3 text-center shadow-sm transition hover:border-brand/30 hover:shadow-md" title="See the machines counted here">
      <p className="flex items-baseline justify-center gap-2">
        <span className={`text-3xl font-extrabold tabular-nums ${ok ? 'text-emerald-600' : n.total ? 'text-amber-600' : 'text-slate-400'}`}>
          {n.running}/{n.total}
        </span>
        <span className="text-xs font-medium text-slate-500">running</span>
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full rounded-full ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`} style={{ width: `${n.total ? (n.running / n.total) * 100 : 0}%` }} />
      </div>
    </button>
  )
}

// The float panel of a location's machines: by category (machine type), numbered, with the total.
function MachineList({ col, down, onClose }) {
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])
  const groups = new Map()
  for (const m of col.machines) {
    const k = (m.machine_type || '').trim() || 'Other'
    groups.set(k, [...(groups.get(k) || []), m])
  }
  const cats = [...groups.entries()].sort((a, b) => (a[0] === 'Other') - (b[0] === 'Other') || a[0].localeCompare(b[0]))
  const label = (m) => [m.reg_no, m.name && m.name !== m.reg_no ? m.name : null].filter(Boolean).join(' · ') || 'Machine'
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/20 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Machines counted</p>
            <p className="truncate text-lg font-bold text-slate-900">{[col.company, col.name].filter(Boolean).join(' · ') || 'All machines'}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
            <IconX width={18} height={18} />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-3">
          {cats.map(([cat, ms]) => (
            <div key={cat} className="mb-3 last:mb-0">
              <p className="mb-1 flex items-baseline justify-between text-sm font-bold text-slate-800">
                <span>{cat}</span>
                <span className="text-xs font-semibold tabular-nums text-slate-400">{ms.length}</span>
              </p>
              <ol className="space-y-0.5">
                {[...ms].sort((a, b) => label(a).localeCompare(label(b), undefined, { numeric: true })).map((m, i) => (
                  <li key={m.id} className="flex items-baseline gap-2 text-sm text-slate-700">
                    <span className="w-6 shrink-0 text-right tabular-nums text-slate-400">{i + 1}.</span>
                    <span className="min-w-0 flex-1 truncate">{label(m)}</span>
                    {down.has(m.id) && <span className="shrink-0 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">Down</span>}
                  </li>
                ))}
              </ol>
            </div>
          ))}
          {col.machines.length === 0 && <p className="py-4 text-center text-sm text-slate-500">No active machine here.</p>}
        </div>
        <div className="flex items-baseline justify-between border-t border-slate-200 bg-slate-50 px-5 py-3 text-sm">
          <span className="font-bold text-slate-800">Total</span>
          <span className="tabular-nums text-slate-600">
            <b className="text-slate-900">{col.total}</b> machines · {col.running} running{col.total - col.running ? ` · ${col.total - col.running} down` : ''}
          </span>
        </div>
      </div>
    </div>
  )
}

// One machine in repair, as a card: name, problem, downtime so far, benchmark bar.
function RepairBlock({ job, machine, bench, down, onOpen }) {
  const h = jobHours(job)
  const target = bench ? Number(bench.target_hours) : null
  const pct = target ? Math.min(100, (h / target) * 100) : 0
  const over = target != null && h > target
  const bar = over ? 'bg-red-500' : pct >= 75 ? 'bg-amber-500' : 'bg-emerald-500'
  return (
    <button type="button" onClick={onOpen} className="group flex w-full flex-col rounded-xl border border-white bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-md">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-slate-900">{machine?.reg_no || machine?.name || job.machine_name || 'Machine'}</p>
          <p className="truncate text-xs text-slate-500">
            {[machine?.reg_no && machine?.name !== machine?.reg_no ? machine?.name : null, job.case_no != null ? caseNo(job) : null].filter(Boolean).join(' · ')}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${down ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>{down ? 'Down' : 'Repair pending'}</span>
      </div>
      <p className="mt-2 line-clamp-2 min-h-[2.5em] text-xs text-slate-600">{[job.category, job.problem].filter(Boolean).join(' · ') || '—'}</p>
      <div className="mt-3 flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-slate-500">{down ? 'Downtime' : 'Open for'}</span>
        <span className="flex items-baseline gap-1.5">
          {daysText(h) && <span className="text-xs font-medium text-slate-400">{daysText(h)}</span>}
          <span className={`text-lg font-extrabold tabular-nums ${over ? 'text-red-600' : 'text-slate-900'}`}>{hoursText(h)}</span>
        </span>
      </div>
      {bench ? (
        <>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className={`h-full rounded-full ${bar}`} style={{ width: `${pct}%` }} />
          </div>
          <p className={`mt-1 text-[11px] font-medium ${over ? 'text-red-600' : 'text-slate-400'}`}>
            {bench.name} · {hoursText(target)}
            {over ? ` · over by ${hoursText(h - target)}` : ''}
          </p>
        </>
      ) : (
        <p className="mt-1 text-[11px] text-slate-400">No benchmark</p>
      )}
    </button>
  )
}

// The paper plane beside a contact: send the job that way.
function Plane({ onClick, disabled, label }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={label} aria-label={label} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-brand hover:bg-brand/10 disabled:opacity-40">
      <IconSend width={17} height={17} />
    </button>
  )
}

// The float window of a case. Left: the status timeline (newest on top). Right: the workshop
// (send by WhatsApp / email) and a box to write a status update, which lands on the timeline.
const ACTION = { sent: 'Sent to workshop', note: 'Note', update: 'Update (estate notified)', closed: 'Completed', reopened: 'Reopened' }
const TAG_ON = { service: 'border-sky-600 bg-sky-600 text-white', minor: 'border-amber-500 bg-amber-500 text-white', major: 'border-red-600 bg-red-600 text-white' }
const waNumber = (phone) => String(phone || '').replace(/\D/g, '').replace(/^0/, '60')
export function Progress({ job, machine, company, onClose, onChanged, onEdit, link = true }) {
  const { select } = useCompany()
  const companyId = machine?.company_id || company?.id
  const navigate = useNavigate()
  const [log, setLog] = useState(null)
  const [statusNames, setStatusNames] = useState(null) // Master Setting → case status presets
  useEffect(() => {
    getMasterSetting('case_statuses').then(setStatusNames)
  }, [])
  const [suppliers, setSuppliers] = useState([])
  const [supplierId, setSupplierId] = useState(job.supplier_id || '')
  const [choice, setChoice] = useState('')
  const [changing, setChanging] = useState(false) // the workshop is being changed (edit → choose → save)
  const [text, setText] = useState('')
  const [notify, setNotify] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stopped, setStopped] = useState(Boolean(job.machine_stopped))
  const [tag, setTag] = useState(job.work_tag || '')
  const access = useCmmsAccess(companyId) // Close case / Reopen: Maintenance Work Manage solve access
  const [closeNote, setCloseNote] = useState('')
  const loadLog = () =>
    listCaseActions(job.id)
      .then(setLog)
      .catch(() => setLog([]))
  useEffect(() => {
    loadLog()
    if (companyId)
      listSuppliers(companyId)
        .then(setSuppliers)
        .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id])
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])

  async function run(fn) {
    setBusy(true)
    setError('')
    try {
      await fn()
      await loadLog()
      onChanged?.()
      return true
    } catch (e) {
      setError(e.message || 'Could not save.')
      return false
    } finally {
      setBusy(false)
    }
  }
  const supplier = suppliers.find((s) => s.id === supplierId)
  const handles = (s) => (job.machine_id && (s.machine_ids || []).includes(job.machine_id)) || supplierHandles(s, machine)
  const message = jobMessage(job, machine)
  const subject = `${company ? (company.short_name || company.name) + ' · ' : ''}Case ${caseNo(job)}${job.machine_name ? ` · ${job.machine_name}` : ''}`
  const phone = waNumber(supplier?.phone)
  const links = {
    whatsapp: phone.length >= 8 ? `https://wa.me/${phone}?text=${encodeURIComponent(`[${subject}]\n${message}`)}` : null,
    email: supplier?.email ? `mailto:${encodeURIComponent(supplier.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message.replace(/\n/g, '\r\n'))}` : null
  }
  // open WhatsApp / the mail program with the job; once sent there, it is put on the timeline
  function sendBy(via) {
    window.open(links[via], via === 'whatsapp' ? '_blank' : '_self', 'noopener')
    setTimeout(() => {
      if (window.confirm(`Did you send the ${via === 'email' ? 'email' : 'WhatsApp message'} to ${supplier.name}? OK puts it on the timeline.`)) run(() => markCaseSent(job.id, via, message))
    }, 800)
  }

  const steps = [{ at: job.opened_at, label: 'Reported', text: [job.category, job.problem].filter(Boolean).join(' · ') + (job.sender_name ? ` (by ${job.sender_name})` : ''), tone: 'slate' }]
  if (stopped && job.stopped_from) steps.push({ at: `${job.stopped_from}T00:00:00+08:00`, label: 'Down', text: 'Machine stopped', tone: 'red' })
  for (const a of log || [])
    steps.push({ at: a.created_at, label: a.kind === 'sent' ? `Sent to ${a.supplier_name || 'workshop'}` : ACTION[a.kind] || a.kind, text: a.body || '', tone: a.kind === 'closed' ? 'green' : 'blue' })
  if (job.fixed_on) steps.push({ at: `${job.fixed_on}T00:00:00+08:00`, label: 'Running again', text: '', tone: 'green' })
  if (job.status === 'solved' && !(log || []).some((a) => a.kind === 'closed')) steps.push({ at: job.solved_at, label: 'Completed', text: '', tone: 'green' })
  steps.sort((a, b) => new Date(b.at) - new Date(a.at)) // newest on top
  const dot = { slate: 'bg-slate-400', red: 'bg-red-500', blue: 'bg-sky-500', green: 'bg-emerald-500' }
  const h = jobHours(job)
  const pending = job.status === 'pending'
  // three statuses only: Pending handling (just requested) → Handling (a workshop is on it) → Complete
  const handling = Boolean(supplierId || job.sent_at || (log || []).some((a) => a.kind === 'sent'))
  const stage = !pending ? { label: caseStatusName(statusNames, 'complete'), cls: 'bg-emerald-100 text-emerald-700' } : handling ? { label: caseStatusName(statusNames, 'handling'), cls: 'bg-sky-100 text-sky-700' } : { label: caseStatusName(statusNames, 'new'), cls: 'bg-amber-100 text-amber-700' }
  const field = 'h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30'
  const btn = 'inline-flex h-9 items-center justify-center rounded-lg px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40'

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-2 md:overflow-hidden">
          {/* left: the status timeline */}
          <div className="flex min-h-0 flex-col border-b border-slate-200 md:border-b-0 md:border-r">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-400">
                  Case {job.case_no != null ? caseNo(job) : ''}
                  {pending && job.urgent && <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] text-white">Urgent</span>}
                  <span className={`rounded-full px-2 py-0.5 text-[11px] normal-case tracking-normal ${stage.cls}`}>{stage.label}</span>
                </p>
                <p className="truncate text-xl font-extrabold text-slate-900">{machine?.name || machine?.reg_no || job.machine_name}</p>
                {/* Work Manage: edit the case (machine, problem, dates, files) from here */}
                {onEdit && access.can_edit && (
                  <button type="button" onClick={onEdit} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline">
                    <IconPencil width={13} height={13} /> Edit case
                  </button>
                )}
                {machine?.reg_no && machine?.name && machine.name !== machine.reg_no && <p className="truncate text-sm text-slate-500">{machine.reg_no}</p>}
              </div>
              <div className="shrink-0 text-right">
                <p className={`text-2xl font-extrabold tabular-nums ${stopped && !job.fixed_on ? 'text-red-600' : 'text-slate-900'}`}>{(h / 24).toFixed(1)} d</p>
                <p className="text-xs font-medium text-slate-400">
                  {hoursText(h)} {stopped ? 'downtime' : 'open'}
                </p>
              </div>
            </div>
            {/* Machine stopped? · Problem · Tag */}
            <div className="space-y-2.5 border-b border-slate-100 px-5 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-32 shrink-0 font-semibold text-slate-700">Machine stopped?</span>
                {[
                  [true, 'Yes'],
                  [false, 'No']
                ].map(([v, label]) => (
                  <button
                    key={label}
                    type="button"
                    disabled={busy}
                    aria-pressed={stopped === v}
                    onClick={async () => stopped !== v && (await run(() => setCaseStopped(job.id, v))) && setStopped(v)}
                    className={`h-8 min-w-12 rounded-lg border px-3 text-sm font-semibold ${stopped === v ? (v ? 'border-red-600 bg-red-600 text-white' : 'border-slate-800 bg-slate-800 text-white') : 'border-slate-300 bg-white text-slate-600 hover:border-slate-500'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <span className="w-32 shrink-0 font-semibold text-slate-700">{job.case_type === 'service_request' ? 'Service' : 'Problem'}</span>
                <span className="min-w-0 whitespace-pre-line break-words text-slate-800">{(job.case_type === 'service_request' ? caseSummary(job, machine) : [job.category, job.problem].filter(Boolean).join(' · ')) || '—'}</span>
              </div>
              {/* the photos / videos sent with the case */}
              {(job.attachments || []).length > 0 && (
                <div className="flex flex-wrap items-start gap-2">
                  <span className="w-32 shrink-0 pt-1 font-semibold text-slate-700">Files</span>
                  <CaseFiles attachments={job.attachments} size="h-16 w-16" />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-32 shrink-0 font-semibold text-slate-700">Tag</span>
                {Object.entries(WORK_TAGS).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    disabled={busy}
                    aria-pressed={tag === k}
                    title={tag === k ? 'Click to remove the tag' : undefined}
                    onClick={async () => {
                      const next = tag === k ? '' : k
                      if (await run(() => setCaseTag(job.id, next))) setTag(next)
                    }}
                    className={`h-8 rounded-full border px-3 text-sm font-semibold ${tag === k ? TAG_ON[k] : 'border-slate-300 bg-white text-slate-600 hover:border-slate-500'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {log == null ? (
              <div className="flex justify-center py-8 text-brand">
                <Spinner className="h-5 w-5" />
              </div>
            ) : (
              <ol className="min-h-0 flex-1 px-5 py-4 md:overflow-y-auto">
                {steps.map((s, i) => (
                  <li key={i} className="relative flex gap-3 pb-4 last:pb-0">
                    {i < steps.length - 1 && <span className="absolute left-[5px] top-4 h-full w-px bg-slate-200" aria-hidden="true" />}
                    <span className={`relative mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full ring-2 ring-white ${dot[s.tone]}`} />
                    <div className="min-w-0">
                      <p className="text-xs font-medium tabular-nums text-slate-400">{dmy(s.at)}</p>
                      <p className="text-sm font-semibold text-slate-800">{s.label}</p>
                      {s.text && <p className="whitespace-pre-line text-sm text-slate-600">{s.text}</p>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {/* right: the workshop, and the status update */}
          <div className="flex min-h-0 flex-col gap-4 bg-slate-50 p-5 md:overflow-y-auto">
            <div className="flex items-center justify-between">
              <p className="flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-slate-400">
                Workshop
                {pending && supplier && !changing && suppliers.length > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setChoice(supplierId)
                      setChanging(true)
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-800"
                    aria-label="Change the workshop"
                    title="Change the workshop"
                  >
                    <IconPencil width={15} height={15} />
                  </button>
                )}
              </p>
              <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700" aria-label="Close">
                <IconX width={18} height={18} />
              </button>
            </div>
            <div className="-mt-2 rounded-xl border border-slate-200 bg-white p-4">
              {supplier && !changing ? (
                <>
                  <p className="text-base font-bold text-slate-900">{supplier.name}</p>
                  <dl className="mt-1.5 space-y-1 text-sm">
                    <div className="flex items-center gap-2">
                      <dt className="w-28 shrink-0 text-slate-400">Contact person</dt>
                      <dd className="text-slate-800">{supplier.contact_person || '—'}</dd>
                    </div>
                    <div className="flex items-center gap-2">
                      <dt className="w-28 shrink-0 text-slate-400">Contact no.</dt>
                      <dd className="min-w-0 flex-1 truncate text-slate-800">{supplier.phone || '—'}</dd>
                      {pending && links.whatsapp && <Plane onClick={() => sendBy('whatsapp')} disabled={busy} label="Send by WhatsApp" />}
                    </div>
                    <div className="flex items-center gap-2">
                      <dt className="w-28 shrink-0 text-slate-400">Email</dt>
                      <dd className="min-w-0 flex-1 truncate text-slate-800">{supplier.email || '—'}</dd>
                      {pending && links.email && <Plane onClick={() => sendBy('email')} disabled={busy} label="Send by email" />}
                    </div>
                  </dl>
                </>
              ) : !pending ? (
                <p className="text-sm text-slate-500">No workshop assigned.</p>
              ) : suppliers.length === 0 ? (
                <p className="text-sm text-slate-500">No workshop yet. Add one in Supplier / Workshop Profile List first.</p>
              ) : (
                <div className="flex gap-2">
                  <select value={choice} onChange={(e) => setChoice(e.target.value)} className={field} aria-label="Workshop">
                    <option value="">Choose a workshop…</option>
                    {[...suppliers]
                      .sort((a, b) => Number(Boolean(handles(b))) - Number(Boolean(handles(a))) || a.name.localeCompare(b.name))
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {handles(s) ? '★ ' : ''}
                          {s.name}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy || !choice || (changing && choice === supplierId)}
                    onClick={async () => {
                      if (await run(() => assignCase(job.id, choice))) {
                        setSupplierId(choice)
                        setChanging(false)
                      }
                    }}
                    className={`${btn} bg-slate-900 text-white hover:bg-slate-700`}
                  >
                    {changing ? 'Save' : 'Assign'}
                  </button>
                  {changing && (
                    <button type="button" disabled={busy} onClick={() => setChanging(false)} className={`${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-100`}>
                      Cancel
                    </button>
                  )}
                </div>
              )}
            </div>

            <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Status update</p>
            <div className="-mt-2 rounded-xl border border-slate-200 bg-white p-4">
              {pending ? (
                <>
                  <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Workshop enters the estate on Monday morning" className={`${field} h-auto py-2`} />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700" title="The estate sees this update on the request in MANTAP">
                      <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand" />
                      Notify estate (MANTAP)
                    </label>
                    <button type="button" disabled={busy || !text.trim()} onClick={async () => (await run(() => (notify ? addCaseUpdate : addCaseNote)(job.id, text.trim()))) && setText('')} className={`${btn} bg-slate-900 text-white hover:bg-slate-700`}>
                      {busy ? 'Saving…' : 'Update status'}
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-sm text-slate-500">This case is completed.</p>
              )}
              {error && <p className="mt-2 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            </div>

            {/* Close the case here (as on the case window it replaced), or reopen a closed one */}
            <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Close case</p>
            <div className="-mt-2 rounded-xl border border-slate-200 bg-white p-4">
              {!access.can_solve ? (
                <p className="text-sm text-slate-500">{access.loaded === false ? 'Loading…' : 'You do not have solve access for this case.'}</p>
              ) : pending ? (
                <>
                  <textarea rows={2} value={closeNote} onChange={(e) => setCloseNote(e.target.value)} placeholder="Closing remark (what was done), optional" className={`${field} h-auto py-2`} />
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => window.confirm(`Close case ${caseNo(job)}?`) && (await run(() => closeCase(job.id, true, closeNote.trim()))) && onClose()}
                      className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`}
                    >
                      {busy ? 'Saving…' : 'Close case'}
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm text-slate-500">This case is closed.</p>
                  <button type="button" disabled={busy} onClick={async () => window.confirm(`Reopen case ${caseNo(job)}?`) && (await run(() => closeCase(job.id, false))) && onClose()} className={`${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-100`}>
                    Reopen case
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        {link && (
          <div className="border-t border-slate-200 px-5 py-3 text-right">
            <button
              type="button"
              onClick={() => {
                // a case of another company (All companies): change to that company first
                if (companyId) select(companyId)
                navigate('/cmms/work')
              }}
              className="text-sm font-semibold text-brand hover:underline"
            >
              Open R&M Work Manage →
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

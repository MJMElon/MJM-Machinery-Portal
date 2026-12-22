import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { Spinner } from '../ui.jsx'
import { IconX } from '../icons.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { CASE_TYPES, caseNo } from '../../lib/cases.js'
import { benchmarkOf, daysText, hoursText, jobHours, jobStart, listBenchmarks, listCaseActions, listFleet, listJobs, listLocationsOf } from '../../lib/cmms.js'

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
const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })
const dmy = (d) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' })
const monthStart = () => ymd(new Date()).slice(0, 8) + '01'

export function StatusDashboard() {
  const { current, companies } = useCompany()
  const [all, setAll] = useState(() => localStorage.getItem('cmms.dash.all') === '1')
  const [fleet, setFleet] = useState(null)
  const [jobs, setJobs] = useState([])
  const [bench, setBench] = useState([])
  const [locs, setLocs] = useState([])
  const [error, setError] = useState('')
  const [openJob, setOpenJob] = useState(null)
  const [listOf, setListOf] = useState(null) // the column whose machine list is open
  const [boardOf, setBoardOf] = useState(null) // the column whose own dashboard is open

  const scope = useMemo(() => {
    const list = (companies || []).filter((c) => c.cmms_enabled)
    return all ? list : list.filter((c) => c.id === current?.id)
  }, [all, companies, current?.id])
  const ids = scope.map((c) => c.id).join(',')

  useEffect(() => {
    if (!ids) return
    let live = true
    setFleet(null)
    setError('')
    Promise.all([listFleet(ids.split(',')), listJobs(monthStart()), listBenchmarks().catch(() => []), listLocationsOf(ids.split(','))])
      .then(([f, j, b, l]) => {
        if (!live) return
        setFleet(f)
        setJobs(j)
        setBench(b)
        setLocs(l)
      })
      .catch((e) => live && (setError(e.message || 'Could not load the machinery status.'), setFleet([])))
    return () => {
      live = false
    }
  }, [ids])

  const toggle = (v) => {
    setAll(v)
    localStorage.setItem('cmms.dash.all', v ? '1' : '0')
  }

  if (!current) return null
  const byId = new Map((fleet || []).map((m) => [m.id, m]))
  const mine = jobs.filter((j) => byId.has(j.machine_id))
  const open = mine.filter((j) => j.status === 'pending' && j.case_type === 'repair_request')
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
      columns.push({ key, name, company: all ? coName : '', total: list.length, running: list.filter((m) => !down.has(m.id)).length, jobs: jobsHere, machines: list })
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

  return (
    <section className="panel-3d mb-6 w-full rounded-3xl border border-slate-200 bg-white p-4 print:hidden sm:p-6">
      {/* the company switch at the top left, the title in the middle of the box under it */}
      <div className="mb-4">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-sm font-semibold shadow-sm">
          {[
            [false, 'This company'],
            [true, 'All companies']
          ].map(([v, label]) => (
            <button key={String(v)} type="button" onClick={() => toggle(v)} className={`rounded-lg px-3 py-1.5 ${all === v ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
              {label}
            </button>
          ))}
        </div>
        <h2 className="mt-3 text-center font-display text-lg font-extrabold uppercase tracking-[0.18em] text-slate-800 sm:text-xl">Status dashboard</h2>
      </div>
      {/* the sum of everything on the board: this company, or all companies */}
      {fleet != null && columns.length > 0 && (
        <div className="mb-4 grid gap-2 sm:grid-cols-3">
          <Sum label="Urgent case" value={mine.filter((j) => j.status === 'pending' && j.urgent).length} tone="red" />
          <Sum label="Repair in progress" value={open.length} tone="amber" />
          <Sum label="Machines running" value={`${columns.reduce((n, c) => n + c.running, 0)}/${columns.reduce((n, c) => n + c.total, 0)}`} tone="green" />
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
                <button type="button" onClick={() => setBoardOf(col)} className="mb-3 flex h-16 w-full flex-col items-center justify-center rounded-xl bg-slate-800 px-3 text-center transition hover:bg-slate-700" title="Open this dashboard">
                  {col.company && col.name && <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">{col.company}</span>}
                  <span className="max-w-full truncate text-lg font-extrabold tracking-tight text-white">{col.name || col.company || 'All machines'}</span>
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
              </div>
            ))}
          </div>
        </div>
      )}
      {boardOf &&
        createPortal(
          <ColumnBoard col={boardOf} onClose={() => setBoardOf(null)} onMachines={() => setListOf(boardOf)}>
            {boardOf.jobs.map((j) => (
              <RepairBlock key={j.id} job={j} machine={byId.get(j.machine_id)} bench={benchmarkOf(j, bench)} down={isDown(j)} onOpen={() => setOpenJob(j)} />
            ))}
          </ColumnBoard>,
          document.body
        )}
      {listOf && createPortal(<MachineList col={listOf} down={down} onClose={() => setListOf(null)} />, document.body)}
      {openJob && createPortal(<Progress job={openJob} machine={byId.get(openJob.machine_id)} bench={benchmarkOf(openJob, bench)} onClose={() => setOpenJob(null)} />, document.body)}
    </section>
  )
}

// One total of the board.
function Sum({ label, value, tone }) {
  const c = { red: 'text-red-600', amber: 'text-amber-600', green: 'text-emerald-600' }[tone]
  return (
    <div className="flex items-baseline justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5">
      <span className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</span>
      <span className={`text-2xl font-extrabold tabular-nums ${c}`}>{value}</span>
    </div>
  )
}

// A machine in repair on the board, short: case no. over the reg no., type and model under it,
// the downtime in hours on the right with days + hours under it. Click for the details.
function RepairRow({ job, machine, down, onOpen }) {
  const h = jobHours(job)
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center justify-between gap-3 rounded-xl border border-white bg-white px-3 py-2.5 text-left shadow-sm transition hover:border-brand/30 hover:shadow-md">
      <span className="min-w-0">
        {job.case_no != null && <span className="block text-[11px] font-semibold tabular-nums text-slate-400">{caseNo(job)}</span>}
        <span className="block truncate text-sm font-bold text-slate-900">{machine?.reg_no || machine?.name || job.machine_name || 'Machine'}</span>
        <span className="block truncate text-xs text-slate-500">{[machine?.machine_type, machine?.model].filter(Boolean).join(' · ') || '—'}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className={`block text-lg font-extrabold tabular-nums ${down ? 'text-red-600' : 'text-slate-900'}`}>{hoursText(h)}</span>
        {daysText(h) && <span className="block text-xs font-medium text-slate-400">{daysText(h)}</span>}
      </span>
    </button>
  )
}

// The float window of one company / location: its own dashboard (more to come here).
function ColumnBoard({ col, onClose, onMachines, children }) {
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
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">Status dashboard</p>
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

// The float panel: the repair's progress, oldest first.
const ACTION = { sent: 'Sent to workshop', note: 'Note', update: 'Update', closed: 'Completed', reopened: 'Reopened' }
function Progress({ job, machine, bench, onClose }) {
  const [log, setLog] = useState(null)
  useEffect(() => {
    listCaseActions(job.id)
      .then(setLog)
      .catch(() => setLog([]))
  }, [job.id])
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])

  const steps = [{ at: job.opened_at, label: 'Reported', text: [job.category, job.problem].filter(Boolean).join(' · ') + (job.sender_name ? ` (by ${job.sender_name})` : ''), tone: 'slate' }]
  if (job.machine_stopped && job.stopped_from) steps.push({ at: `${job.stopped_from}T00:00:00+08:00`, label: 'Down', text: 'Machine stopped', tone: 'red' })
  for (const a of log || [])
    steps.push({ at: a.created_at, label: a.kind === 'sent' ? `Sent to ${a.supplier_name || 'workshop'}` : ACTION[a.kind] || a.kind, text: a.body || '', tone: a.kind === 'closed' ? 'green' : 'blue' })
  if (job.fixed_on) steps.push({ at: `${job.fixed_on}T00:00:00+08:00`, label: 'Running again', text: '', tone: 'green' })
  if (job.status === 'solved' && !(log || []).some((a) => a.kind === 'closed')) steps.push({ at: job.solved_at, label: 'Completed', text: '', tone: 'green' })
  steps.sort((a, b) => new Date(a.at) - new Date(b.at))
  const dot = { slate: 'bg-slate-400', red: 'bg-red-500', blue: 'bg-sky-500', green: 'bg-emerald-500' }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/20 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{CASE_TYPES[job.case_type]?.label || 'Repair request'} {job.case_no != null ? caseNo(job) : ''}</p>
            <p className="truncate text-lg font-bold text-slate-900">{machine?.reg_no || machine?.name || job.machine_name}</p>
            <p className="text-xs text-slate-500">
              {job.machine_stopped && !job.fixed_on ? 'Downtime' : 'Time taken'} {hoursText(jobHours(job))}
              {bench ? ` · benchmark ${bench.name} ${hoursText(Number(bench.target_hours))}` : ''}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
            <IconX width={18} height={18} />
          </button>
        </div>
        {log == null ? (
          <div className="flex justify-center py-8 text-brand">
            <Spinner className="h-5 w-5" />
          </div>
        ) : (
          <ol className="px-5 py-4">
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
        <div className="border-t border-slate-100 px-5 py-3 text-right">
          <Link to={`/cmms/work/case/${job.id}`} className="text-sm font-semibold text-brand hover:underline">
            Open the case →
          </Link>
        </div>
      </div>
    </div>
  )
}

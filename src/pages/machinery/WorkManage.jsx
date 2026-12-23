import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Card, Field, Modal, Spinner, TextArea, TextInput } from '../../components/ui.jsx'
import { CaseTableHeader, CaseTableRow, TypeFilter } from '../../components/CaseTable.jsx'
import { UNASSIGNED, useCases } from '../../lib/useCases.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { CaseEditModal } from '../../components/CaseEditModal.jsx'
import { caseNo, caseSummary, caseType, isRequest, isUrgent, jobMessage } from '../../lib/cases.js'
import { approveCase, assignCase, closeCase, daysText, hoursText, jobEnd, jobStart, deleteCase, listMachines, listSuppliers, markCaseSent, sendToSupplier, setCaseCost, setCasePinned, solveCase, useCmmsAccess } from '../../lib/cmms.js'
import { Progress } from '../../components/machinery/StatusDashboard.jsx'
import { useCmmsScope } from './CmmsLayout.jsx'
import WorkConsolidated from './WorkConsolidated.jsx'
import { CaseWorkflowModal } from '../../components/CaseWorkflowModal.jsx'

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'solved', label: 'Solved' }
]
const FILTER = 'h-9 rounded-full border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30'
// Maintenance Work Manage: one company's cases from the worker app and
// WhatsApp. All: pinned cases, then pending cases still to arrange, then the
// ones sent out to a workshop, then solved cases. Solved: work done (in house
// records go straight here, and a request moves here once the worker records
// the work done). Filters: the Type title (tick the types) and the machine.
// All companies (side tab): the pending cases of every company instead.
export default function WorkManage() {
  const { scope } = useCmmsScope()
  return scope === 'all' ? <WorkConsolidated /> : <CompanyWork />
}

function CompanyWork() {
  const { setScope } = useCmmsScope()
  const { isSuperAdmin } = useAuth()
  const { current } = useCompany()
  const [tab, setTab] = useState('all')
  const [types, setTypes] = useState(() => new Set()) // case types ticked in the Type title (none = all)
  const [machineFilter, setMachineFilter] = useState('')
  const { pending, solved, urls, loading, error, reload, forCompany } = useCases()

  // The company chosen in the top bar; its cases only if it has CMMS 2.
  const key = current?.cmms_enabled ? current.id : null
  // Pinned cases (max 3) stay on top, newest pin first.
  const pendingRows = useMemo(
    () =>
      (key ? forCompany(pending, key) : []).sort(
        (a, b) => Number(Boolean(b.pinned_at)) - Number(Boolean(a.pinned_at)) || (b.pinned_at || '').localeCompare(a.pinned_at || '')
      ),
    [key, pending, forCompany]
  )
  const solvedAll = useMemo(() => (key ? forCompany(solved, key) : []), [key, solved, forCompany])
  // A request and the worker's record of the work done for it are one case:
  // it shows once, as the record, carrying its request (_request) along.
  const solvedRows = useMemo(() => {
    const byId = new Map(solvedAll.map((c) => [c.id, c]))
    const recorded = new Set(solvedAll.map((c) => c.request_id).filter((id) => byId.has(id)))
    return solvedAll.filter((c) => !recorded.has(c.id)).map((c) => (c.request_id && byId.has(c.request_id) ? { ...c, _request: byId.get(c.request_id) } : c))
  }, [solvedAll])
  // Pinned on top (newest pin first), then cases still to arrange, then the ones
  // sent out to a workshop, then solved cases; newest first in each group.
  const allRows = useMemo(() => {
    const rank = (c) => (c.status === 'solved' ? 3 : c.pinned_at ? 0 : c.sent_at ? 2 : 1)
    return [...pendingRows, ...solvedRows].sort(
      (a, b) => rank(a) - rank(b) || (b.pinned_at || '').localeCompare(a.pinned_at || '') || (b.opened_at || '').localeCompare(a.opened_at || '')
    )
  }, [pendingRows, solvedRows])
  const tabRows = { all: allRows, solved: solvedRows }
  const filtered = (list) => list.filter((c) => !machineFilter || c.machine_id === machineFilter)
  const rows = filtered(tabRows[tab]).filter((c) => !types.size || types.has(caseType(c)))
  const unassigned = forCompany(pending, UNASSIGNED).length

  // Machinery + suppliers of this company (supplier names, edit dialog) and the user's access.
  const access = useCmmsAccess(key)
  const [machines, setMachines] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const loadLists = useCallback(() => {
    if (!key) return
    listMachines(key)
      .then(setMachines)
      .catch(() => setMachines([]))
    listSuppliers(key)
      .then(setSuppliers)
      .catch(() => setSuppliers([]))
  }, [key])
  useEffect(() => {
    loadLists()
  }, [loadLists])
  const machineById = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines])
  const supplierById = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers])
  // A request's record keeps the workshop HQ chose for the request.
  const supplierOf = (c) => supplierById.get(c.supplier_id || c._request?.supplier_id)

  const [editing, setEditing] = useState(null)
  const [viewing, setViewing] = useState(null) // id of the case open in the floating window
  const [working, setWorking] = useState(null) // case open in the workflow window (send out, notes)
  const [solving, setSolving] = useState(null) // case open in the cost & solve dialog
  const [costing, setCosting] = useState(null) // solved case open in the cost dialog
  const [busyId, setBusyId] = useState(null)
  const [actionError, setActionError] = useState('')
  async function act(c, fn) {
    setBusyId(c.id)
    setActionError('')
    try {
      await fn()
      await reload()
      return true
    } catch (e) {
      setActionError(e.message || 'Could not update the case.')
      await reload()
      return false
    } finally {
      setBusyId(null)
    }
  }

  // From the workshop card on a row; it shows the error itself when these throw.
  async function assignWorkshop(c, supplierId) {
    await assignCase(c.id, supplierId)
    await reload()
  }
  async function sentOut(c, via, message) {
    await markCaseSent(c.id, via, message)
    await reload()
  }

  // Approve a service request and send it to its workshop by WhatsApp. Without
  // a supplier (or a phone number) the office chooses one first.
  async function approveAndSend(c) {
    const s = supplierById.get(c.supplier_id)
    if (!s) {
      setActionError(`Choose the workshop for case ${caseNo(c)} first, then press Approve & send again.`)
      setEditing(c)
      return
    }
    const m = machineById.get(c.machine_id)
    const message = jobMessage(c, m)
    if (!window.confirm(`Approve case ${caseNo(c)} and send it to ${s.name} by WhatsApp?\n\n${message}`)) return
    const approved = await act(c, () => approveCase(c.id))
    if (!approved) return
    const sent = await act(c, () => sendToSupplier({ caseId: c.id, supplierId: s.id, message }))
    // Approved but not delivered (e.g. WhatsApp's 24-hour rule): the case window offers "Open in my WhatsApp".
    if (!sent) setWorking(c)
  }

  function next(c, action) {
    if (action === 'approve') return approveAndSend(c)
    return setSolving(c) // solve / cost
  }

  // ---- the three figures on top
  const urgentRows = filtered(pendingRows.filter((c) => isUrgent(c, machineById.get(c.machine_id))))
  const urgentCount = pendingRows.filter((c) => isUrgent(c, machineById.get(c.machine_id))).length
  // Month / Year covers the three boxes. Urgent is what is urgent now, so it reads the same in both.
  const [period, setPeriod] = useState('month') // 'month' | 'year'
  const now = new Date()
  const periodStart = new Date(now.getFullYear(), period === 'month' ? now.getMonth() : 0, 1)
  const downHours = downtimeHours([...pendingRows, ...solvedAll], periodStart, now)
  // Request → case closed, for requests solved in the period (in house records are solved at once: not counted).
  const solveDays = solvedRows
    .map((c) => [c._request || c, c])
    .filter(([head, c]) => isRequest(head) && head.opened_at && (head.solved_at || c.solved_at))
    .filter(([head, c]) => new Date(head.solved_at || c.solved_at) >= periodStart)
    .map(([head, c]) => Math.max(0, (new Date(head.solved_at || c.solved_at) - new Date(head.opened_at)) / 86400000))
  const avgSolve = solveDays.length ? solveDays.reduce((a, b) => a + b, 0) / solveDays.length : null

  return (
    <div className="space-y-4">
      {(error || actionError) && <p className="rounded-xl bg-red-100 p-3 text-sm text-red-700">{error || actionError}</p>}

      {current && !current.cmms_enabled && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
          CMMS 2 is not enabled for {current.name}. A super admin can turn it on under Companies (top right).
        </p>
      )}

      {unassigned > 0 && !loading && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
          {unassigned} pending case{unassigned > 1 ? 's' : ''} came from WhatsApp numbers not linked to any company.{' '}
          <button type="button" onClick={() => setScope('all')} className="font-medium underline">
            View them
          </button>
          {isSuperAdmin && (
            <>
              {' '}
              or{' '}
              <Link to="/settings" className="font-medium underline">
                link the numbers to a company
              </Link>
            </>
          )}
          .
        </p>
      )}

      <div className="space-y-2 xl:max-w-[60%]">
        <div className="flex justify-center">
          <span className="flex rounded-lg bg-slate-200 p-0.5 text-xs font-bold" role="group" aria-label="Period of the figures">
            {[['month', 'Month'], ['year', 'Year']].map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={period === k}
                onClick={() => setPeriod(k)}
                className={`h-8 rounded-md px-5 transition ${period === k ? 'bg-slate-900 text-white shadow' : 'text-slate-600 hover:text-slate-900'}`}
              >
                {label}
              </button>
            ))}
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Tile label="Urgent" value={urgentCount} sub="Urgent now: pending cases marked urgent, or a late service request" />
          <Tile
            label="Cumulative machine downtime"
            value={downHours < 24 ? hoursText(downHours) : daysText(downHours)}
            sub={`Breakdowns this ${period}: from the day a machine stopped until it ran again`}
          />
          <Tile
            label="Average case solve time"
            value={avgSolve == null ? '—' : `${avgSolve.toLocaleString('en-MY', { maximumFractionDigits: 1 })} day${avgSolve === 1 ? '' : 's'}`}
            sub={`From request to case closed · ${solveDays.length} request${solveDays.length === 1 ? '' : 's'} solved this ${period}`}
          />
        </div>
      </div>

      {urgentRows.length > 0 && (
        <Card className="overflow-hidden ring-2 ring-red-300">
          <div className="flex items-center gap-2 border-b border-red-100 bg-red-50 px-4 py-3">
            <p className="font-semibold text-red-800">Urgent case</p>
          </div>
          <CaseTableHeader />
          <div className="divide-y divide-slate-100">
            {urgentRows.map((c) => (
              <CaseTableRow
                key={c.id}
                c={c}
                urls={urls}
                machine={machineById.get(c.machine_id)}
                supplier={supplierOf(c)}
                suppliers={suppliers}
                company={current?.name}
                access={access}
                busy={busyId === c.id}
                urgent
                onNext={(action) => next(c, action)}
                onWork={() => setWorking(c)}
                onOpen={setViewing}
                onAssign={(id) => assignWorkshop(c, id)}
                onSent={(via, message) => sentOut(c, via, message)}
                onPin={() => act(c, () => setCasePinned(c.id, !c.pinned_at))}
                onEdit={() => setEditing(c)}
                onDelete={() =>
                  window.confirm(`Delete case ${caseNo(c)} and its WhatsApp messages? This cannot be undone.`) && act(c, () => deleteCase(c.id))
                }
              />
            ))}
          </div>
        </Card>
      )}

      <Card className="overflow-hidden">
        {/* Tabs: full width, joined to the table below */}
        <div className="grid grid-cols-2 border-b border-slate-200" role="tablist">
          {TABS.map((t) => {
            const active = tab === t.key
            return (
              <button
                key={t.key}
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.key)}
                className={`relative flex h-14 items-center justify-center gap-2.5 text-[15px] font-semibold transition ${
                  active ? 'bg-white text-brand' : 'bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-700'
                }`}
              >
                {t.label}
                {active && <span className="absolute inset-x-0 bottom-0 h-[3px] bg-brand" />}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3">
          <select value={machineFilter} onChange={(e) => setMachineFilter(e.target.value)} aria-label="Machine" className={FILTER}>
            <option value="">All machines</option>
            {machines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.reg_no && m.reg_no !== m.name ? ` · ${m.reg_no}` : ''}
              </option>
            ))}
          </select>
          {/* Phones have no column titles: the type filter sits here */}
          <TypeFilter types={types} onTypes={setTypes} className="ml-2 text-xs text-slate-500 xl:hidden" />
          {types.size > 0 && (
            <button onClick={() => setTypes(new Set())} className="h-9 rounded-full px-3 text-sm font-medium text-brand hover:bg-brand-light/50">
              Clear type filter ({types.size})
            </button>
          )}
        </div>

        {loading ? (
          <div className="flex justify-center py-16 text-brand">
            <Spinner className="h-7 w-7" />
          </div>
        ) : rows.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="font-medium text-slate-700">{tab === 'solved' ? 'No solved cases yet' : 'No cases yet'}</p>
            <p className="mt-1 text-sm text-slate-500">
              {types.size || machineFilter
                ? 'Nothing matches the type or machine filter. Clear them to see the rest.'
                : tab === 'solved'
                  ? 'In house service & repair records, and requests once the work is recorded, appear here.'
                  : 'Service and repair requests from Worker CMMS and WhatsApp reports from this company’s numbers appear here.'}
            </p>
          </div>
        ) : (
          <>
            <CaseTableHeader types={types} onTypes={setTypes} />
            <div className="divide-y divide-slate-100">
              {rows.map((c) => (
                <CaseTableRow
                  key={c.id}
                  c={c}
                  urls={urls}
                  machine={machineById.get(c.machine_id)}
                  supplier={supplierOf(c)}
                  suppliers={suppliers}
                  company={current?.name}
                  access={access}
                  busy={busyId === c.id}
                  onNext={(action) => next(c, action)}
                  onWork={() => setWorking(c)}
                  onOpen={setViewing}
                  urgent={isUrgent(c, machineById.get(c.machine_id))}
                  onReopen={isRequest(c) ? () => window.confirm(`Reopen case ${caseNo(c)}?`) && act(c, () => closeCase(c.id, false)) : undefined}
                  onAssign={(id) => assignWorkshop(c, id)}
                  onSent={(via, message) => sentOut(c, via, message)}
                  onPin={() => act(c, () => setCasePinned(c.id, !c.pinned_at))}
                  onEdit={() => setEditing(c)}
                  onDelete={() =>
                    window.confirm(`Delete case ${caseNo(c)} and its WhatsApp messages? This cannot be undone.`) && act(c, () => deleteCase(c.id))
                  }
                />
              ))}
            </div>
          </>
        )}
      </Card>

      <p className="text-xs text-slate-500">
        Cases come from Worker CMMS (Machine Service & Maintenance) or WhatsApp (#number in the caption adds to a case). Tick the
        types to show under the Type title.
      </p>

      {/* A case opens in the same window as on the Machine Repair Monitor */}
      {viewing &&
        (() => {
          const job = allRows.find((x) => x.id === viewing)
          return job ? <Progress key={job.id} job={job} machine={machineById.get(job.machine_id)} company={current} link={false} onClose={() => setViewing(null)} onChanged={reload} /> : null
        })()}

      {working && (
        <CaseWorkflowModal
          c={allRows.find((x) => x.id === working.id) || working}
          machines={machines}
          suppliers={suppliers}
          access={access}
          onClose={() => setWorking(null)}
          onChanged={reload}
        />
      )}

      {solving && (
        <SolveModal
          c={solving}
          supplierName={supplierOf(solving)?.name}
          onClose={() => setSolving(null)}
          onSolved={reload}
        />
      )}

      {costing && <CostModal c={costing} onClose={() => setCosting(null)} onSaved={reload} />}

      {editing && <CaseEditModal c={editing} machines={machines} suppliers={suppliers} onClose={() => setEditing(null)} onSaved={reload} />}
    </div>
  )
}

// A count: a clear title and the number, in the middle of the box. `top`: a switch above the
// title. `sub` is only the hover text. (The numbers turn red by limits set in Master Setting: later.)
function Tile({ label, value, sub }) {
  return (
    <Card className="flex flex-col items-center justify-center px-3 py-3 text-center" title={sub}>
      <p className="text-base font-bold leading-tight text-slate-800">{label}</p>
      <p className="mt-1 font-display text-3xl font-extrabold tabular-nums text-blue-600">{value}</p>
    </Card>
  )
}

/**
 * Hours machines stood still between `from` and `to`: breakdown cases, from the
 * day the machine stopped until it ran again (or now). A machine's overlapping
 * cases (a request and its record) count once.
 */
function downtimeHours(cases, from, to) {
  const byMachine = new Map()
  for (const c of cases) {
    if (!c.machine_stopped) continue
    const start = Math.max(jobStart(c), from)
    const end = Math.min(jobEnd(c) || to, to)
    if (!(end > start)) continue
    const key = c.machine_id || c.machine_name || c.id
    byMachine.set(key, [...(byMachine.get(key) || []), [start, end]])
  }
  let ms = 0
  for (const spans of byMachine.values()) {
    spans.sort((a, b) => a[0] - b[0])
    let [s, e] = spans[0]
    for (const [s2, e2] of spans.slice(1)) {
      if (s2 <= e) e = Math.max(e, e2)
      else {
        ms += e - s
        ;[s, e] = [s2, e2]
      }
    }
    ms += e - s
  }
  return ms / 3600000
}

// Cost of a case that is already solved (in house records are solved at once).
function CostModal({ c, onClose, onSaved }) {
  const [cost, setCost] = useState(c.cost ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(e) {
    e.preventDefault()
    if (cost !== '' && !(Number(cost) >= 0)) return setError('The cost cannot be negative.')
    setBusy(true)
    setError('')
    try {
      await setCaseCost(c.id, cost === '' ? null : Number(cost))
      await onSaved()
      onClose()
    } catch (e2) {
      setError(e2.message || 'Could not save the cost.')
      setBusy(false)
    }
  }
  return (
    <Modal open onClose={onClose} title={`Cost · case ${caseNo(c)}${c.machine_name ? ` · ${c.machine_name}` : ''}`}>
      <form onSubmit={save} className="space-y-4">
        {error && <p className="rounded-xl bg-red-100 p-3 text-sm text-red-700">{error}</p>}
        <Field label="Cost (RM)" hint="Parts and labour. Leave empty if there is no cost or it is not known yet.">
          <TextInput type="number" inputMode="decimal" min="0" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} autoFocus />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save cost'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

// Solve a case: the cost (may be left empty) and an optional closing remark.
function SolveModal({ c, supplierName, onClose, onSolved }) {
  const [cost, setCost] = useState(c.cost ?? '')
  const [remark, setRemark] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save(e) {
    e.preventDefault()
    if (cost !== '' && !(Number(cost) >= 0)) return setError('The cost cannot be negative.')
    setBusy(true)
    setError('')
    try {
      await solveCase(c.id, cost === '' ? null : Number(cost), remark.trim())
      await onSolved()
      onClose()
    } catch (e2) {
      setError(e2.message || 'Could not solve the case.')
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={`Solve case ${caseNo(c)}${c.machine_name ? ` · ${c.machine_name}` : ''}`}>
      <form onSubmit={save} className="space-y-4">
        {error && <p className="rounded-xl bg-red-100 p-3 text-sm text-red-700">{error}</p>}
        <p className="text-sm text-slate-600">
          {CASE_TYPES[caseType(c)].label}
          {supplierName ? ` · ${supplierName}` : ['repair_done', 'service_done'].includes(caseType(c)) ? ' · Own mechanic' : ''}
          {c.machine_stopped && !c.fixed_on ? ' · the machine counts as fixed today' : ''}
        </p>
        <Field label="Cost (RM)" hint="Parts and labour. Leave empty if there is no cost or it is not known yet.">
          <TextInput type="number" inputMode="decimal" min="0" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} autoFocus />
        </Field>
        <Field label="Closing remark (optional)">
          <TextArea rows={2} value={remark} onChange={(e) => setRemark(e.target.value)} maxLength={400} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Solve case'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

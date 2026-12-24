import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { getMonthTasks, getMachineMonthTasks, listOperators, listMachines, listCompanies, isMonthLocked, listTracks } from '../../db/repo.js'
import AddWorkModal from './AddWorkModal.jsx'
import { db, getMeta } from '../../db/database.js'
import { monthKeyOf, monthLabel, personName } from '../../lib/format.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import MonthSummary from '../../components/MonthSummary.jsx'
import { Button, Card, Select, EmptyState, Spinner } from '../../components/ui.jsx'
import { IconPlus, IconLock, IconReport, IconPin } from '../../components/icons.jsx'

// Read-only map of the operator's GPS paths (loads Leaflet on demand).
const DistanceRecorder = lazy(() => import('../../components/DistanceRecorder.jsx'))

// Remember the last operator tab on THIS device (per-browser, not synced), so a
// fresh visit / reload of Records reopens the operator the admin was working on
// instead of snapping back to the first tab. Per-device on purpose: if the admin
// account is used on several computers, each keeps its own tab independently.
const LAST_OP_KEY = 'mpr.adminRecordsOperator'
const readLastOperator = () => {
  try {
    return localStorage.getItem(LAST_OP_KEY) || ''
  } catch {
    return ''
  }
}
const writeLastOperator = (id) => {
  try {
    localStorage.setItem(LAST_OP_KEY, id)
  } catch {
    /* private mode / storage disabled — skip */
  }
}

export default function AdminRecords() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const isSite = user.role === 'siteadmin'
  const [searchParams] = useSearchParams()
  const requestedOpId = searchParams.get('operator') || '' // returning from add/edit
  // No ?operator= in the URL (a fresh visit / reload) → fall back to the operator
  // this device last had open, so the admin stays put. requestedOpId still wins
  // when present (e.g. returning from add/edit on a specific operator).
  const initialOpId = requestedOpId || readLastOperator()
  // Returning from add/edit also restores the month that was being viewed, so the
  // admin keeps editing that operator in place rather than bouncing to this month.
  const requestedMonth = searchParams.get('month') || ''
  const [monthKey, setMonthKey] = useState(
    /^\d{4}-\d{2}$/.test(requestedMonth) ? requestedMonth : monthKeyOf(new Date())
  )
  const [companyId, setCompanyId] = useState('') // '' = all companies (system admin only)
  const [activeOpId, setActiveOpId] = useState(initialOpId) // the operator tab in view
  // HQ: records by Operator (as before) or by Machinery (choose the machine first)
  const [by, setBy] = useState('operator')
  const [activeMachineId, setActiveMachineId] = useState('')
  const [adding, setAdding] = useState(false) // the Add work floating window
  const machines = useLiveQuery(() => listMachines({ includeInactive: false }), [], [])

  const companies = useLiveQuery(() => listCompanies({ includeInactive: true }), [], [])
  // Default undefined so "still loading" is distinguishable from "none" — we must
  // not reset the active tab while the list hasn't arrived yet.
  const operators = useLiveQuery(() => listOperators({ includeInactive: true }), [], undefined)
  const currency = useLiveQuery(() => getMeta('currency', 'RM'), [], 'RM')
  const operatorsLoaded = operators !== undefined

  // HQ admin must pick a company. If we returned from "Add work", open that
  // operator's company so their tab is still in view; otherwise the first one.
  useEffect(() => {
    if (isSite || companyId || !companies || !companies.length) return
    if (initialOpId) {
      if (!operatorsLoaded) return // wait so we can read the operator's company
      const op = operators.find((o) => o.id === initialOpId)
      if (op?.companyId) return setCompanyId(op.companyId)
    }
    // the company chosen in CMMS 2 first
    setCompanyId(companies.some((c) => c.id === user.companyId) ? user.companyId : companies[0].id)
  }, [companies, companyId, isSite, initialOpId, operators, operatorsLoaded, user.companyId])

  // Site admins are locked to their own company.
  const effectiveCompanyId = isSite ? user.companyId : companyId

  // Worker tabs: real operators (not site admins), scoped to the company.
  // Only the drivers of a machine that has a rate in Piece Rate (a piece rate, or its hourly
  // rate), so the list stays short. The operator the page was opened for is always kept.
  const rates = useLiveQuery(() => db.pieceRates.toArray(), [], undefined)
  const rated = new Set([...(rates || []).filter((r) => r.active !== false).map((r) => r.machineId), ...(machines || []).filter((m) => Number(m.hourlyRate) > 0).map((m) => m.id)])
  const hasRate = (o) => rates === undefined || o.id === initialOpId || (o.machineIds || []).some((id) => rated.has(id))
  const shownOperators = (operators || []).filter(
    (o) => !o.isSiteAdmin && (effectiveCompanyId ? o.companyId === effectiveCompanyId : true) && hasRate(o)
  )

  // Keep the active tab valid as the list/company changes. Only act once the
  // operators have loaded, otherwise we'd clear the requested tab mid-load and
  // fall back to the first operator.
  useEffect(() => {
    if (!operatorsLoaded) return
    if (!shownOperators.length) {
      if (activeOpId) setActiveOpId('')
      return
    }
    if (!shownOperators.some((o) => o.id === activeOpId)) {
      setActiveOpId(shownOperators[0].id)
    }
  }, [operatorsLoaded, shownOperators, activeOpId])

  // Persist the active tab on this device so the next visit/reload reopens it.
  useEffect(() => {
    if (activeOpId) writeLastOperator(activeOpId)
  }, [activeOpId])

  const byMachine = !isSite && by === 'machine'
  const shownMachines = (machines || []).filter((m) => (effectiveCompanyId ? m.companyId === effectiveCompanyId : true))
  useEffect(() => {
    if (!byMachine) return
    if (!shownMachines.some((m) => m.id === activeMachineId)) setActiveMachineId(shownMachines[0]?.id || '')
  }, [byMachine, shownMachines, activeMachineId])
  const activeId = byMachine ? activeMachineId : activeOpId

  const liveTasks = useLiveQuery(
    () =>
      byMachine
        ? activeMachineId
          ? getMachineMonthTasks({ machineId: activeMachineId, monthKey })
          : Promise.resolve([])
        : activeOpId
        ? getMonthTasks({ operatorId: activeOpId, monthKey })
        : Promise.resolve([]),
    [byMachine, activeMachineId, activeOpId, monthKey],
    undefined
  )

  // Keep the previous data on screen while the next query resolves, so
  // switching tabs / months doesn't flash empty.
  const [tasksCache, setTasksCache] = useState([])
  useEffect(() => {
    if (liveTasks !== undefined) setTasksCache(liveTasks)
  }, [liveTasks])

  const locked = useLiveQuery(() => isMonthLocked(monthKey), [monthKey], false)
  const editTask = (t) => navigate(`/machtrek/task/${t.id}`)

  // Every GPS path this operator recorded in the shown month — viewable on a
  // read-only map (managers can inspect + export, never record).
  const [mapOpen, setMapOpen] = useState(false)
  const monthTracks = useLiveQuery(
    () => (activeOpId ? listTracks({ operatorId: activeOpId, monthKey }) : Promise.resolve([])),
    [activeOpId, monthKey],
    []
  )

  return (
    <div className="space-y-3 pb-4">
      <h1 className="text-lg font-bold text-slate-800">Work Done Manage</h1>

      <Card className="overflow-hidden">
        {!isSite && (
          <div className="p-3 pb-0">
            <Select
              value={companyId}
              onChange={(e) => {
                setCompanyId(e.target.value)
                setActiveOpId('')
              }}
              className="h-11"
            >
              {(companies || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.active ? '' : ' (inactive)'}
                </option>
              ))}
            </Select>
          </div>
        )}

        {/* Operator / Machinery: add and look at the records by person, or by machine */}
        {!isSite && (
          <div className="mt-3 flex gap-1 px-3" role="tablist">
            {[
              ['operator', 'Operator'],
              ['machine', 'Machinery']
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={by === k}
                onClick={() => setBy(k)}
                className={`h-10 rounded-lg px-4 text-sm font-bold ${by === k ? 'bg-brand text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {byMachine ? (
          <div className="mt-2 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 px-2">
            {shownMachines.map((m) => (
              <button
                key={m.id}
                onClick={() => setActiveMachineId(m.id)}
                className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${m.id === activeMachineId ? 'border-brand text-brand' : 'border-transparent text-slate-500'}`}
              >
                {m.name}
              </button>
            ))}
            {shownMachines.length === 0 && <span className="px-3 py-2.5 text-sm text-slate-500">No machines</span>}
          </div>
        ) : (
        <>
        {/* Operator tabs */}
        <div className={`flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 px-2 ${isSite ? 'pt-1' : 'mt-2'}`}>
          {shownOperators.map((o) => {
            const on = o.id === activeOpId
            return (
              <button
                key={o.id}
                onClick={() => setActiveOpId(o.id)}
                className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                  on ? 'border-brand text-brand' : 'border-transparent text-slate-500'
                }`}
              >
                {personName(o.name)}
                {o.active ? '' : ' ·'}
              </button>
            )
          })}
          {shownOperators.length === 0 && (
            <span className="px-3 py-2.5 text-sm text-slate-500">No operator drives a machine with a rate in Piece Rate yet</span>
          )}
        </div>
        </>
        )}
      </Card>

      {activeId ? (
        <>
          <div className="flex items-center justify-end gap-2">
            {/* Always available — the map still shows the company boundary and
                lets a manager check the area even with nothing recorded yet. */}
            {!byMachine && (
              <Button size="sm" variant="secondary" onClick={() => setMapOpen(true)}>
                <IconPin width={16} height={16} /> Map
              </Button>
            )}
            {!byMachine && (
              <Button size="sm" variant="secondary" onClick={() => navigate(`/machtrek/worklog/${activeOpId}?month=${monthKey}`)}>
                <IconReport width={16} height={16} /> Daily log
              </Button>
            )}
            {!locked && (
              // the office adds in a floating window; a site admin (phone) on the full page, as before
              <Button size="sm" onClick={() => (isSite ? navigate(`/machtrek/add?operator=${activeOpId}&month=${monthKey}`) : setAdding(true))}>
                <IconPlus width={18} height={18} /> Add work
              </Button>
            )}
          </div>
          {locked && (
            <div className="flex items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-700">
              <IconLock width={16} height={16} /> This month is locked — records can’t be added or edited.
            </div>
          )}
          <MonthSummary
            tasks={tasksCache}
            monthKey={monthKey}
            onMonthChange={setMonthKey}
            currency={currency}
            showOperator={byMachine}
            onRecordClick={editTask}
            onOpenClick={editTask}
          />
        </>
      ) : (
        <EmptyState title={byMachine ? 'No machine selected' : 'No operator selected'} />
      )}

      {adding && (
        <AddWorkModal
          operatorId={byMachine ? '' : activeOpId}
          machineId={byMachine ? activeMachineId : ''}
          companyId={effectiveCompanyId}
          onClose={() => setAdding(false)}
        />
      )}

      {/* Whole-month GPS paths for the selected operator — view + export only. */}
      {mapOpen && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 text-white">
              <Spinner className="h-8 w-8" />
            </div>
          }
        >
          <DistanceRecorder
            open={mapOpen}
            readOnly
            tracks={monthTracks || []}
            boundary={(companies || []).find((c) => c.id === effectiveCompanyId)?.boundary || null}
            // Existing paths can be reshaped here — each one carries its own
            // taskId, so saving updates that task's quantity. Drawing a NEW path
            // still needs a task, so it lives on the record's own map.
            canDraw={!locked}
            canDelete={user?.role === 'admin' && !locked}
            canEditRecorded={user?.role === 'admin' && !locked}
            editedBy={user?.role === 'admin' ? 'HQ admin' : 'Site admin'}
            // Nothing recorded yet? Open on the operator's most recent work spot.
            focus={(() => {
              for (let i = (tasksCache || []).length - 1; i >= 0; i--) {
                const t = tasksCache[i]
                if (t.startGps?.lat != null) return [t.startGps.lat, t.startGps.lng]
                if (t.endGps?.lat != null) return [t.endGps.lat, t.endGps.lng]
              }
              return null
            })()}
            title={`${shownOperators.find((o) => o.id === activeOpId)?.name || 'Operator'} · ${monthLabel(monthKey)}`}
            onClose={() => setMapOpen(false)}
          />
        </Suspense>
      )}
    </div>
  )
}

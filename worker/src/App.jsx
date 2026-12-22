import { Suspense, useEffect } from 'react'
import { Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { PageErrorBoundary, lazyPage } from './lib/lazyPage.jsx'
import { useAuth } from './auth/AuthContext.jsx'
import { INTRANET_URL } from './lib/supabase.js'
import { useSystem } from './lib/system.js'
import { LINKED_SIGN_IN } from './lib/linkIn.js'
import { Card, Spinner } from './components/ui.jsx'

// Worker CMMS: the phone screens of CMMS 2, its own page (worker/) with an
// offline copy. Other systems (Mantap, Nursery, …) link here with ?from=<key>;
// which modules each may open is in CMMS 2 → Worker CMMS setting (lib/system.js).
// The sign-in is CMMS 2's (through MJM Intranet), shared with the office pages.
const FuelRecordMobile = lazyPage(() => import('./pages/diesel/FuelRecordMobile.jsx'))
const RepairMobile = lazyPage(() => import('./pages/machinery/RepairMobile.jsx'))
const RequestStatus = lazyPage(() => import('./pages/machinery/RequestStatus.jsx'))
const WorkerFuel = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerFuel })))
const WorkerHome = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerHome })))
const WorkerService = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerService })))
const WorkerServiceHistory = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerServiceHistory })))
const WorkerBreakdown = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerBreakdown })))
// MachTrek (piece-rate work records): MachTrek's own screens, in machtrek/ (shared with the office pages)
const WorkerMachTrek = lazyPage(() => import('./pages/machtrek/WorkerMachTrek.jsx'))
const MachTrekRole = lazyPage(() => import('./pages/machtrek/WorkerMachTrek.jsx').then((m) => ({ default: m.MachTrekRole })))
const MachTrekStart = lazyPage(() => import('./pages/machtrek/WorkerMachTrek.jsx').then((m) => ({ default: m.MachTrekStart })))
const MtOpenTasks = lazyPage(() => import('../../machtrek/pages/operator/OpenTasks.jsx'))
const MtNewTask = lazyPage(() => import('../../machtrek/pages/operator/NewTask.jsx'))
const MtCompleteTask = lazyPage(() => import('../../machtrek/pages/operator/CompleteTask.jsx'))
const MtSummary = lazyPage(() => import('../../machtrek/pages/operator/OperatorSummary.jsx'))
const MtRecords = lazyPage(() => import('../../machtrek/pages/admin/AdminRecords.jsx'))
const MtEditTask = lazyPage(() => import('../../machtrek/pages/admin/EditTask.jsx'))
const MtAddTask = lazyPage(() => import('../../machtrek/pages/admin/AddTask.jsx'))
const MtWorklog = lazyPage(() => import('../../machtrek/pages/admin/Worklog.jsx'))
const WorkerShell = lazyPage(() => import('./pages/worker/WorkerApp.jsx').then((m) => ({ default: m.WorkerShell })))

export default function App() {
  const { ready } = useAuth()
  if (!ready) return <FullSpinner />
  return (
    <PageErrorBoundary>
      <Suspense fallback={<FullSpinner />}>
        <Routes>
          <Route element={<RequireMachineryUser />}>
            <Route path="/app" element={<WorkerShell />}>
              <Route index element={<WorkerHome />} />
              <Route element={<SystemModule module="fuel" />}>
                <Route path="fuel" element={<WorkerFuel />}>
                  <Route index element={<FuelRecordMobile />} />
                </Route>
              </Route>
              <Route element={<SystemModule module="service" />}>
                <Route path="service" element={<WorkerService />} />
                <Route path="service/history" element={<WorkerServiceHistory />} />
              </Route>
              <Route element={<SystemModule module="breakdown" />}>
                <Route path="breakdown" element={<WorkerBreakdown />} />
              </Route>
              {/* The forms and a request's status: reached from Service and from Breakdown */}
              <Route element={<SystemModule module={['service', 'breakdown']} />}>
                <Route path="repair/:kind" element={<RepairMobile />} />
                <Route path="request/:id" element={<RequestStatus />} />
              </Route>
              <Route path="*" element={<Navigate to="/app" replace />} />
            </Route>
            <Route element={<SystemModule module="machtrek" />}>
              <Route path="/machtrek" element={<WorkerShell />}>
                <Route element={<WorkerMachTrek />}>
                  <Route index element={<MachTrekStart />} />
                  <Route element={<MachTrekRole role="operator" />}>
                    <Route path="open" element={<MtOpenTasks />} />
                    <Route path="open/new" element={<MtNewTask />} />
                    <Route path="open/:id" element={<MtCompleteTask />} />
                    <Route path="summary" element={<MtSummary />} />
                  </Route>
                  <Route element={<MachTrekRole role="siteadmin" />}>
                    <Route path="records" element={<MtRecords />} />
                    <Route path="task/:id" element={<MtEditTask />} />
                    <Route path="add" element={<MtAddTask />} />
                    <Route path="worklog/:operatorId" element={<MtWorklog />} />
                  </Route>
                  <Route path="*" element={<MachTrekStart />} />
                </Route>
              </Route>
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
      </Suspense>
    </PageErrorBoundary>
  )
}

// A module the system this phone came from may not open (Worker CMMS setting): back to the start screen.
function SystemModule({ module }) {
  const system = useSystem()
  if (!system.loaded) return <FullSpinner />
  return [].concat(module).some(system.allowed) ? <Outlet /> : <Navigate to="/app" replace />
}

// Signed in to CMMS 2 AND a CMMS 2 user (machinery_portal_admins); the
// database enforces the same rule.
function RequireMachineryUser() {
  const { user, access, handoff, handoffError, logout } = useAuth()
  const system = useSystem()
  if (!user) {
    if (handoff === 'pending') return <FullSpinner label="Signing in from MJM Intranet…" />
    if (handoff === 'failed') return <GoToIntranet title="Could not sign in" body={handoffError} />
    // Opened from a system that signs its own people in (Mantap): go back and open it again, with signal
    if (handoff === 'link_failed' || (LINKED_SIGN_IN && system.key !== 'cmms')) return <OpenAgain system={system} />
    return <RedirectToIntranet />
  }
  if (access === 'unknown') return <FullSpinner />
  if (access !== 'granted') {
    return (
      <Box
        title="No Machinery access"
        body={access === 'error' ? 'Could not check access. Please try again.' : `${user.email} is not a Machinery (CMMS 2) user. Ask the office to add you.`}
      >
        <button onClick={logout} className="mt-4 inline-flex h-11 items-center rounded-xl border border-slate-300 px-5 text-sm font-semibold text-slate-700">
          Back to {system.name}
        </button>
      </Box>
    )
  }
  return <Outlet />
}

// No sign-in yet: Machinery is signed in through MJM Intranet (the same login as CMMS 2).
function RedirectToIntranet() {
  useEffect(() => {
    const t = setTimeout(() => window.location.replace(INTRANET_URL), 1500)
    return () => clearTimeout(t)
  }, [])
  return <GoToIntranet title="Please log in at MJM Intranet" body="Machinery uses your MJM Intranet login. Taking you there… then open Machinery again." />
}

function OpenAgain({ system }) {
  return (
    <Box title="Could not sign in" body={`Go back to ${system.name} and open Machinery again. The first time on this phone needs signal.`}>
      <a href={system.homeUrl} className="mt-4 inline-flex h-11 items-center rounded-xl bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-dark">
        Back to {system.name}
      </a>
    </Box>
  )
}

function GoToIntranet({ title, body }) {
  const system = useSystem()
  return (
    <Box title={title} body={body}>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <a href={INTRANET_URL} className="inline-flex h-11 items-center rounded-xl bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-dark">
          Go to MJM Intranet
        </a>
        <a href={system.homeUrl} className="inline-flex h-11 items-center rounded-xl border border-slate-300 px-5 text-sm font-semibold text-slate-700">
          Back to {system.name}
        </a>
      </div>
    </Box>
  )
}

function Box({ title, body, children }) {
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-app items-center px-5">
      <Card className="w-full p-6 text-center">
        <p className="text-base font-semibold text-slate-800">{title}</p>
        <p className="mt-1 text-sm text-slate-500">{body}</p>
        {children}
      </Card>
    </div>
  )
}

function FullSpinner({ label }) {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 text-brand">
      <Spinner className="h-8 w-8" />
      {label && <p className="text-sm text-slate-500">{label}</p>}
    </div>
  )
}

import { Suspense, useEffect } from 'react'
import { PageErrorBoundary, lazyPage } from './lib/lazyPage.jsx'
import { Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from './auth/AuthContext.jsx'
import DevLogin from './auth/DevLogin.jsx'
import { INTRANET_URL, MANTAP_MACHINERY_URL } from './lib/supabase.js'
import { Shell } from './components/Shell.jsx'
import { Button, Card, Spinner } from './components/ui.jsx'
import PortalHome from './pages/PortalHome.jsx'
import CmmsLayout from './pages/machinery/CmmsLayout.jsx'
import DieselLayout from './pages/diesel/DieselLayout.jsx'

// Pages load when first opened (smaller first download; each module window
// only fetches what it shows).
const WorkManage = lazyPage(() => import('./pages/machinery/WorkManage.jsx'))
const CaseDetail = lazyPage(() => import('./pages/machinery/CaseDetail.jsx'))
const MachinePage = lazyPage(() => import('./pages/machinery/MachinePage.jsx'))
const MachineImport = lazyPage(() => import('./pages/machinery/MachineImport.jsx'))
const MachineryRenewal = lazyPage(() => import('./pages/machinery/MachineryRenewal.jsx'))
const SupplierPage = lazyPage(() => import('./pages/machinery/SupplierPage.jsx'))
const MachineryRecord = lazyPage(() => import('./pages/machinery/MachineryRecord.jsx'))
const MasterSetting = lazyPage(() => import('./pages/machinery/MasterSetting.jsx'))
const CmmsUsers = lazyPage(() => import('./pages/machinery/CmmsUsers.jsx'))
const UserAccessEdit = lazyPage(() => import('./pages/machinery/UserAccessEdit.jsx'))
const CompanySettings = lazyPage(() => import('./pages/settings/CompanySettings.jsx'))
const WorkerSystems = lazyPage(() => import('./pages/settings/WorkerSystems.jsx'))
// MachTrek (records, payroll, dashboard) and Piece Rate: MachTrek's own code in machtrek/
const MachTrekLayout = lazyPage(() => import('./pages/machtrek/MachTrekLayout.jsx'))
const MachTrekUsers = lazyPage(() => import('./pages/machtrek/MachTrekUsers.jsx'))
const MtDashboard = lazyPage(() => import('../machtrek/pages/admin/Dashboard.jsx'))
const MtListing = lazyPage(() => import('../machtrek/pages/admin/WorkListing.jsx'))
const MtRecords = lazyPage(() => import('../machtrek/pages/admin/AdminRecords.jsx'))
const MtEditTask = lazyPage(() => import('../machtrek/pages/admin/EditTask.jsx'))
const MtAddTask = lazyPage(() => import('../machtrek/pages/admin/AddTask.jsx'))
const MtWorklog = lazyPage(() => import('../machtrek/pages/admin/Worklog.jsx'))
const MtPayroll = lazyPage(() => import('../machtrek/pages/admin/PayrollReport.jsx'))
const MtClaimForm = lazyPage(() => import('../machtrek/pages/admin/ClaimForm.jsx'))
const MtAllClaims = lazyPage(() => import('../machtrek/pages/admin/AllClaims.jsx'))
const MtSettings = lazyPage(() => import('../machtrek/pages/admin/Settings.jsx'))
const MtPieceRates = lazyPage(() => import('../machtrek/pages/admin/Settings.jsx').then((m) => ({ default: m.PieceRates })))
const WorkerCmmsHome = lazyPage(() => import('./pages/WorkerCmmsHome.jsx'))
const DieselHome = lazyPage(() => import('./pages/diesel/DieselHome.jsx'))
const DieselClaims = lazyPage(() => import('./pages/diesel/DieselClaims.jsx'))
const ClaimEdit = lazyPage(() => import('./pages/diesel/ClaimEdit.jsx'))
const ClaimView = lazyPage(() => import('./pages/diesel/ClaimView.jsx'))
const ClaimReview = lazyPage(() => import('./pages/diesel/ClaimReview.jsx'))
const DieselUsage = lazyPage(() => import('./pages/diesel/DieselUsage.jsx'))
const FuelRecords = lazyPage(() => import('./pages/diesel/FuelRecords.jsx'))
const FleetCardManage = lazyPage(() => import('./pages/diesel/FleetCardManage.jsx'))
const DieselSubsidy = lazyPage(() => import('./pages/diesel/DieselSubsidy.jsx'))
const FleetCardPage = lazyPage(() => import('./pages/diesel/FleetCardPage.jsx'))
const DieselUsers = lazyPage(() => import('./pages/diesel/DieselUsers.jsx'))
const DieselSettings = lazyPage(() => import('./pages/diesel/DieselSettings.jsx'))

export default function App() {
  const { ready, user } = useAuth()

  if (!ready) return <FullSpinner />

  return (
    <PageErrorBoundary>
    <Suspense fallback={<FullSpinner />}>
    <Routes>
      {/* Worker CMMS (phone screens) moved to Mantap → Machinery */}
      <Route path="/app/*" element={<ToMantap />} />
      {import.meta.env.DEV && <Route path="/login" element={user ? <Navigate to="/" replace /> : <DevLogin />} />}
      <Route element={<RequirePortalAdmin />}>
        <Route element={<Shell />}>
          <Route path="/" element={<PortalHome />} />
          <Route path="/settings" element={<CompanySettings />} />
          <Route path="/worker-cmms" element={<WorkerCmmsHome />} />
          <Route path="/settings/worker" element={<WorkerSystems />} />
          <Route path="/settings/users" element={<CmmsUsers />} />
          <Route path="/settings/users/:userId" element={<UserAccessEdit />} />
          <Route path="/admin/companies" element={<Navigate to="/settings" replace />} />
          <Route path="/suppliers" element={<SupplierPage />} />
          <Route path="/cmms" element={<CmmsLayout />}>
            {/* /cmms itself: CmmsLayout opens the first page the person may view */}
            <Route index element={null} />
            <Route path="work" element={<WorkManage />} />
            <Route path="work/all" element={<Navigate to="/cmms/work" replace />} />
            <Route path="work/mobile" element={<ToMantap to="/app/service" />} />
            <Route path="work/case/:id" element={<CaseDetail />} />
            <Route path="dashboard" element={<Navigate to="/cmms" replace />} />
            <Route path="machines" element={<MachineryRenewal />} />
            <Route path="machines/new" element={<MachinePage key="new" mode="new" />} />
            <Route path="machines/import" element={<MachineImport />} />
            <Route path="machines/:id" element={<MachinePage key="view" mode="view" />} />
            <Route path="machines/:id/edit" element={<MachinePage key="edit" mode="edit" />} />
            <Route path="renewal" element={<Navigate to="/cmms/machines" replace />} />
            <Route path="suppliers" element={<Navigate to="/suppliers" replace />} />
            <Route path="records" element={<MachineryRecord />} />
            <Route path="settings" element={<MasterSetting />} />
            <Route path="users" element={<Navigate to="/settings/users" replace />} />
          </Route>
          <Route path="/diesel" element={<DieselLayout />}>
            <Route index element={<DieselHome />} />
            <Route path="claims" element={<DieselClaims />} />
            <Route path="claims/new" element={<ClaimEdit />} />
            <Route path="claims/review" element={<ClaimReview />} />
            <Route path="claims/:id" element={<ClaimView />} />
            <Route path="claims/:id/edit" element={<ClaimEdit />} />
            <Route path="usage" element={<DieselUsage />} />
            <Route path="records" element={<FuelRecords />} />
            <Route path="records/mobile" element={<ToMantap to="/app/fuel" />} />
            <Route path="cards" element={<FleetCardManage />} />
            <Route path="cards/subsidy" element={<DieselSubsidy />} />
            <Route path="cards/topup" element={<Navigate to="/diesel/claims/review?tab=pending" replace />} />
            <Route path="cards/new" element={<FleetCardPage key="new" mode="new" />} />
            <Route path="cards/:id" element={<FleetCardPage key="view" mode="view" />} />
            <Route path="cards/:id/edit" element={<FleetCardPage key="edit" mode="edit" />} />
            <Route path="report" element={<Navigate to="/diesel/usage" replace />} />
            {/* old links */}
            <Route path="all" element={<Navigate to="/diesel/claims" replace />} />
            <Route path="vehicles" element={<Navigate to="/cmms/machines" replace />} />
            <Route path="users" element={<DieselUsers />} />
            <Route path="settings" element={<DieselSettings />} />
          </Route>
          {/* Old links (Machinery System / Maintenance Request / Incoming Photos) */}
          <Route path="/machtrek" element={<MachTrekLayout />}>
            <Route index element={<Navigate to="/machtrek/records" replace />} />
            <Route path="dashboard" element={<MtDashboard />} />
            <Route path="listing" element={<MtListing />} />
            <Route path="records" element={<MtRecords />} />
            <Route path="task/:id" element={<MtEditTask />} />
            <Route path="add" element={<MtAddTask />} />
            <Route path="worklog/:operatorId" element={<MtWorklog />} />
            <Route path="payroll" element={<MtPayroll />} />
            <Route path="claim/:operatorId" element={<MtClaimForm />} />
            <Route path="claims/:companyId" element={<MtAllClaims />} />
            <Route path="users" element={<MachTrekUsers />} />
            <Route path="settings" element={<MtSettings />} />
          </Route>
          <Route path="/piece-rates" element={<MachTrekLayout section="piece_rate" />}>
            <Route index element={<MtPieceRates />} />
          </Route>
          <Route path="/renewal" element={<Navigate to="/cmms/machines" replace />} />
          <Route path="/machinery" element={<Navigate to="/cmms" replace />} />
          <Route path="/machinery/*" element={<Navigate to="/cmms/work" replace />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
    </PageErrorBoundary>
  )
}

// Signed in (via MJM Intranet) AND listed in machinery_portal_admins.
// The database enforces the same rule with RLS; this is just the UI gate.
// Without a session the person is sent to MJM Intranet to log in there.
function RequirePortalAdmin() {
  const { user, access, handoff, handoffError, logout } = useAuth()
  if (!user) {
    if (handoff === 'pending') return <FullSpinner label="Signing in from MJM Intranet…" />
    if (handoff === 'failed') return <GoToIntranet title="Could not sign in" body={handoffError} />
    if (import.meta.env.DEV) return <Navigate to="/login" replace />
    return <RedirectToIntranet />
  }
  if (access === 'unknown') return <FullSpinner />
  if (access !== 'granted') {
    return (
      <div className="mx-auto flex min-h-[100dvh] max-w-app items-center px-5">
        <Card className="w-full p-5 text-center">
          <p className="text-base font-semibold text-slate-800">No portal access</p>
          <p className="mt-1 text-sm text-slate-500">
            {access === 'error'
              ? 'Could not check access. Has the database migration been run?'
              : `${user.email} is signed in but is not a portal user. Open the portal from MJM Intranet to be added.`}
          </p>
          <Button className="mt-4" variant="secondary" onClick={logout}>
            Back to MJM Intranet
          </Button>
        </Card>
      </div>
    )
  }
  return <Outlet />
}

// No session and no token: this portal is reached from MJM Intranet only.
function RedirectToIntranet() {
  useEffect(() => {
    window.location.replace(INTRANET_URL)
  }, [])
  return <GoToIntranet title="Please log in at MJM Intranet" body="Taking you to MJM Intranet… open the portal from there." />
}

function GoToIntranet({ title, body }) {
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-app items-center px-5">
      <Card className="w-full p-6 text-center">
        <p className="text-base font-semibold text-slate-800">{title}</p>
        <p className="mt-1 text-sm text-slate-500">{body}</p>
        <a
          href={INTRANET_URL}
          className="mt-4 inline-flex h-11 items-center rounded-xl bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-dark"
        >
          Go to MJM Intranet
        </a>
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

// The Worker CMMS phone screens now live in Mantap (repo MJMElon/Mantap,
// Mantap → Machinery). Old links and bookmarks to #/app… are sent there.
function ToMantap({ to }) {
  const { pathname } = useLocation()
  const target = MANTAP_MACHINERY_URL + '#' + (to || pathname)
  useEffect(() => {
    window.location.replace(target)
  }, [target])
  return <FullSpinner label="Opening Mantap…" />
}

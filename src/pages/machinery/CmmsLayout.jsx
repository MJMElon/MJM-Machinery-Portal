import { Suspense, useEffect, useRef, useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom'
import { MachineProfileIcon, MachineRecordIcon, RenewalIcon, SettingsIcon, SupplierIcon, WorkManageIcon } from '../../components/AppIcons.jsx'
import { StatusDashboard } from '../../components/machinery/StatusDashboard.jsx'
import { EMBEDDED } from '../../components/Shell.jsx'
import { Spinner } from '../../components/ui.jsx'
import { canEditBenchmarks } from '../../lib/cmms.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { usePerms } from '../../lib/perms.js'

// The pages of Machinery Manage, in the order of the side tab. `sections`: the
// User Access sections whose "view" shows it (Renewal goes with Machinery Profile);
// `master`: super admins and Machinery Manage admins only.
const CMMS_PAGES = [
  { path: '/cmms/work', sections: ['work'], label: 'Maintenance Work Manage', Icon: WorkManageIcon },
  { path: '/cmms/machines', sections: ['machines'], label: 'Machinery Profile', Icon: MachineProfileIcon },
  { path: '/cmms/renewal', sections: ['machines'], label: 'Machinery Renewal', Icon: RenewalIcon },
  { path: '/cmms/suppliers', sections: ['suppliers'], label: 'Supplier Workshop List', Icon: SupplierIcon },
  { path: '/cmms/records', sections: ['records'], label: 'Machinery Record', Icon: MachineRecordIcon },
  { path: '/cmms/settings', master: true, label: 'Master Setting', Icon: SettingsIcon }
]

const PRELOAD = [
  () => import('./WorkManage.jsx'),
  () => import('./MachineryProfile.jsx'),
  () => import('./MachineryRenewal.jsx'),
  () => import('./SupplierList.jsx'),
  () => import('./MachineryRecord.jsx'),
  () => import('./MasterSetting.jsx')
]

// Machinery Manage: the status dashboard on top (on the pages of the side tab, not
// inside a case or a machine), and under it a side tab on the left (a row that scrolls
// sideways on phones and tablets) with the chosen page on the right. /cmms itself opens the
// first page the person may view: Maintenance Work Manage, for most people.
export default function CmmsLayout() {
  const { current, loaded } = useCompany()
  const perms = usePerms(current?.id)
  const [benchAdmin, setBenchAdmin] = useState(false) // admin of any company (the master lists are shared)
  useEffect(() => {
    canEditBenchmarks().then(setBenchAdmin)
  }, [])
  const path = useLocation().pathname.replace(/\/$/, '')
  // Fetch the code of every tab's page right away, so switching tabs is instant.
  useEffect(() => {
    const t = setTimeout(() => PRELOAD.forEach((load) => load().catch(() => {})), 600)
    return () => clearTimeout(t)
  }, [])

  if (!loaded || !perms.loaded)
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )

  const pages = CMMS_PAGES.filter((p) => (p.master ? benchAdmin || perms.adminOf('machinery') : p.sections.some((s) => perms.can(s, 'view'))))
  // /cmms, or a page this person may not view (e.g. after changing company)
  const notAllowed = CMMS_PAGES.some((p) => p.path === path && !p.master) && !pages.some((p) => p.path === path)
  if (path === '/cmms' || notAllowed) {
    if (pages.length) return <Navigate to={pages[0].path} replace />
    return <p className="mx-auto mt-10 max-w-md text-center text-sm text-slate-500">No Machinery Manage access yet. Ask your admin to give you access in CMMS 2 User Access.</p>
  }

  if (EMBEDDED || !pages.length) return <Outlet />
  // one fade per tab (not when going deeper inside a tab)
  const tabKey = CMMS_PAGES.find((p) => path === p.path || path.startsWith(p.path + '/'))?.path || 'page'
  return (
    <div>
      {CMMS_PAGES.some((p) => p.path === path) && perms.any(['work', 'machines']) && <StatusDashboard />}
      <div className="lg:flex lg:items-start lg:gap-6">
        <SideTab pages={pages} path={path} />
        {/* The page of the chosen tab, in a box that lines up with the side tab. The box keeps
            a full screen of height, so the page does not jump while the next tab loads; the
            tab's page fades in. */}
        <div className="panel-3d min-h-[calc(100dvh-7rem)] min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <Suspense fallback={<TabLoading />}>
            <div key={tabKey} className="tab-in">
              <Outlet />
            </div>
          </Suspense>
        </div>
      </div>
    </div>
  )
}

function TabLoading() {
  return (
    <div className="flex justify-center py-16 text-brand">
      <Spinner className="h-7 w-7" />
    </div>
  )
}

function SideTab({ pages, path }) {
  // Phones: keep the open page's tab in sight (only the row scrolls, not the page)
  const row = useRef(null)
  useEffect(() => {
    const tab = row.current?.querySelector('[aria-current="page"]')
    if (tab) row.current.scrollLeft = tab.offsetLeft - (row.current.clientWidth - tab.offsetWidth) / 2
  }, [path])
  return (
    <nav
      ref={row}
      aria-label="Machinery Manage pages"
      className="relative mb-5 flex gap-1.5 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm print:hidden lg:sticky lg:top-[100px] lg:mb-0 lg:w-60 lg:shrink-0 lg:flex-col lg:p-2"
    >
      {pages.map((p) => (
        <NavLink
          key={p.path}
          to={p.path}
          className={({ isActive }) =>
            `flex min-h-11 shrink-0 items-center gap-2.5 rounded-xl px-3 py-1.5 text-sm font-semibold leading-tight focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
              isActive ? 'bg-brand-light text-brand-dark' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`
          }
        >
          <p.Icon className="h-8 w-8 shrink-0" />
          <span className="whitespace-nowrap lg:whitespace-normal">{p.label}</span>
        </NavLink>
      ))}
    </nav>
  )
}

import { useEffect, useRef } from 'react'
import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom'
import { MachineProfileIcon, MachineRecordIcon, RenewalIcon, SupplierIcon, WorkManageIcon } from '../../components/AppIcons.jsx'
import { EMBEDDED } from '../../components/Shell.jsx'
import { Spinner } from '../../components/ui.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { usePerms } from '../../lib/perms.js'

// The pages of Machinery Manage, in the order of the side tab. `section`: the
// User Access section whose "view" shows it (Renewal goes with Machinery Profile).
const CMMS_PAGES = [
  { path: '/cmms/work', section: 'work', label: 'Maintenance Work Manage', Icon: WorkManageIcon },
  { path: '/cmms/machines', section: 'machines', label: 'Machinery Profile', Icon: MachineProfileIcon },
  { path: '/cmms/renewal', section: 'machines', label: 'Machinery Renewal', Icon: RenewalIcon },
  { path: '/cmms/suppliers', section: 'suppliers', label: 'Supplier Workshop List', Icon: SupplierIcon },
  { path: '/cmms/records', section: 'records', label: 'Machinery Record', Icon: MachineRecordIcon }
]

// Machinery Manage: a side tab on the left (a row that scrolls sideways on
// phones and tablets) and the chosen page on the right. /cmms itself opens the
// first page the person may view: Maintenance Work Manage, for most people.
export default function CmmsLayout() {
  const { current, loaded } = useCompany()
  const perms = usePerms(current?.id)
  const path = useLocation().pathname.replace(/\/$/, '')

  if (!loaded || !perms.loaded)
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )

  const pages = CMMS_PAGES.filter((p) => perms.can(p.section, 'view'))
  // /cmms, or a page this person may not view (e.g. after changing company)
  const notAllowed = CMMS_PAGES.some((p) => p.path === path) && !pages.some((p) => p.path === path)
  if (path === '/cmms' || notAllowed) {
    if (pages.length) return <Navigate to={pages[0].path} replace />
    return <p className="mx-auto mt-10 max-w-md text-center text-sm text-slate-500">No Machinery Manage access yet. Ask your admin to give you access in CMMS 2 User Access.</p>
  }

  if (EMBEDDED || !pages.length) return <Outlet />
  return (
    <div className="lg:flex lg:items-start lg:gap-6">
      <SideTab pages={pages} path={path} />
      <div className="min-w-0 flex-1">
        <Outlet />
      </div>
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

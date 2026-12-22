import { Suspense, useEffect, useRef, useState } from 'react'
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom'
import { MachineProfileIcon, MachineRecordIcon, RenewalIcon, SettingsIcon, SupplierIcon, WorkManageIcon } from '../../components/AppIcons.jsx'
import { StatusDashboard } from '../../components/machinery/StatusDashboard.jsx'
import { IconChevron } from '../../components/icons.jsx'
import { EMBEDDED } from '../../components/Shell.jsx'
import { Spinner } from '../../components/ui.jsx'
import { canEditBenchmarks } from '../../lib/cmms.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { usePerms } from '../../lib/perms.js'

// The pages of Machinery Manage, in the order of the side tab. `sections`: the
// User Access sections whose "view" shows it (Renewal goes with Machinery Profile);
// `master`: super admins and Machinery Manage admins only.
const CMMS_PAGES = [
  { path: '/cmms/work', sections: ['work'], label: 'Repair & Maintenance Work Manage', Icon: WorkManageIcon },
  { path: '/cmms/machines', sections: ['machines'], label: 'Machinery Profile', Icon: MachineProfileIcon },
  { path: '/cmms/suppliers', sections: ['suppliers'], label: 'Supplier / Workshop Profile List', Icon: SupplierIcon },
  { path: '/cmms/renewal', sections: ['machines'], label: 'Machinery Renewal', Icon: RenewalIcon },
  { path: '/cmms/records', sections: ['records'], label: 'Monthly Record', Icon: MachineRecordIcon },
  { path: '/cmms/settings', master: true, label: 'Master Setting', Icon: SettingsIcon }
]

// The side tab, top to bottom. An entry with `items` opens out to show them when clicked.
// `to` = path (+ query); `match` tells the two Monthly Record pages apart (same path).
const NAV = [
  { to: '/cmms/work', label: 'Repair & Maintenance Work Manage', Icon: WorkManageIcon },
  {
    key: 'profile',
    label: 'Profile Manage',
    Icon: MachineProfileIcon,
    items: [
      { to: '/cmms/machines', label: 'Machinery Profile' },
      { to: '/cmms/suppliers', label: 'Supplier / Workshop Profile List' }
    ]
  },
  { to: '/cmms/renewal', label: 'Machinery Renewal', Icon: RenewalIcon },
  {
    key: 'monthly',
    label: 'Monthly Record',
    Icon: MachineRecordIcon,
    items: [
      { to: '/cmms/records', label: 'SMU Record', match: (q) => q.get('tab') !== 'dipping' },
      { to: '/cmms/records?tab=dipping', label: 'Diesel Tank Dipping Record', match: (q) => q.get('tab') === 'dipping' }
    ]
  },
  { to: '/cmms/settings', label: 'Master Setting', Icon: SettingsIcon }
]
const pathOf = (to) => to.split('?')[0]

const PRELOAD = [
  () => import('./WorkManage.jsx'),
  () => import('./MachineryProfile.jsx'),
  () => import('./MachineryRenewal.jsx'),
  () => import('./SupplierList.jsx'),
  () => import('./MachineryRecord.jsx'),
  () => import('./MasterSetting.jsx')
]

// Machinery Manage: the status dashboard on top of every page (also inside a case or
// a machine, so nothing jumps away), and under it a side tab on the left (a row that scrolls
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
      {perms.any(['work', 'machines']) && <StatusDashboard />}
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
  const search = useLocation().search
  const q = new URLSearchParams(search)
  const allowed = (i) => pages.some((p) => p.path === pathOf(i.to))
  const isActive = (i) => (path === pathOf(i.to) || path.startsWith(pathOf(i.to) + '/')) && (!i.match || i.match(q))
  const nav = NAV.map((n) => (n.items ? { ...n, items: n.items.filter(allowed) } : n)).filter((n) => (n.items ? n.items.length : allowed(n)))
  const [open, setOpen] = useState({})
  // the group of the open page is always opened out
  const activeGroup = nav.find((n) => n.items?.some(isActive))?.key
  useEffect(() => {
    if (activeGroup) setOpen((o) => (o[activeGroup] ? o : { ...o, [activeGroup]: true }))
  }, [activeGroup])
  // Phones: keep the open page's tab in sight (only the row scrolls, not the page)
  const row = useRef(null)
  useEffect(() => {
    const tab = row.current?.querySelector('[aria-current="page"]')
    if (tab) row.current.scrollLeft = tab.offsetLeft - (row.current.clientWidth - tab.offsetWidth) / 2
  }, [path, search])
  const base = 'flex min-h-11 shrink-0 items-center gap-2.5 rounded-xl px-3 py-1.5 text-left text-sm font-semibold leading-tight focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40'
  const tone = (on) => (on ? 'bg-brand-light text-brand-dark' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900')
  return (
    <nav
      ref={row}
      aria-label="Machinery Manage pages"
      className="relative mb-5 flex gap-1.5 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm print:hidden lg:sticky lg:top-[100px] lg:mb-0 lg:w-[16.5rem] lg:shrink-0 lg:flex-col lg:p-2"
    >
      {nav.map((n) =>
        n.items ? (
          <div key={n.key} className="flex shrink-0 gap-1.5 lg:flex-col">
            <button type="button" aria-expanded={Boolean(open[n.key])} onClick={() => setOpen((o) => ({ ...o, [n.key]: !o[n.key] }))} className={`${base} ${tone(false)} ${n.key === activeGroup ? 'text-slate-900' : ''}`}>
              <n.Icon className="h-8 w-8 shrink-0" />
              <span className="flex-1 whitespace-nowrap lg:whitespace-normal">{n.label}</span>
              <IconChevron width={16} height={16} className={`shrink-0 text-slate-500 transition-transform duration-200 ${open[n.key] ? 'rotate-90' : ''}`} />
            </button>
            {open[n.key] && (
              <div className="tab-in flex shrink-0 gap-1.5 lg:ml-[1.65rem] lg:flex-col lg:gap-1 lg:border-l-2 lg:border-slate-200 lg:pl-2">
                {n.items.map((i) => (
                  <Link key={i.to} to={i.to} aria-current={isActive(i) ? 'page' : undefined} className={`${base} ${tone(isActive(i))}`}>
                    <span className="whitespace-nowrap lg:whitespace-normal">{i.label}</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        ) : (
          <Link key={n.to} to={n.to} aria-current={isActive(n) ? 'page' : undefined} className={`${base} ${tone(isActive(n))}`}>
            <n.Icon className="h-8 w-8 shrink-0" />
            <span className="whitespace-nowrap lg:whitespace-normal">{n.label}</span>
          </Link>
        )
      )}
    </nav>
  )
}

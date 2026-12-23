import { Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext.jsx'
import { CompanyProvider, useCompany } from '../lib/CompanyContext.jsx'
import { INTRANET_URL } from '../lib/supabase.js'
import { IconCheck, IconLogout } from './icons.jsx'
import BackButton from './BackButton.jsx'
import { WindowsProvider } from './Windows.jsx'
import Mascots from './Mascots.jsx'
import { Spinner } from './ui.jsx'
import { FuelBell } from './diesel/TaskBar.jsx'

// Shown while a page's code is fetched (pages load when first opened).
function PageLoading() {
  return (
    <div className="flex justify-center py-16 text-brand">
      <Spinner className="h-7 w-7" />
    </div>
  )
}

// Page side padding, shared by the top bar and the content so they line up.
const GUTTER = 'px-5 sm:px-10 lg:px-16 xl:px-20'
// Inner pages (modules) use the width more fully: MJM sits closer to the left edge.
const INNER = 'px-4 sm:px-5 lg:px-6'

// Laptop-first layout. On the main page the MJM title is big and centred; on
// every other page MJM moves to the left and the page title sits in the middle.
// True when this page runs inside a module window (an iframe on a desktop
// page): then there is no top bar, the window's title bar takes its place.
export const EMBEDDED = window.self !== window.top

export function Shell() {
  const { pathname } = useLocation()
  const title = pageTitle(pathname)
  const gutter = title ? INNER : GUTTER
  if (EMBEDDED)
    return (
      <CompanyProvider>
        <main className="min-h-[100dvh] w-full px-4 pb-8 pt-4 sm:px-5">
          <Suspense fallback={<PageLoading />}>
            <Outlet />
          </Suspense>
        </main>
      </CompanyProvider>
    )
  return (
    <CompanyProvider>
      <WindowsProvider>
        <div className="flex min-h-[100dvh] w-full flex-col">
          <TopBar title={title} gutter={gutter} />
          <main className={`w-full flex-1 pb-20 pt-6 sm:pt-8 ${gutter}`}>
            <Suspense fallback={<PageLoading />}>
              <Outlet />
            </Suspense>
          </main>
        </div>
        <Mascots />
      </WindowsProvider>
    </CompanyProvider>
  )
}

// Centre title of the top bar for each page ('' = main page).
function pageTitle(path) {
  if (path === '/') return ''
  if (path.startsWith('/suppliers')) return 'Supplier List'
  if (path.startsWith('/cmms/work')) return 'Maintenance Work Manage'
  if (path.startsWith('/cmms/settings')) return 'Master Setting'
  if (path.startsWith('/cmms/machines')) return 'Machinery Profile'
  if (path.startsWith('/cmms')) return 'Machinery Manage'
  if (path.startsWith('/diesel/claims/review')) return 'All Claims Manage'
  if (path.startsWith('/diesel/claims')) return 'Fuel Claims'
  if (path.startsWith('/diesel/records')) return 'Estate Fuel Record'
  if (path.startsWith('/diesel/usage')) return 'Reports'
  if (path.startsWith('/diesel/cards')) return 'Fleet Card Manage'
  if (path.startsWith('/diesel/report')) return 'Reports'
  if (path.startsWith('/diesel/users')) return 'User setting'
  if (path.startsWith('/diesel/settings')) return 'System setting'
  if (path.startsWith('/diesel')) return 'Fuel Manage'
  if (/^\/machtrek\/(listing|records)/.test(path)) return 'Machinery Work Done Record'
  if (path.startsWith('/machtrek')) return 'MachTrek'
  if (path.startsWith('/piece-rates')) return 'Machinery Piece Rate'
  if (path.startsWith('/settings/worker')) return 'CMMS Worker Portal · System setting'
  if (path.startsWith('/worker-cmms')) return 'CMMS Worker Portal'
  if (path.startsWith('/settings/users')) return 'CMMS 2 user access'
  if (path.startsWith('/settings')) return 'Settings'
  return ''
}

// Top bar.
// Main page: "Back to MJM Intranet" button + company switcher (left), "CMMS 2" (centre), user tools (right).
// Inner pages: the same back button + company switcher (left), "CMMS 2" above the section name (centre).
// Back to the Intranet with the company in use, so its Business boxes switch
// to the same company (the Intranet reads gw_company on its home page).
function intranetUrl(company) {
  if (!company) return INTRANET_URL
  try {
    const u = new URL(INTRANET_URL)
    u.searchParams.set('gw_company', company.code || company.name)
    u.searchParams.set('gw_company_name', company.name)
    if (company.short_name) u.searchParams.set('gw_company_short', company.short_name)
    return u.toString()
  } catch {
    return INTRANET_URL
  }
}

// Module main pages, and the pages of Machinery Manage's side tab: their back goes to the CMMS 2 main page.
const MODULE_ROOTS = ['/machtrek', '/cmms', '/cmms/work', '/cmms/machines', '/cmms/renewal', '/suppliers', '/cmms/records', '/cmms/settings', '/diesel', '/settings', '/worker-cmms']

function TopBar({ title, gutter }) {
  const { user, logout, isSuperAdmin } = useAuth()
  const { current } = useCompany()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const home = !title
  const moduleRoot = MODULE_ROOTS.includes(pathname.replace(/\/$/, ''))
  const path = pathname.replace(/\/$/, '')
  // Fuel Manage (no module windows): its main page goes back to MJM Intranet, each module page
  // (Fuel Claims, Reports, …) back to the Fuel Manage main page
  const fuelHome = path === '/diesel'
  const fuelModule = /^\/diesel\/(claims|records|usage|cards|users|report)(\/review)?$/.test(path)
  const toIntranet = home || fuelHome
  // pages opened from the CMMS 2 main page go back to it
  const homeModule = path === '/settings/users'
  const workerModule = path === '/settings/worker'
  const inTrek = /^\/machtrek\/.+/.test(path) && title !== 'MachTrek'
  // MachTrek's modules go back to the MachTrek main page
  const trekModule = /^\/machtrek\/(listing|records|payroll|dashboard|users|settings)$/.test(path)
  return (
    <header className="pt-safe sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur print:hidden">
      <div
        className={`grid grid-cols-[1fr_auto_1fr] items-center gap-3 ${gutter} ${home ? 'h-20 sm:h-24' : 'h-16 sm:h-[76px]'}`}
      >
        {/* Left: back to the Intranet (every page, so it is still there when a module window is expanded) + the company switcher */}
        <div className="flex min-w-0 items-center gap-3">
          {toIntranet ? (
            <BackButton href={intranetUrl(current)} label="Back to MJM Intranet" top />
          ) : fuelModule ? (
            <BackButton to="/diesel" label="Back to Fuel Manage" />
          ) : trekModule ? (
            <BackButton to="/machtrek" label="Back to MachTrek" />
          ) : workerModule ? (
            <BackButton to="/worker-cmms" label="Back to CMMS Worker Portal" />
          ) : moduleRoot || homeModule ? (
            <BackButton to="/" label="Back to CMMS main page" />
          ) : (
            <BackButton onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))} label="Back" />
          )}
          <div className="hidden min-w-0 sm:block">
            <CompanySwitcher />
          </div>
        </div>

        {/* Centre: CMMS 2, with the section name under it on inner pages */}
        <Link to="/" className="flex flex-col items-center text-center" aria-label="CMMS 2 main page">
          {home ? (
            <span className="font-display text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">CMMS 2</span>
          ) : (
            <>
              <span className={`font-display text-[11px] font-bold uppercase tracking-[0.3em] text-slate-400 sm:text-xs ${inTrek ? 'leading-none' : ''}`}>CMMS 2</span>
              {/* a page inside MachTrek: CMMS 2 / MachTrek / the page */}
              {inTrek && <span className="mt-1 font-display text-[11px] font-bold uppercase leading-none tracking-[0.3em] text-slate-500 sm:text-xs">MachTrek</span>}
              <h1 className={`max-w-[40vw] truncate font-display font-extrabold tracking-tight text-slate-900 sm:max-w-none ${inTrek ? 'mt-0.5 text-base leading-tight sm:text-[22px]' : 'text-lg sm:text-[26px]'}`}>
                {title}
              </h1>
            </>
          )}
        </Link>

        <div className="flex min-w-0 items-center justify-end gap-1.5 sm:gap-2">
          {/* Fuel Manage pages: the reminder bell */}
          {path.startsWith('/diesel') && current && <FuelBell company={current} />}
          <span className="mx-1 hidden max-w-[220px] truncate text-sm text-slate-500 lg:block">{user?.email}</span>
          <button
            onClick={logout}
            className="flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 active:bg-slate-200"
            aria-label="Log out"
            title={user?.email ? `Log out ${user.email}` : 'Log out'}
          >
            <IconLogout width={19} height={19} />
            <span className="hidden lg:inline">Log out</span>
          </button>
        </div>
      </div>
      {/* Phones: the company switcher gets its own row */}
      <div className={`border-t border-slate-100 py-2 sm:hidden ${gutter}`}>
        <CompanySwitcher wide />
      </div>
    </header>
  )
}

// "<company> · <business> ▾" — picks the company every module works on.
// The list is sorted by company code (smallest first); the user can drag rows
// to their own order, remembered in this browser.
function CompanySwitcher({ wide = false }) {
  const { companies, current, select } = useCompany()
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const listRef = useRef(null) // the list floats on top of the page (above the module windows)
  const [pos, setPos] = useState(null)
  const storageKey = `portal.companyOrder.${user?.id || 'anon'}`
  const [order, setOrder] = useState(() => readOrder(storageKey))
  const [dragId, setDragId] = useState(null)
  const [overId, setOverId] = useState(null)

  useEffect(() => {
    if (!open) return
    const close = (e) => ref.current && !ref.current.contains(e.target) && !listRef.current?.contains(e.target) && setOpen(false)
    // where the button is: the list opens right under it
    const place = () => {
      const r = ref.current?.getBoundingClientRect()
      if (r) setPos({ left: r.left, top: r.bottom + 8, width: Math.min(384, window.innerWidth - r.left - 16) })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    // A click inside a module window (an iframe) only blurs this page: close then too.
    const blur = () => setOpen(false)
    document.addEventListener('mousedown', close)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('mousedown', close)
      window.removeEventListener('blur', blur)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  if (!current) return null
  const active = companies.filter((c) => c.is_active !== false)
  const byCode = [...active].sort((a, b) => (a.code || '\uffff').localeCompare(b.code || '\uffff') || a.name.localeCompare(b.name))
  const list = [...byCode].sort((a, b) => rankOf(order, byCode, a.id) - rankOf(order, byCode, b.id))

  function drop(targetId) {
    if (!dragId || dragId === targetId) return
    const ids = list.map((c) => c.id)
    ids.splice(ids.indexOf(targetId), 0, ids.splice(ids.indexOf(dragId), 1)[0])
    setOrder(ids)
    try {
      localStorage.setItem(storageKey, JSON.stringify(ids))
    } catch {
      // ignore
    }
  }

  return (
    <div className={`relative min-w-0 ${wide ? 'w-full' : ''}`} ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className={`flex h-9 min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-white pl-3 pr-2 text-[13px] font-semibold text-slate-800 hover:border-brand/50 ${wide ? 'w-full' : 'max-w-[320px]'}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Change company"
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
        <span className="min-w-0 flex-1 truncate text-left">{current.name}</span>
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-slate-400" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && pos && createPortal(
        <div
          ref={listRef}
          role="listbox"
          style={{ position: 'fixed', left: pos.left, top: pos.top, width: pos.width, zIndex: 1000 }}
          className="max-h-[70vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white py-1.5 shadow-xl shadow-slate-300/40"
        >
          {list.map((c) => (
            <button
              key={c.id}
              role="option"
              aria-selected={c.id === current.id}
              draggable
              onDragStart={(e) => {
                setDragId(c.id)
                e.dataTransfer.effectAllowed = 'move'
              }}
              onDragOver={(e) => {
                e.preventDefault()
                setOverId(c.id)
              }}
              onDragLeave={() => setOverId(null)}
              onDrop={(e) => {
                e.preventDefault()
                drop(c.id)
                setDragId(null)
                setOverId(null)
              }}
              onDragEnd={() => {
                setDragId(null)
                setOverId(null)
              }}
              onClick={() => {
                select(c.id)
                setOpen(false)
              }}
              className={`flex w-full cursor-grab items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-slate-50 active:cursor-grabbing ${
                overId === c.id && dragId && dragId !== c.id ? 'border-t-2 border-brand' : ''
              } ${dragId === c.id ? 'opacity-50' : ''}`}
            >
              <span className="text-slate-300" aria-hidden="true">⋮⋮</span>
              <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{c.name}</span>
              {c.id === current.id && <IconCheck width={18} height={18} className="shrink-0 text-brand" />}
            </button>
          ))}
        </div>,
        document.body
      )}
    </div>
  )
}

const rankOf = (order, base, id) => {
  const i = order.indexOf(id)
  return i >= 0 ? i : order.length + base.findIndex((c) => c.id === id)
}

function readOrder(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

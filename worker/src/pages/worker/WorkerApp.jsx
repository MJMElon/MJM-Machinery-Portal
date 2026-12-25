import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Badge, Spinner } from '../../components/ui.jsx'
import { IconBack, IconClock, IconFuel, IconPin, IconWarning, IconWrench } from '../../components/icons.jsx'
import { CompanyProvider, useCompany } from '../../lib/CompanyContext.jsx'
import { useAuth } from '../../auth/AuthContext.jsx'
import { usePerms } from '../../lib/perms.js'
import { caseNo, caseSummary, isRequest } from '../../lib/cases.js'
import { listLatestUpdates, listMachines, pickableMachine, listMyCases, listMyPendingRequests, listOpenCasesHere, listClosedCasesHere } from '../../lib/cmms.js'
import { inSystem, listLocations } from '../../lib/companies.js'
import { SITE_LOCATION_EVENT, SITE_LOCATION_KEY, myStatus } from '../machinery/RepairMobile.jsx'
import { WorkerPrefs, usePrefs, useT } from './prefs.jsx'
import { useSystem } from '../../lib/system.js'
import OutboxBar from '../../components/OutboxBar.jsx'

// Worker CMMS (/app): what site workers use on a phone. It lives in CMMS 2
// (worker/); Mantap, Nursery and other systems link to it with ?from=<key>, and
// see only the modules CMMS 2 → Worker CMMS setting opens for them. Modules:
//   /app/fuel     Diesel Usage Record            the diesel-taken form
//   /app/service  Machine Service & Maintenance  request service & repair,
//                                                in house service & repair
// The "Mobile view" buttons of the office pages open their own module directly.
// The header has the language (English / Bahasa Melayu) and bright / dark mode;
// both are remembered on the phone (prefs.jsx).

const shortDay = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

export function WorkerShell() {
  return (
    <WorkerPrefs>
      <CompanyProvider>
        <Frame />
      </CompanyProvider>
    </WorkerPrefs>
  )
}

// `wk-dark` switches the whole app to dark colours (see index.css).
function Frame() {
  const { theme } = usePrefs()
  return (
    <div className={`wk flex min-h-[100dvh] w-full flex-col ${theme === 'dark' ? 'wk-dark' : ''}`}>
      <WorkerBar />
      <OutboxBar />
      <PageHead />
      <main className="w-full flex-1 px-4 pb-10 pt-5">
        <Outlet />
      </main>
    </div>
  )
}

const LOC_EVENT = SITE_LOCATION_EVENT

// The page title with "‹" (back) beside it, under the bar, as on the Stock and Rainfall screens.
// The first screen goes back to the home page of the system it was opened from. The repair forms have their own.
function PageHead() {
  const t = useT()
  const system = useSystem()
  const { pathname, search } = useLocation()
  const path = pathname.replace(/\/$/, '')
  const type = new URLSearchParams(search).get('type')
  const fuelHistory = path === '/app/fuel' && new URLSearchParams(search).get('view') === 'history'
  const head =
    path === '/app' ? [t('Machinery'), null]
    : path === '/app/fuel' ? (fuelHistory ? [t('Diesel history'), '/app/fuel'] : [t('Diesel Usage Record'), '/app'])
    : path === '/app/service' ? [t('Machine Service & Maintenance'), '/app']
    : path === '/app/service/history' ? [t('Service & repair history'), '/app/service']
    : path.startsWith('/app/request/') ? [t('Your request'), '/app/service']
    : path.startsWith('/machtrek') ? ['MachTrek', '/app']
    : path === '/app/breakdown' ? [type ? t(type) : t('Machinery breakdown'), type ? '/app/breakdown' : null]
    : null
  if (!head) return null
  // History (Diesel records, closed service & repair cases): a clear blue button on the right of the title
  const historyTo = path === '/app/service' ? '/app/service/history' : path === '/app/fuel' && !fuelHistory ? '/app/fuel?view=history' : null
  const right = historyTo ? (
    <Link
      to={historyTo}
      className="absolute right-3 top-1/2 flex h-11 w-14 -translate-y-1/2 flex-col items-center justify-center gap-0.5 rounded-xl bg-brand text-white shadow-sm active:bg-brand-dark"
      aria-label={t('History')}
    >
      <IconClock width={20} height={20} />
      <span className="text-[11px] font-bold leading-none">{t('History')}</span>
    </Link>
  ) : null
  const cls = 'absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center text-[28px] leading-none text-slate-700'
  return (
    <div className={`relative flex min-h-[56px] items-center justify-center border-b border-slate-200 bg-white py-3 ${right ? 'px-[4.5rem]' : 'px-14'}`}>
      {head[1] ? (
        <Link to={head[1]} className={cls} aria-label={t('Back')}>‹</Link>
      ) : (
        <a href={system.homeUrl} className={cls} aria-label={t('Back')}>‹</a>
      )}
      <h1 className="text-center text-[17px] font-extrabold leading-tight text-slate-900">{head[0]}</h1>
      {right}
    </div>
  )
}

function WorkerBar() {
  const w = useWorker()
  const system = useSystem()
  const [drawer, setDrawer] = useState(false)
  const { user, logout } = useAuth()
  const { lang, theme, t, setLang, setTheme } = usePrefs()
  const { pathname } = useLocation()
  const [menu, setMenu] = useState(false)
  const btn = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white active:bg-white/20'
  const dark = theme === 'dark'
  const initial = ((user?.fullName || user?.email || '?').trim()[0] || '?').toUpperCase()
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(false)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [menu])
  const item = 'block w-full rounded-lg px-3 py-2.5 text-left text-sm text-slate-800 hover:bg-slate-100'
  const dlabel = 'block px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500'
  const dpick = 'mt-0.5 block h-[46px] w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-semibold text-slate-900'
  return (
    <>
    <header className="mantap-bar pt-safe sticky top-0 z-20 text-white">
      <div className="mx-auto grid h-16 max-w-md grid-cols-[1fr_auto_1fr] items-center px-3">
        <div className="flex items-center">
          <button onClick={() => setDrawer(true)} className={`${btn} text-[22px] leading-none`} aria-label={t('Menu')} title={t('Menu')}>
            ☰
          </button>
        </div>
        <Link to="/app" className="text-center leading-tight">
          <span className="block text-[26px] font-black tracking-[0.16em] [text-shadow:0_2px_8px_rgba(15,60,110,.35)]">{system.title}</span>
        </Link>
        <div className="relative justify-self-end">
          <button
            onClick={(e) => { e.stopPropagation(); setMenu((v) => !v) }}
            className="grid h-[34px] w-[34px] place-items-center rounded-full border border-white/50 bg-white/20 text-sm font-bold text-white"
            aria-label={user?.fullName || user?.email || ''}
            title={user?.fullName || user?.email || ''}
          >
            {initial}
          </button>
          {menu && (
            <div className="wk-menu absolute right-0 top-[42px] z-30 min-w-[210px] rounded-xl bg-white p-1.5 shadow-[0_16px_40px_rgba(15,23,42,.22)]" onClick={(e) => e.stopPropagation()}>
              <div className="mb-1 flex items-center justify-between gap-3 border-b border-slate-200 px-3 pb-2.5 pt-2 text-sm text-slate-800">
                <span>{t('Language')}</span>
                <span className="inline-flex overflow-hidden rounded-lg border border-slate-200">
                  {[['en', 'EN'], ['ms', 'BM']].map(([l, label]) => (
                    <button key={l} onClick={() => setLang(l)} className={`px-3 py-1 text-xs font-bold ${lang === l ? 'bg-[#2b7bc4] text-white' : 'text-slate-500'}`}>
                      {label}
                    </button>
                  ))}
                </span>
              </div>
              <button className={item} onClick={() => { setMenu(false); setTheme(dark ? 'light' : 'dark') }} aria-pressed={dark}>
                {t(dark ? 'Bright mode' : 'Dark mode')}
              </button>
              <button className={item} onClick={() => { setMenu(false); logout() }}>
                {t('Log out')}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
    {/* ☰ menu: home (of the system it was opened from), company, location */}
      <div className={`fixed inset-0 z-40 bg-slate-900/40 transition-opacity ${drawer ? 'opacity-100' : 'pointer-events-none opacity-0'}`} onClick={() => setDrawer(false)} />
      <aside className={`wk-drawer pt-safe fixed bottom-0 left-0 top-0 z-50 w-[min(82vw,320px)] overflow-auto bg-white text-slate-900 shadow-[0_0_40px_rgba(15,23,42,.25)] transition-transform duration-200 ${drawer ? '' : '-translate-x-full'}`} aria-hidden={!drawer}>
        <div className="flex items-center justify-between py-3 pl-4 pr-2 text-lg font-extrabold tracking-[0.12em]">
          {system.title}
          <button onClick={() => setDrawer(false)} className="h-9 w-9 text-lg text-slate-900" aria-label={t('Close')}>
            ✕
          </button>
        </div>
        <div className="border-t border-slate-200 px-2.5 py-2">
          <a href={system.homeUrl} className="block rounded-xl px-3 py-2.5 text-[15px] text-slate-900 hover:bg-slate-100">
            🏠 {t('Home')}
          </a>
        </div>
        {w.current && (
          <label className="block border-t border-slate-200 px-2.5 pb-3.5 pt-2">
            <span className={dlabel}>{t('Company')}</span>
            {w.choices.length > 1 ? (
              <select value={w.current.id} onChange={(e) => { w.select(e.target.value); setDrawer(false) }} className={dpick}>
                {w.choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="block px-2 py-1 text-base font-bold">{w.current.name}</span>
            )}
          </label>
        )}
        {w.locations.length > 0 && (
          <label className="block border-t border-slate-200 px-2.5 pb-3.5 pt-2">
            <span className={dlabel}>{t('Location')}</span>
            <select value={w.loc} onChange={(e) => { w.pickLocation(e.target.value); setDrawer(false) }} className={dpick}>
              <option value="">{t('All locations')}</option>
              {w.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </aside>
    </>
  )
}

/** Fuel form: the company and the person's Fuel rights, as the Fuel Manage pages get them. */
export function WorkerFuel() {
  const t = useT()
  const { current, loaded } = useCompany()
  const access = usePerms(current?.diesel_enabled ? current.id : null)
  if (!loaded || !access.loaded) return <Loading />
  if (!current?.diesel_enabled) return <Notice title={t('Not available')} body={t('Fuel Manage is not enabled for this company.')} />
  return <Outlet context={{ company: current, access }} />
}

// The person's company, site and rights, shared by the start screen and the service module.
function useWorker() {
  const { current, active, select, loaded } = useCompany()
  const { user } = useAuth()
  const perms = usePerms(current?.id)
  const [locations, setLocations] = useState([])
  const [loc, setLoc] = useState(() => {
    try {
      return localStorage.getItem(SITE_LOCATION_KEY) || ''
    } catch {
      return ''
    }
  })
  useEffect(() => {
    if (!current) return
    let active = true
    listLocations(current.id)
      .catch(() => [])
      .then((l) => {
        if (!active) return
        setLocations(l)
        setLoc((v) => (v && !l.some((x) => x.id === v) ? '' : v))
      })
    return () => {
      active = false
    }
  }, [current])
  // The location is picked in the ☰ menu of the bar; every screen follows it.
  useEffect(() => {
    const on = (e) => setLoc(e.detail || '')
    window.addEventListener(LOC_EVENT, on)
    return () => window.removeEventListener(LOC_EVENT, on)
  }, [])
  function pickLocation(v) {
    setLoc(v)
    try {
      localStorage.setItem(SITE_LOCATION_KEY, v)
    } catch {
      // private mode: just not remembered
    }
    window.dispatchEvent(new CustomEvent(LOC_EVENT, { detail: v }))
  }
  // Companies that have at least one of the two modules.
  const choices = useMemo(() => active.filter((c) => c.cmms_enabled || c.diesel_enabled), [active]) // of this system's businesses
  return {
    current,
    choices,
    select,
    user,
    locations,
    loc,
    pickLocation,
    ready: loaded && perms.loaded,
    // Not given Worker CMMS in CMMS 2 User Access (for this company)
    noAccess: Boolean(perms.worker && !perms.worker.access),
    canFuel: Boolean(current?.diesel_enabled) && perms.can('fuel_record', 'add'),
    canService: Boolean(current?.cmms_enabled) && perms.can('work', 'add'),
    // MachTrek: 'operator' / 'siteadmin' / 'both' (the system's own user setting), '' = not given
    machtrek: current?.cmms_enabled ? perms.worker?.machtrek || '' : ''
  }
}

// Start screen: the two modules. One the person has no rights for is greyed out.
export function WorkerHome() {
  const t = useT()
  const w = useWorker()
  const system = useSystem()
  const navigate = useNavigate()
  // A module this system may not open (CMMS 2 → Worker CMMS setting) is not shown at all.
  const fuel = system.allowed('fuel')
  const service = system.allowed('service')
  const machtrek = system.allowed('machtrek')
  const pending = usePendingRequests(w.canService && service ? w.current : null, w.user)
  if (!w.ready || !system.loaded) return <Loading />
  if (!w.current) return <Notice title={t('No company')} body={t('No company is set up for this app yet. Ask the office.')} />
  if (w.noAccess) return <Notice title={t('No access')} body={t('Worker CMMS is not open for you in {company}. Ask the office to tick Worker CMMS for you in CMMS 2 User Access.', { company: w.current.name })} />
  if (!fuel && !service && !machtrek) return <Notice title={t('Not available')} body={t('Nothing is open here for this system. Ask the office.')} />
  return (
    <div className="mx-auto max-w-md space-y-4">
      <PendingRequests pending={pending} />
      <div className="grid grid-cols-2 gap-3 pt-2">
        {fuel && <ModuleTile tone="green" Icon={IconFuel} title={t('Diesel Usage Record')} disabled={!w.canFuel} note={t('No access')} onClick={() => navigate('/app/fuel')} />}
        {service && <ModuleTile tone="blue" Icon={IconWrench} title={t('Machine Service & Maintenance')} disabled={!w.canService} note={t('No access')} badge={pending.length} onClick={() => navigate('/app/service')} />}
        {machtrek && <ModuleTile tone="amber" Icon={IconPin} title="MachTrek" disabled={!w.machtrek} note={t('No access')} onClick={() => navigate('/machtrek')} />}
      </div>
    </div>
  )
}

// Requests still pending: a reminder on the Machinery start screen, each with
// HQ's newest update; tap one for its status and to record the work done.
function PendingRequests({ pending }) {
  const t = useT()
  const navigate = useNavigate()
  const latest = useLatestUpdates(pending)
  if (!pending.length) return null
  return (
    <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-3">
      <p className="mb-2 flex items-center gap-2 text-base font-bold text-amber-900">
        <span className="flex h-7 min-w-7 items-center justify-center rounded-full bg-amber-500 px-2 text-sm text-white">{pending.length}</span>
        {t('Pending requests')}
      </p>
      <ul className="space-y-2">
        {pending.map((c) => {
          const s = myStatus(c)
          return (
            <li key={c.id}>
              <button onClick={() => navigate(`/app/request/${c.id}`)} className="block w-full rounded-xl bg-white p-3 text-left shadow-sm ring-1 ring-amber-200 active:bg-amber-100">
              <span className="flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block truncate text-base font-bold text-slate-900">
                    {c.urgent && <span className="mr-1.5 rounded bg-red-600 px-1.5 py-0.5 text-xs font-bold text-white">{t('Urgent')}</span>}
                    {caseNo(c)} · {c.machine_name || t('Machine')}
                  </span>
                  <span className="block truncate text-sm text-slate-600">
                    {c.case_type === 'service_request' ? t('Service request') : t('Repair request')} · {shortDay(c.opened_at)}
                  </span>
                </span>
                <Badge color={s.color} className="shrink-0 px-2.5 py-1 text-[13px] font-semibold">
                  {t(s.label)}
                </Badge>
              </span>
              <LatestUpdate a={latest.get(c.id)} />
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// Machinery breakdown (the daily update on the Mantap home page): choose the kind of
// machine by its picture, then the machine; that opens "Need a mechanic" for it, marked as stopped.
const KIND_ART = {
  Excavator: <><path d="M3 17h9v2.5H3z" /><path d="M5 17v-4h5l1 4" /><path d="M10 13l3-7 5 3" /><path d="M18 9l2 5-3 1-1-3" /></>,
  Tractor: <><circle cx="7" cy="16" r="4" /><circle cx="18" cy="17.5" r="2.5" /><path d="M11 16h4.5" /><path d="M7 12V6h5l1.5 5H19v4" /><path d="M16 11V8" /></>,
  Generator: <><rect x="3" y="7" width="18" height="11" rx="2" /><path d="M6 18v2M18 18v2" /><path d="M12.5 9.5 10 13h3.5L11 16.5" /><path d="M6 10.5h1.5M16.5 10.5H18" /></>,
  Lorry: <><path d="M2 7h11v9H2z" /><path d="M13 10h4l3 3v3h-7z" /><circle cx="6" cy="17.5" r="2" /><circle cx="16.5" cy="17.5" r="2" /></>,
  Car: <><path d="M3 16v-3l2-5h14l2 5v3" /><path d="M3 13h18" /><circle cx="7" cy="16.5" r="2" /><circle cx="17" cy="16.5" r="2" /></>,
  Loader: <><circle cx="8" cy="17" r="3" /><circle cx="18" cy="17" r="3" /><path d="M6 14V8h6l2 6" /><path d="M14 12l5-4 2 5-3 1" /></>,
  Other: <><circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" /></>
}
const KIND_OF = { Excavator: 'Excavator', Backhoe: 'Excavator', Tractor: 'Tractor', Generator: 'Generator', Compressor: 'Generator', Lorry: 'Lorry', Bus: 'Lorry', Van: 'Lorry', 'Light vehicle': 'Car', Pickup: 'Car', 'Wheel loader': 'Loader', Bulldozer: 'Loader', Forklift: 'Loader', Crane: 'Excavator' }
const KIND_ORDER = ['Excavator', 'Tractor', 'Generator']
const KindIcon = ({ type, size = 40 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    {KIND_ART[KIND_OF[type] || 'Other']}
  </svg>
)
const typeOf = (m) => (m.machine_type || '').trim() || 'Other'

export function WorkerBreakdown() {
  const t = useT()
  const w = useWorker()
  const navigate = useNavigate()
  const { search } = useLocation()
  const type = new URLSearchParams(search).get('type')
  const [machines, setMachines] = useState(null)
  const { current } = w
  useEffect(() => {
    if (!current) return
    let active = true
    setMachines(null)
    // Locations first: they tell which machines are of this system's business (inSystem).
    Promise.all([listMachines(current.id).catch(() => []), listLocations(current.id).catch(() => [])])
      .then(([m]) => active && setMachines(m.filter((x) => pickableMachine(x) && inSystem(x))))
    return () => {
      active = false
    }
  }, [current])
  // Only the machines ticked "Daily status update (Mantap)" in CMMS 2 → Machinery Profile.
  // Before that column exists (SQL not run yet) every machine is shown, as before.
  const hasDaily = (machines || []).some((m) => 'daily_status' in m)
  const daily = useMemo(() => (machines || []).filter((m) => !hasDaily || m.daily_status), [machines, hasDaily])
  // ...of the chosen location (☰ menu), the same rule as the repair forms.
  const here = useMemo(() => daily.filter((m) => !w.loc || m.location_id === w.loc), [daily, w.loc])
  const types = useMemo(() => {
    const n = new Map()
    here.forEach((m) => n.set(typeOf(m), (n.get(typeOf(m)) || 0) + 1))
    const rank = (x) => (KIND_ORDER.indexOf(x) + 1 || (x === 'Other' ? 99 : 50))
    return [...n.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
  }, [here])

  if (!w.ready || machines === null) return <Loading />
  if (!current?.cmms_enabled) return <Notice title={t('Not available')} body={t('Machinery Manage is not enabled for this company.')} />
  if (!w.canService) return <Notice title={t('No access')} body={t('You cannot send machine requests. Ask the office.')} />
  if (!daily.length) return <Notice title={t('No machine')} body={t('No machine is set for daily update yet. The office ticks them in CMMS 2 → Machinery Profile.')} />
  if (!here.length) return <Notice title={t('No machine')} body={t('No machine in this location.')} />

  if (!type)
    return (
      <div className="mx-auto max-w-md space-y-3">
        <p className="text-base font-semibold text-slate-700">{t('Which machine broke down?')}</p>
        <div className="grid grid-cols-2 gap-3">
          {types.map(([ty, n]) => (
            <button key={ty} onClick={() => navigate('/app/breakdown?type=' + encodeURIComponent(ty))} className="flex min-h-[8.5rem] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-slate-200 bg-white p-3 text-center shadow-sm active:border-brand">
              <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
                <KindIcon type={ty} />
              </span>
              <span className="text-base font-bold leading-tight text-slate-900">{t(ty)}</span>
              <span className="text-xs text-slate-500">{n}</span>
            </button>
          ))}
        </div>
      </div>
    )

  const list = here.filter((m) => typeOf(m) === type)
  return (
    <div className="mx-auto max-w-md space-y-2.5">
      <p className="text-base font-semibold text-slate-700">{t('Tap the machine that broke down')}</p>
      {list.map((m) => (
        <button key={m.id} onClick={() => navigate(`/app/repair/request?machine=${encodeURIComponent(m.id)}&stopped=1`)} className="flex w-full items-center gap-3 rounded-2xl border-2 border-slate-200 bg-white p-3.5 text-left shadow-sm active:border-brand">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
            <KindIcon type={type} size={28} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-lg font-bold text-slate-900">{m.name}</span>
            <span className="block truncate text-sm text-slate-500">{[m.reg_no && m.reg_no.trim().toUpperCase() !== (m.name || '').trim().toUpperCase() ? m.reg_no : null, m.brand, m.model].filter(Boolean).join(' · ')}</span>
          </span>
          <span className="text-2xl text-slate-400">›</span>
        </button>
      ))}
      {!list.length && <Notice title={t('No machine')} body={t('No machine in this location.')} />}
    </div>
  )
}

// The worker's own cases and the others at the chosen location, a request and the service / repair recorded for it
// shown as one (the record's details under the request). Each row knows
// whether its case is closed: closed ones go to History.
function useMyCases() {
  const w = useWorker()
  const [machines, setMachines] = useState([])
  const [mine, setMine] = useState(null)
  const [here, setHere] = useState([]) // requests still open at the chosen location, whoever sent them
  const [closedHere, setClosedHere] = useState([]) // cases closed at the chosen location, whoever sent them
  const { current, user } = w
  const loc = w.loc || ''

  const load = useCallback(async () => {
    if (!current || !user) return
    const [m, c, h, d] = await Promise.all([listMachines(current.id).catch(() => []), listMyCases(current.id, user.id, 1000).catch(() => []), listOpenCasesHere(current.id, loc).catch(() => []), listClosedCasesHere(current.id, loc).catch(() => [])])
    setMachines(m)
    setMine(c)
    setHere(h)
    setClosedHere(d)
  }, [current, user, loc])
  useEffect(() => {
    load()
  }, [load])
  const machineById = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines])
  const { open, closed, doneFor } = useMemo(() => {
    const own0 = mine || []
    const ownIds = new Set(own0.map((c) => c.id))
    const list = [...own0, ...closedHere.filter((c) => !ownIds.has(c.id)).map((c) => ({ ...c, other: c.created_by !== user?.id }))]
    const ids = new Set(list.map((c) => c.id))
    const doneFor = new Map()
    for (const c of list) if (c.request_id && ids.has(c.request_id)) doneFor.set(c.request_id, c)
    const rows = list.filter((c) => !(c.request_id && ids.has(c.request_id)))
    // Newest closed first
    const closed = rows.filter((c) => c.status === 'solved').sort((a, b) => String(b.solved_at || b.opened_at).localeCompare(String(a.solved_at || a.opened_at)))
    // Open: the person's own, then the other requests still open at this location (sent by somebody else)
    const own = rows.filter((c) => c.status !== 'solved')
    const others = here.filter((c) => !ids.has(c.id) && c.created_by !== user?.id).map((c) => ({ ...c, other: true }))
    const open = [...own, ...others].sort((a, b) => String(b.opened_at).localeCompare(String(a.opened_at)))
    return { open, closed, doneFor }
  }, [mine, here, closedHere, user])
  return { w, loaded: mine != null, open, closed, doneFor, machineById }
}

// Machine Service & Maintenance: the things to record, and the person's cases
// still open. Closed cases are under History.
export function WorkerService() {
  const t = useT()
  const navigate = useNavigate()
  const { w, loaded, open, doneFor, machineById } = useMyCases()
  const { current } = w

  if (!w.ready) return <Loading />
  if (!current) return <Notice title={t('No company')} body={t('No company is set up for this app yet. Ask the office.')} />

  return (
    <div className="mx-auto max-w-md space-y-4">
      {!w.canService ? (
        <Notice
          title={t('No access yet')}
          body={t('You cannot send requests for {company} yet. Ask your admin to tick “Send requests from the mobile app” (Maintenance Work Manage) for you.', { company: current.name })}
        />
      ) : (
        <>
          <Choice tone="blue" Icon={IconWarning} title={t('Request service & repair')} sub={t('Service when due · repair when the machine has a problem')} onClick={() => navigate('/app/repair/request')} />
          <Choice tone="amber" Icon={IconWrench} title={t('In house service & repair')} sub={t('Done by our own people')} onClick={() => navigate('/app/repair/inhouse')} />

          <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <p className="mb-1 text-sm font-semibold text-slate-600">{t('Open requests')}</p>
            {!loaded ? (
              <div className="flex justify-center py-4 text-brand">
                <Spinner className="h-6 w-6" />
              </div>
            ) : open.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-500">{t('No open case.')}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {open.map((c) => (
                  <CaseRow key={c.id} c={c} done={doneFor.get(c.id)} machineById={machineById} />
                ))}
              </ul>
            )}
          </div>

        </>
      )}
    </div>
  )
}

const HISTORY_PAGE = 30

// History: the closed cases (service and repair, requested or done in house) of the person and of the
// chosen location, whoever sent them, newest closed first.
export function WorkerServiceHistory() {
  const t = useT()
  const { w, loaded, closed, doneFor, machineById } = useMyCases()
  const [kind, setKind] = useState('all') // 'all' | 'service' | 'repair'
  const [shown, setShown] = useState(HISTORY_PAGE)
  const list = useMemo(() => (kind === 'all' ? closed : closed.filter((c) => String(c.case_type || '').startsWith(kind))), [closed, kind])

  if (!w.ready || !loaded) return <Loading />
  if (!w.current) return <Notice title={t('No company')} body={t('No company is set up for this app yet. Ask the office.')} />

  const tab = (v, label) => (
    <button
      type="button"
      onClick={() => {
        setKind(v)
        setShown(HISTORY_PAGE)
      }}
      className={`h-11 flex-1 rounded-xl text-base font-semibold ${kind === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
    >
      {label}
    </button>
  )
  return (
    <div className="mx-auto max-w-md space-y-3 pb-10">
      <div className="flex gap-1 rounded-2xl bg-slate-100 p-1">
        {tab('all', t('All'))}
        {tab('service', t('Service'))}
        {tab('repair', t('Repair'))}
      </div>
      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <p className="mb-1 text-sm font-semibold text-slate-600">{t('Closed cases')} · {list.length}</p>
        {list.length === 0 ? (
          <p className="py-4 text-center text-sm text-slate-500">{t('No closed case yet.')}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {list.slice(0, shown).map((c) => (
              <CaseRow key={c.id} c={c} done={doneFor.get(c.id)} machineById={machineById} closedOn />
            ))}
          </ul>
        )}
      </div>
      {list.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + HISTORY_PAGE)} className="h-12 w-full rounded-2xl border border-slate-300 bg-white text-base font-semibold text-slate-700">
          {t('Show more')}
        </button>
      )}
    </div>
  )
}

// One case: number, machine, what it was, the work recorded for it, and its status.
function CaseRow({ c, done, machineById, closedOn }) {
  const t = useT()
  const navigate = useNavigate()
  const s = myStatus(c)
  return (
    <li>
      <button
        type="button"
        disabled={!isRequest(c)}
        onClick={() => navigate(`/app/request/${c.id}`)}
        className="flex w-full items-center justify-between gap-3 py-2.5 text-left enabled:active:bg-slate-50"
      >
        <span className="min-w-0">
          <span className="block truncate text-base font-bold text-slate-900">
            {t('Case')} {caseNo(c)} · {c.machine_name || t('Machine')}
          </span>
          <span className="block truncate text-sm text-slate-500">
            {caseSummary(c, machineById.get(c.machine_id)) || t('Request')} · {shortDay(c.opened_at)}
          </span>
          {c.other && c.sender_name && <span className="block truncate text-xs text-slate-500">{t('By {name}', { name: c.sender_name })}</span>}
          {done && (
            <span className="block truncate text-sm font-medium text-green-700">
              {t('Done')}: {caseSummary(done, machineById.get(done.machine_id)) || t('Recorded')} · {shortDay(done.opened_at)}
            </span>
          )}
          {closedOn && c.solved_at && <span className="block truncate text-xs text-slate-500">{t('Closed {date}', { date: shortDay(c.solved_at) })}</span>}
        </span>
        <Badge color={s.color} className="shrink-0 px-2.5 py-1 text-[13px] font-semibold">
          {t(s.label)}
        </Badge>
      </button>
    </li>
  )
}

const TONES = {
  green: 'bg-green-100 text-green-700',
  red: 'bg-red-100 text-red-700',
  amber: 'bg-orange-100 text-orange-700',
  blue: 'bg-brand-light text-brand'
}
function Choice({ tone, Icon, title, sub, onClick, disabled }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="flex w-full items-center gap-4 rounded-2xl border-2 border-slate-200 bg-white p-4 text-left shadow-sm active:border-brand active:bg-brand-light/30 disabled:bg-slate-100 disabled:opacity-60"
    >
      <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-xl ${TONES[tone]}`}>
        <Icon width={28} height={28} />
      </span>
      <span className="min-w-0">
        <span className="block text-xl font-bold text-slate-900">{title}</span>
        <span className="block text-sm text-slate-600">{sub}</span>
      </span>
    </button>
  )
}

// The newest update from HQ on each pending request (Map caseId → action).
function useLatestUpdates(pending) {
  const [map, setMap] = useState(new Map())
  const key = pending.map((c) => c.id).join(',')
  useEffect(() => {
    if (!key) return
    let active = true
    listLatestUpdates(key.split(','))
      .then((m) => active && setMap(m))
      .catch(() => {})
    return () => {
      active = false
    }
  }, [key])
  return map
}

// The newest update on a pending request, shown right on the reminder card.
function LatestUpdate({ a }) {
  const t = useT()
  const at = a && new Date(a.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  if (!a) return <span className="mt-2 block rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-500">{t('No update from HQ yet.')}</span>
  const title = a.kind === 'update' ? t('Update from HQ') : a.kind === 'sent' ? t('Sent to workshop {name}', { name: a.supplier_name || '' }) : a.kind === 'closed' ? t('Done') : t('Reopened')
  return (
    <span className="mt-2 block rounded-lg bg-brand-light px-3 py-2">
      <span className="block text-xs font-semibold text-slate-600">
        {title} · {at}
      </span>
      {a.kind === 'update' && a.body && <span className="mt-0.5 block whitespace-pre-wrap text-base text-slate-900">{a.body}</span>}
    </span>
  )
}

// A module on the start screen: just its icon and its name.
// The worker's requests still pending (for the reminder on the start screen and the module).
function usePendingRequests(company, user) {
  const [rows, setRows] = useState([])
  useEffect(() => {
    if (!company || !user) return
    let active = true
    listMyPendingRequests(company.id, user.id)
      .then((r) => active && setRows(r))
      .catch(() => {})
    return () => {
      active = false
    }
  }, [company, user])
  return rows
}

function ModuleTile({ tone, Icon, title, onClick, disabled, note, badge }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={disabled ? note : title}
      className="relative flex min-h-[9.5rem] flex-col items-center justify-center gap-3 rounded-2xl border-2 border-slate-200 bg-white p-4 text-center shadow-sm active:border-brand active:bg-brand-light/30 disabled:bg-slate-100 disabled:opacity-50"
    >
      {badge > 0 && !disabled && (
        <span className="absolute right-2 top-2 flex h-7 min-w-7 items-center justify-center rounded-full bg-amber-500 px-2 text-sm font-bold text-white" aria-label={`${badge}`}>
          {badge}
        </span>
      )}
      <span className={`flex h-16 w-16 items-center justify-center rounded-2xl ${TONES[tone]}`}>
        <Icon width={34} height={34} />
      </span>
      <span className="text-base font-bold leading-tight text-slate-900">{title}</span>
    </button>
  )
}

function Notice({ title, body }) {
  return (
    <div className="mx-auto max-w-md rounded-2xl bg-amber-50 p-5 text-center text-amber-900">
      <p className="text-lg font-bold">{title}</p>
      <p className="mt-1 text-sm">{body}</p>
    </div>
  )
}

function Loading() {
  return (
    <div className="flex justify-center py-16 text-brand">
      <Spinner className="h-8 w-8" />
    </div>
  )
}

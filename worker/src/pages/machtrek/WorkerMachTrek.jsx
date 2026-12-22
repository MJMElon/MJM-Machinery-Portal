import { useEffect, useMemo, useState } from 'react'
import { NavLink, Navigate, Outlet } from 'react-router-dom'
import { Spinner } from '../../components/ui.jsx'
import { useAuth } from '../../auth/AuthContext.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { usePerms } from '../../lib/perms.js'
import { supabase } from '../../lib/supabase.js'
import { useT } from '../worker/prefs.jsx'
import { MachTrekAuth, useAuth as useMachTrek } from '../../../../machtrek/auth/AuthContext.jsx'
import { SyncChip } from '../../../../machtrek/components/SyncChip.jsx'
import { IconList, IconChart } from '../../../../machtrek/components/icons.jsx'
import { startMachTrek } from '../../../../machtrek/start.js'
import { linkWorker } from '../../../../machtrek/cmmsLink.js'

// MachTrek on the phone (Worker CMMS → MachTrek): what operators and site
// admins use. The screens and the offline saving are MachTrek's own
// (machtrek/, shared with the office pages); there is no MachTrek login: the
// person is whoever is signed in here (from Mantap, or CMMS 2).
//   Operator     start a job with a meter photo, finish it, see the month
//   Site admin   the company's records: check, correct, add for an operator
// Which of the two a person is: the system they came from (Mantap: MANTAP User
// Setting → MachTrek). CMMS 2 super admins, and people who open it from CMMS 2
// itself, can look at both.

const ME = 'mt_me' // who this phone last was in MachTrek, for a start with no signal
const VIEW = 'mt_view' // the look a person who may see both last picked

const read = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null')
  } catch {
    return null
  }
}
const write = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v))
  } catch {
    // private mode: just not remembered
  }
}

export default function WorkerMachTrek() {
  const t = useT()
  const { user } = useAuth()
  const { current, loaded } = useCompany()
  const perms = usePerms(current?.id)
  const [view, setView] = useState(() => (read(VIEW) === 'siteadmin' ? 'siteadmin' : 'operator'))

  useEffect(() => {
    startMachTrek(supabase)
  }, [])

  // 'operator' | 'siteadmin' | 'both' | '' (none)
  const given = perms.loaded ? perms.worker?.machtrek || '' : null
  const fresh = useMemo(() => {
    if (!user || !current || given == null) return null
    return { userId: user.id, name: user.fullName || user.email, companyId: current.id, companyName: current.name, given }
  }, [user, current, given])
  useEffect(() => {
    if (fresh && navigator.onLine) write(ME, fresh)
  }, [fresh])
  // No signal and nothing loaded: who this phone last was (same person only).
  const kept = useMemo(() => {
    const k = read(ME)
    return k && user && k.userId === user.id ? k : null
  }, [user])
  const who = fresh && (fresh.given || navigator.onLine) ? fresh : kept || fresh

  // The person's company, machines (they are the driver of) and own operator record, from CMMS 2.
  useEffect(() => {
    if (!who?.given || !navigator.onLine) return
    linkWorker({ id: who.companyId, name: who.companyName }, { id: who.userId, name: who.name }).catch((e) =>
      console.error('MachTrek: could not read Machinery Profile', e)
    )
  }, [who?.userId, who?.companyId, who?.given]) // eslint-disable-line react-hooks/exhaustive-deps

  const role = who?.given === 'both' ? view : who?.given || ''
  const me = useMemo(
    () =>
      who && role
        ? { role, name: who.name, operatorId: who.userId, operatorName: who.name, companyId: who.companyId, companyName: who.companyName }
        : null,
    [who, role]
  )

  if (!who && (!loaded || !perms.loaded))
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )
  if (!me)
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center">
        <p className="text-base font-bold text-slate-900">{t('No access')}</p>
        <p className="mt-1 text-sm text-slate-600">{t('MachTrek is not open for you yet. Ask the office.')}</p>
      </div>
    )

  const nav =
    role === 'operator'
      ? [
          { to: '/machtrek/open', label: 'Kerja', Icon: IconList },
          { to: '/machtrek/summary', label: 'Ringkasan', Icon: IconChart }
        ]
      : [{ to: '/machtrek/records', label: t('Records'), Icon: IconList }]

  const pick = (v) => {
    setView(v)
    write(VIEW, v)
  }

  return (
    <MachTrekAuth user={me}>
      <div className="mx-auto w-full max-w-app pb-24">
        <div className="mb-3 flex items-center justify-between gap-2 print:hidden">
          {who.given === 'both' ? (
            <span className="inline-flex overflow-hidden rounded-lg border border-slate-300 bg-white" title="You may look at both">
              {[['operator', 'Operator'], ['siteadmin', 'Site admin']].map(([v, label]) => (
                <button key={v} onClick={() => pick(v)} className={`px-3 py-1.5 text-xs font-bold ${view === v ? 'bg-brand text-white' : 'text-slate-600'}`}>
                  {label}
                </button>
              ))}
            </span>
          ) : (
            <span className="truncate text-xs font-semibold uppercase tracking-wide text-slate-500">
              {role === 'operator' ? 'Operator' : `Site admin · ${who.companyName}`}
            </span>
          )}
          <SyncChip language={role === 'operator' ? 'ms' : 'en'} />
        </div>
        <Outlet />
      </div>
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white print:hidden">
        <div className="mx-auto flex max-w-app">
          {nav.map(({ to, label, Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex flex-1 flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-medium ${isActive ? 'text-brand' : 'text-slate-500'}`
              }
            >
              <Icon width={22} height={22} />
              {label}
            </NavLink>
          ))}
        </div>
      </nav>
    </MachTrekAuth>
  )
}

/** Only this look's screens; anything else goes to the look's first screen. */
export function MachTrekRole({ role }) {
  const { user } = useMachTrek()
  if (user.role !== role) return <Navigate to={user.role === 'operator' ? '/machtrek/open' : '/machtrek/records'} replace />
  return <Outlet />
}

/** /machtrek → the first screen of the person's look. */
export function MachTrekStart() {
  const { user } = useMachTrek()
  return <Navigate to={user.role === 'operator' ? '/machtrek/open' : '/machtrek/records'} replace />
}

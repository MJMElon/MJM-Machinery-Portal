import { useEffect, useMemo } from 'react'
import { NavLink, Navigate, Outlet } from 'react-router-dom'
import { Card, Spinner } from '../../components/ui.jsx'
import { useAuth } from '../../auth/AuthContext.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { usePerms } from '../../lib/perms.js'
import { supabase } from '../../lib/supabase.js'
import { MachTrekAuth } from '../../../machtrek/auth/AuthContext.jsx'
import { SyncChip } from '../../../machtrek/components/SyncChip.jsx'
import { startMachTrek } from '../../../machtrek/start.js'
import { linkOffice } from '../../../machtrek/cmmsLink.js'

// MachTrek in the office (HQ admin): the records operators send from Mantap,
// payroll, claim forms and the dashboard. The code is MachTrek's own
// (machtrek/, shared with Worker CMMS); only the sign-in is CMMS 2's.
// `section`: 'machtrek' (the pages below) or 'piece_rate' (its own module).
const TABS = [
  { to: '/machtrek/dashboard', label: 'Dashboard' },
  { to: '/machtrek/records', label: 'Records' },
  { to: '/machtrek/payroll', label: 'Payroll' },
  { to: '/machtrek/users', label: 'User setting' },
  { to: '/machtrek/settings', label: 'Settings' }
]

let linkedFor = '' // companies already brought over in this page load

export default function MachTrekLayout({ section = 'machtrek' }) {
  const { user } = useAuth()
  const { companies, current, loaded } = useCompany()
  const perms = usePerms(current?.id)
  const active = useMemo(() => (companies || []).filter((c) => c.is_active !== false && c.cmms_enabled), [companies])

  useEffect(() => {
    startMachTrek(supabase)
  }, [])
  // Companies, machines and drivers come from CMMS 2 (Machinery Profile).
  useEffect(() => {
    const key = active.map((c) => c.id).join()
    if (!key || key === linkedFor) return
    linkedFor = key
    linkOffice(active).catch((e) => {
      linkedFor = ''
      console.error('MachTrek: could not read Machinery Profile', e)
    })
  }, [active])

  const me = useMemo(
    () =>
      user && {
        role: 'admin',
        name: user.fullName || user.email,
        operatorId: user.id,
        operatorName: user.fullName || user.email,
        companyId: current?.id || null,
        companyName: current?.name || ''
      },
    [user, current]
  )

  if (!loaded || (current && !perms.loaded))
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )
  if (!current) return <Navigate to="/" replace />
  if (!perms.can(section, 'view'))
    return (
      <Card className="mx-auto mt-6 max-w-lg p-8 text-center">
        <p className="text-lg font-bold text-slate-800">No access</p>
        <p className="mt-1 text-sm text-slate-500">
          Ask your admin to tick {section === 'piece_rate' ? 'Piece Rate' : 'MachTrek'} for you in CMMS 2 User Access for {current.name}.
        </p>
      </Card>
    )

  return (
    <MachTrekAuth user={me}>
      <div className="mx-auto w-full max-w-6xl">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
          {section === 'machtrek' ? (
            <nav className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
              {TABS.map((t) => (
                <NavLink
                  key={t.to}
                  to={t.to}
                  className={({ isActive }) =>
                    `rounded-lg px-4 py-2 text-sm font-semibold ${isActive ? 'bg-brand text-white' : 'text-slate-600 hover:bg-slate-100'}`
                  }
                >
                  {t.label}
                </NavLink>
              ))}
            </nav>
          ) : (
            <p className="text-sm text-slate-500">The rates MachTrek pays by. Set per machine.</p>
          )}
          <SyncChip />
        </div>
        <Outlet />
      </div>
    </MachTrekAuth>
  )
}

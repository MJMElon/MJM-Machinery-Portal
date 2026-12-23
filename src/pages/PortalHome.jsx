import { Link } from 'react-router-dom'
import { ModuleTile, TileGrid } from '../components/ModuleTile.jsx'
import { DieselIcon, MachineryIcon, MachTrekIcon, PieceRateIcon, CompanyIcon, SettingsIcon, SupplierIcon, UserAccessIcon, WorkerIcon } from '../components/AppIcons.jsx'
import { StatusDashboard } from '../components/machinery/StatusDashboard.jsx'
import { Card, Spinner } from '../components/ui.jsx'
import { useEffect, useState } from 'react'
import { canEditBenchmarks } from '../lib/cmms.js'
import { useAuth } from '../auth/AuthContext.jsx'
import { useCompany } from '../lib/CompanyContext.jsx'
import { EMBEDDED } from '../components/Shell.jsx'
import { portalModules, usePerms } from '../lib/perms.js'

// Portal main page: the selected company's modules in two boxes,
// Operation (Machinery Manage, Fuel Manage, Worker CMMS, MachTrek) and HQ Admin
// (User Access). Only modules the person has access to
// (CMMS 2 User Access) are shown.
export default function PortalHome() {
  const { isSuperAdmin } = useAuth()
  const { current, loaded, error } = useCompany()
  const perms = usePerms(current?.id)
  // Only the modules the person has access to (User Access) are shown.
  // User Access itself: super admins, and module admins (for their module).
  const show = portalModules(current, perms, isSuperAdmin)
  const userAccess = Boolean(show.userAccess)
  const suppliers = Boolean(current?.cmms_enabled && perms.can('suppliers', 'view'))
  const operation = show.cmms || show.fuel || show.worker || show.machtrek || suppliers
  // Master Setting (benchmarks, insurance companies): in HQ Admin
  const [benchAdmin, setBenchAdmin] = useState(false)
  useEffect(() => {
    canEditBenchmarks().then(setBenchAdmin)
  }, [])
  const company = Boolean(isSuperAdmin || show.userAccess || perms.adminOf('machinery'))
  const master = Boolean(current?.cmms_enabled && (benchAdmin || perms.adminOf('machinery')))
  const hq = userAccess || master || company || show.pieceRate
  if (EMBEDDED) return <p className="p-6 text-center text-sm text-slate-500">This is the CMMS 2 main page. Close this window to go back to it.</p>

  if (!loaded || (current && !perms.loaded))
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )

  if (!current)
    return (
      <Card className="mx-auto mt-6 max-w-lg p-8 text-center">
        <p className="text-lg font-bold text-slate-800">No company yet</p>
        <p className="mt-1 text-sm text-slate-500">
          {error ||
            (isSuperAdmin
              ? 'Companies come from MJM Intranet. Open User Access and press “Sync from MJM Intranet”.'
              : 'You have not been given a company yet. Ask HR to allocate you to your company in MJM Intranet (Business → Company), then sign in again.')}
        </p>
        {isSuperAdmin && (
          <Link
            to="/settings/users"
            className="mt-5 inline-flex h-11 items-center rounded-xl bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-dark"
          >
            Open User Access
          </Link>
        )}
      </Card>
    )

  if (!operation && !hq)
    return (
      <Card className="mx-auto mt-6 max-w-lg p-8 text-center">
        <p className="text-lg font-bold text-slate-800">No module access yet</p>
        <p className="mt-1 text-sm text-slate-500">Ask your admin to give you access in CMMS 2 User Access for {current.name}.</p>
      </Card>
    )

  // The boxes one under the other, all the same width. Press and hold a box's title (or the space
  // around its icons) to drag the boxes into another order; press and hold an icon to move the icons.
  return (
    <div className="pt-4 sm:pt-6">
      {show.cmms && perms.any(['work', 'machines']) && <StatusDashboard />}
      <TileGrid orderKey="home-sections" layout="sections">
        {operation && (
          <Group key="operation" title="Operation">
            <TileGrid orderKey="home-operation">
              {show.cmms && <ModuleTile key="cmms" to="/cmms" label={'Machinery\nManage'} Icon={MachineryIcon} />}
              {show.fuel && <ModuleTile key="diesel" to="/diesel" label={'Fuel\nManage'} Icon={DieselIcon} />}
              {suppliers && <ModuleTile key="suppliers" to="/suppliers" label="Supplier List" Icon={SupplierIcon} />}
              {/* Inside: the phone screens, and the System setting */}
              {show.worker && <ModuleTile key="worker" to="/worker-cmms" label={'CMMS 2\nWorker Portal'} Icon={WorkerIcon} />}
              {/* The office side of MachTrek: records, payroll, claim forms, dashboard */}
              {show.machtrek && <ModuleTile key="machtrek" to="/machtrek" label="MachTrek" Icon={MachTrekIcon} />}
            </TileGrid>
          </Group>
        )}
        {hq && (
          <Group key="hq" title="HQ Admin">
            <TileGrid orderKey="home-hq">
              {master && <ModuleTile key="master" to="/cmms/settings" label={'Master\nSetting'} Icon={SettingsIcon} />}
              {/* The company's profile, locations and blocks (blocks come from Plantation Operation) */}
              {company && <ModuleTile key="company" to="/settings" label={'Company\nSetting'} Icon={CompanyIcon} />}
              {show.pieceRate && <ModuleTile key="piece-rates" to="/piece-rates" label={'Machinery\nPiece Rate'} Icon={PieceRateIcon} />}
              {userAccess && <ModuleTile key="users" to="/settings/users" label="User Access" Icon={UserAccessIcon} />}
            </TileGrid>
          </Group>
        )}
      </TileGrid>
    </div>
  )
}

// A category box on the main page: its name on top, the module icons inside.
function Group({ title, children }) {
  return (
    <section className="w-full panel-3d rounded-3xl border border-slate-200 bg-white px-4 pb-4 pt-3 sm:px-6 sm:pb-5">
      <h2 className="mb-3 cursor-default text-xs font-bold uppercase tracking-[0.18em] text-slate-500">{title}</h2>
      {children}
    </section>
  )
}

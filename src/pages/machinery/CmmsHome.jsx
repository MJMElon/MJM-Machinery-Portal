import { Desktop } from '../../components/Desktop.jsx'
import { useEffect, useState } from 'react'
import { MachTrekIcon, MachineProfileIcon, SettingsIcon, SupplierIcon, WorkManageIcon } from '../../components/AppIcons.jsx'
import { StatusDashboard } from '../../components/machinery/StatusDashboard.jsx'
import { canEditBenchmarks } from '../../lib/cmms.js'
import { EMBEDDED } from '../../components/Shell.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { usePerms } from '../../lib/perms.js'

const MACHTREK_URL = import.meta.env.VITE_MACHTREK_URL || 'https://mjmelon.github.io/MachTrek/'

// Grouped: one larger icon per group that rolls out its modules. Machinery Record is on the
// CMMS 2 main page (HQ Admin).
const GROUPS = [
  { key: 'operation', label: 'Machinery\nOperation', Icon: WorkManageIcon, items: [{ key: 'work', label: 'Repair & Maint.\nWork Manage', Icon: WorkManageIcon, path: '/cmms/work' }] },
  {
    key: 'profile',
    label: 'Profile\nRecord',
    Icon: MachineProfileIcon,
    items: [
      { key: 'machines', label: 'Machinery\nProfile', Icon: MachineProfileIcon, path: '/cmms/machines' },
      { key: 'suppliers', label: 'Supplier\nProfile', Icon: SupplierIcon, path: '/cmms/suppliers' }
    ]
  }
]
const MACHTREK = { key: 'machtrek', label: 'MachTrek', Icon: MachTrekIcon, path: '/cmms', href: MACHTREK_URL }

// Machinery Manage main page: the status dashboard on top (machinery running, machines in repair),
// then the modules the person may view, as icons; each opens as its own page (the top bar's back
// button comes back here). MachTrek shows with any of them. Master setting (benchmarks): super
// admins and Machinery Manage admins.
export default function CmmsHome() {
  const { current } = useCompany()
  const perms = usePerms(current?.id)
  const [master, setMaster] = useState(false)
  useEffect(() => {
    canEditBenchmarks().then(setMaster)
  }, [])
  if (EMBEDDED)
    return <p className="p-6 text-center text-sm text-slate-500">This is the Machinery Manage main page. Close this window to go back to it.</p>
  if (!perms.loaded) return null
  const sees = (k) => (k === 'machtrek' ? perms.any(['work', 'machines', 'suppliers', 'records']) : perms.can(k, 'view'))
  const modules = [
    ...GROUPS.map((g) => ({ ...g, items: g.items.filter((m) => sees(m.key)) })).filter((g) => g.items.length),
    ...(sees('machtrek') ? [MACHTREK] : []),
    ...(master ? [{ key: 'settings', label: 'Master\nsetting', Icon: SettingsIcon, path: '/cmms/settings' }] : [])
  ]
  if (!modules.length)
    return <p className="mx-auto mt-10 max-w-md text-center text-sm text-slate-500">No Machinery Manage access yet. Ask your admin to give you access in CMMS 2 User Access.</p>
  return (
    <div>
      {perms.any(['work', 'machines']) && <StatusDashboard />}
      <Desktop modules={modules} orderKey="cmms" />
    </div>
  )
}

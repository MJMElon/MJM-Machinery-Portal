import { Desktop } from '../components/Desktop.jsx'
import { SettingsIcon, WorkerIcon } from '../components/AppIcons.jsx'
import { EMBEDDED } from '../components/Shell.jsx'
import { useAuth } from '../auth/AuthContext.jsx'
import { useCompany } from '../lib/CompanyContext.jsx'
import { portalModules, usePerms } from '../lib/perms.js'
import { workerUrl } from '../lib/workerSystems.js'

// Worker CMMS main page: two icons.
//   Worker CMMS     the phone screens (worker/), in their own tab. Who may use them:
//                   CMMS 2 User Access → Worker CMMS. Which modules inside: the system
//                   the person signs in through (Mantap: MANTAP User Setting).
//   System setting  which system (Mantap, Nursery, …) may open which module.
export default function WorkerCmmsHome() {
  const { isSuperAdmin } = useAuth()
  const { current } = useCompany()
  const perms = usePerms(current?.id)
  if (EMBEDDED) return <p className="p-6 text-center text-sm text-slate-500">This is the Worker CMMS main page. Close this window to go back to it.</p>
  if (!perms.loaded) return null
  const show = portalModules(current, perms, isSuperAdmin)
  const modules = [
    perms.can('worker', 'view') && { key: 'worker-app', label: 'Worker CMMS', Icon: WorkerIcon, path: '/worker-cmms', href: workerUrl('cmms') },
    show.workerSetting && { key: 'worker-setting', label: 'System\nsetting', Icon: SettingsIcon, path: '/settings/worker' }
  ].filter(Boolean)
  if (!modules.length)
    return <p className="mx-auto mt-10 max-w-md text-center text-sm text-slate-500">No Worker CMMS access yet. Ask your admin to give you access in CMMS 2 User Access.</p>
  return <Desktop modules={modules} orderKey="worker-cmms" />
}

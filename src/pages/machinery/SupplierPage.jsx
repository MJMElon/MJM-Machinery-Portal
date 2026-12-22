import { Card, Spinner } from '../../components/ui.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { usePerms } from '../../lib/perms.js'
import SupplierList from './SupplierList.jsx'

// Supplier / Workshop Profile List as a page of CMMS 2 itself (icon on the main page).
// Who may open it: User Access → Supplier / Workshop Profile, as before.
export default function SupplierPage() {
  const { current, loaded } = useCompany()
  const perms = usePerms(current?.id)
  if (!loaded || !perms.loaded)
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )
  if (!perms.can('suppliers', 'view'))
    return (
      <Card className="mx-auto mt-6 max-w-lg p-8 text-center">
        <p className="text-lg font-bold text-slate-800">No access to the Supplier / Workshop Profile List</p>
      </Card>
    )
  return (
    <div className="panel-3d min-h-[calc(100dvh-7rem)] rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <SupplierList />
    </div>
  )
}

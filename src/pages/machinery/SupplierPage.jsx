import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, Spinner } from '../../components/ui.jsx'
import { canEditBenchmarks } from '../../lib/cmms.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { usePerms } from '../../lib/perms.js'
import SupplierList from './SupplierList.jsx'
import { Insurers } from './MasterSetting.jsx'

// Supplier List (icon on the CMMS 2 main page), two tabs:
//   Supplier / Workshop   who repairs and services the machines. One list for every company with CMMS 2.
//   Insurance Company     the insurance companies (moved here from Master Setting).
// Who may open it: User Access → Supplier / Workshop Profile, as before.
const TABS = [
  ['suppliers', 'Supplier / Workshop'],
  ['insurance', 'Insurance Company']
]
export default function SupplierPage() {
  const { current, loaded } = useCompany()
  const perms = usePerms(current?.id)
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'insurance' ? 'insurance' : 'suppliers'
  const [admin, setAdmin] = useState(false)
  useEffect(() => {
    canEditBenchmarks().then(setAdmin)
  }, [])
  if (!loaded || !perms.loaded)
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )
  if (!perms.can('suppliers', 'view'))
    return (
      <Card className="mx-auto mt-6 max-w-lg p-8 text-center">
        <p className="text-lg font-bold text-slate-800">No access to the Supplier List</p>
      </Card>
    )
  return (
    <div className="panel-3d min-h-[calc(100dvh-7rem)] rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-4 flex border-b border-slate-200" role="tablist">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setParams(k === 'suppliers' ? {} : { tab: k }, { replace: true })}
            className={`relative min-h-11 px-5 text-sm font-bold ${tab === k ? 'text-brand' : 'text-slate-600 hover:text-slate-900'}`}
          >
            {label}
            {tab === k && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-brand" />}
          </button>
        ))}
      </div>
      {tab === 'suppliers' ? <SupplierList /> : <Insurers admin={admin} />}
    </div>
  )
}

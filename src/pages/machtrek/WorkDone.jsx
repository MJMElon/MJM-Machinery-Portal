import { NavLink } from 'react-router-dom'
import WorkListing from '../../../machtrek/pages/admin/WorkListing.jsx'
import AdminRecords from '../../../machtrek/pages/admin/AdminRecords.jsx'

// Work Done Manage: the work the operators sent in, as one list of everything (All work) or
// one operator's month with its claim and map (By operator).
export default function WorkDone({ view }) {
  const tab = ({ isActive }) => `h-10 rounded-md px-4 text-sm font-semibold leading-10 ${isActive ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`
  return (
    <div>
      <div className="mb-3 inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 print:hidden">
        <NavLink to="/machtrek/listing" className={tab}>
          All work
        </NavLink>
        <NavLink to="/machtrek/records" className={tab}>
          By operator
        </NavLink>
      </div>
      {view === 'operator' ? <AdminRecords /> : <WorkListing />}
    </div>
  )
}

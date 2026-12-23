import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Badge, Button, Card, Spinner, TextInput } from '../../components/ui.jsx'
import { IconEye, IconPencil, IconRefresh } from '../../components/icons.jsx'
import { listPortalUsers } from '../../lib/cmms.js'
import { MODULE_ADMIN_LABEL, adminModules, listCompanyPerms, usePerms } from '../../lib/perms.js'
import { syncFromIntranet } from '../../lib/companies.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'

// CMMS 2 user access (main page → User Access): everyone given the CMMS 2 or
// Fuel Claims icon in MJM Intranet, or a role in the selected company.
// View / Edit open the per-user screen (module → pages → options, approvers).
// Super admins manage it; module admins manage their module's part;
// everyone else sees their own access.
export default function CmmsUsers() {
  const { isSuperAdmin, user } = useAuth()
  const { current } = useCompany()
  const mine = usePerms(current?.id)
  const manager = isSuperAdmin || mine.adminModules.length > 0
  const [users, setUsers] = useState([])
  const [perms, setPerms] = useState({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState('')
  const [q, setQ] = useState('')

  const load = useCallback(async () => {
    if (!current || !mine.loaded) return
    try {
      const [u, p] = await Promise.all([manager ? listPortalUsers() : [], listCompanyPerms(current.id)])
      setUsers(u)
      setPerms(Object.fromEntries(p.map((x) => [x.user_id, x.perms])))
      setError('')
    } catch (e) {
      setError(e.message || 'Could not load users.')
    } finally {
      setLoading(false)
    }
  }, [current, manager, mine.loaded])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  if (!mine.loaded)
    return (
      <div className="flex justify-center py-12 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )

  if (!manager) {
    return (
      <div className="space-y-4">
        <PageHeader backTo="/" backLabel="Back to CMMS main page" title="CMMS 2 user access" />
        <Card className="max-w-xl p-5">
          <p className="text-sm text-slate-600">
            Your access in <span className="font-semibold">{current?.name}</span> is set by a super admin.
          </p>
          <Link to={`/settings/users/${user.id}`} className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-brand hover:underline">
            <IconEye width={16} height={16} /> View my role
          </Link>
        </Card>
      </div>
    )
  }

  // Pull the people given the icons in MJM Intranet (and the companies).
  async function sync() {
    setSyncing(true)
    setSyncMsg('')
    try {
      const r = await syncFromIntranet()
      const warn = [r.cmms_icon_warning, r.fuel_icon_warning, r.users_warning, r.companies_warning].filter(Boolean).join(' · ')
      const fuel = r.fuel_users != null ? ` (${r.fuel_users} with the Fuel Claims icon)` : ''
      setSyncMsg(`Synced ${r.users ?? 0} user${r.users === 1 ? '' : 's'} with an icon in MJM Intranet${fuel}.${warn ? ` But: ${warn}` : ''}`)
      await load()
    } catch (e) {
      setSyncMsg(e.message || 'Sync failed.')
    } finally {
      setSyncing(false)
    }
  }

  // Everyone given CMMS 2 / Fuel Claims access in MJM Intranet, or with a role here.
  // A to Z by user name (no name: by email, at the end); the search looks in the name and the email.
  const nameOf = (u) => String(u.full_name || '').trim()
  const term = q.trim().toLowerCase()
  const rows = users
    .filter((u) => u.is_super_admin || u.intranet_cmms || u.intranet_fuel || Object.keys(perms[u.user_id] || {}).length)
    .filter((u) => !term || [u.full_name, u.email].some((v) => String(v || '').toLowerCase().includes(term)))
    .sort((a, b) => (!nameOf(a)) - (!nameOf(b)) || nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: 'base' }) || String(a.email || '').localeCompare(String(b.email || '')))

  return (
    <div className="space-y-4">
      <PageHeader
        backTo="/"
        backLabel="Back to CMMS main page"
        title="CMMS 2 user access"
        right={
          isSuperAdmin && (
            <div className="flex flex-col items-end gap-1">
              <Button variant="secondary" disabled={syncing} onClick={sync}>
                <IconRefresh width={18} height={18} className={syncing ? 'animate-spin' : ''} /> {syncing ? 'Syncing…' : 'Sync from MJM Intranet'}
              </Button>
              {syncMsg && <span className={`text-xs ${/fail|not|error|warning/i.test(syncMsg) ? 'text-red-700' : 'text-green-700'}`}>{syncMsg}</span>}
            </div>
          )
        }
      />
      {error && <p className="rounded-xl bg-red-100 p-3 text-sm text-red-700">{error}</p>}

      <Card className="overflow-hidden">
        <div className="flex justify-end border-b border-slate-200 px-5 py-3">
          <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" aria-label="Search users" className="h-10 w-full sm:w-80" />
        </div>
        {loading ? (
          <div className="flex justify-center py-12 text-brand">
            <Spinner className="h-7 w-7" />
          </div>
        ) : rows.length === 0 && term ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">Nobody matches the search.</p>
        ) : rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-400">
            Nobody yet. Give people the CMMS 2 or Fuel Claims icon in MJM Intranet; they appear here after they sign in or after Sync.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-5 py-2.5">User name</th>
                <th className="px-3 py-2.5">User email</th>
                <th className="w-32 px-3 py-2.5 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((u) => (
                <tr key={u.user_id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3">
                    <span className="font-medium text-slate-800">{u.full_name || '—'}</span>
                    {u.is_super_admin && (
                      <Badge color="blue" className="ml-2">
                        Super admin
                      </Badge>
                    )}
                    {!u.is_super_admin &&
                      adminModules(perms[u.user_id]).map((m) => (
                        <Badge key={m} color="violet" className="ml-2">
                          {MODULE_ADMIN_LABEL[m]}
                        </Badge>
                      ))}
                  </td>
                  <td className="px-3 py-3 text-slate-600">{u.email}</td>
                  <td className="px-3 py-3">
                    <div className="flex items-center justify-center gap-0.5">
                      <Link
                        to={`/settings/users/${u.user_id}?view=1`}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-brand"
                        title="View"
                        aria-label="View"
                      >
                        <IconEye width={18} height={18} />
                      </Link>
                      {!u.is_super_admin ? (
                        <Link
                          to={`/settings/users/${u.user_id}`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-brand"
                          title="Edit"
                          aria-label="Edit"
                        >
                          <IconPencil width={18} height={18} />
                        </Link>
                      ) : (
                        <span className="h-9 w-9" />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  )
}

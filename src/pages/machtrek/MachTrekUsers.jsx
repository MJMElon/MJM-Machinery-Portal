import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card, Modal, Spinner } from '../../components/ui.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { supabase } from '../../lib/supabase.js'
import { linkOffice, machineLabel } from '../../../machtrek/cmmsLink.js'

// MachTrek → User setting: the people given MachTrek (Mantap: MANTAP User Setting →
// MachTrek), and the machines each one drives. A person only sees their own machines
// on the phone. The machines are Machinery Profile's own driver list, so a change
// here shows there too. Needs migration 20270304120000_machtrek_in_cmms.sql.
const ROLE = { operator: ['Operator', 'blue'], siteadmin: ['Site admin', 'amber'] }

export default function MachTrekUsers() {
  const { current } = useCompany()
  const [state, setState] = useState({ loading: true, users: [], machines: [], error: '' })
  const [editing, setEditing] = useState(null)

  const load = useCallback(async () => {
    if (!current) return
    const [u, m] = await Promise.all([
      supabase.rpc('machinery_machtrek_users', { p_company: current.id }),
      supabase.from('machinery_machines').select('*').eq('company_id', current.id).order('name')
    ])
    const missing = u.error && ['PGRST202', '42883'].includes(u.error.code)
    setState({
      loading: false,
      users: u.data || [],
      machines: (m.data || []).filter((x) => x.is_active !== false),
      error: missing ? 'Database not up to date. Run the MachTrek SQL (20270304120000_machtrek_in_cmms.sql) in Supabase.' : u.error?.message || m.error?.message || ''
    })
  }, [current])
  useEffect(() => {
    setState((s) => ({ ...s, loading: true }))
    load()
  }, [load])

  const byId = useMemo(() => new Map(state.machines.map((m) => [m.id, m])), [state.machines])

  if (state.loading)
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )

  return (
    <div className="space-y-4 pb-6">
      <div>
        <h1 className="text-lg font-bold text-slate-800">User setting</h1>
        <p className="text-sm text-slate-500">
          {current?.name} · the people given MachTrek, and the machines each one drives. An operator only sees their own machines.
        </p>
      </div>
      {state.error && <Card className="border-red-200 bg-red-50 p-4 text-sm text-red-700">{state.error}</Card>}
      <Card className="overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Person</th>
              <th className="px-4 py-2.5">MachTrek</th>
              <th className="px-4 py-2.5">Machines</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {state.users.map((u) => {
              const role = ROLE[u.role]
              const mine = (u.machine_ids || []).map((id) => byId.get(id)).filter(Boolean)
              return (
                <tr key={u.user_id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-800">{u.full_name}</p>
                    {u.login && u.login !== u.full_name && <p className="text-xs text-slate-500">{u.login}</p>}
                  </td>
                  <td className="px-4 py-3">
                    {role ? <Badge color={role[1]}>{role[0]}</Badge> : <span className="text-xs text-slate-500">Not given yet</span>}
                  </td>
                  <td className="px-4 py-3">
                    {mine.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {mine.map((m) => (
                          <span key={m.id} className="rounded-full bg-brand-light px-2.5 py-1 text-xs font-semibold text-brand-dark">
                            {machineLabel(m)}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-slate-500">No machine yet</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button size="sm" variant="secondary" onClick={() => setEditing(u)}>
                      Set machines
                    </Button>
                  </td>
                </tr>
              )
            })}
            {!state.users.length && !state.error && (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-sm text-slate-500">
                  Nobody yet. Give a person MachTrek in MANTAP User Setting; they appear here after they open Mantap once.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
      <p className="text-xs text-slate-500">
        Who gets MachTrek, and as operator or site admin, is set in MANTAP User Setting. A person appears here after they have opened Mantap once
        since then. People marked “Not given yet” are drivers set in Machinery Profile.
      </p>
      <MachinePicker
        key={editing?.user_id || 'closed'}
        user={editing}
        company={current}
        machines={state.machines}
        users={state.users}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          setEditing(null)
          await load()
          // MachTrek's own copy (what the phones sync) follows Machinery Profile
          linkOffice([current]).catch(() => {})
        }}
      />
    </div>
  )
}

function MachinePicker({ user, company, machines, users, onClose, onSaved }) {
  const [picked, setPicked] = useState(() => new Set(user?.machine_ids || []))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  if (!user) return null
  const nameOf = new Map(users.map((u) => [u.user_id, u.full_name]))
  const shown = machines.filter((m) => !q.trim() || machineLabel(m).toLowerCase().includes(q.trim().toLowerCase()))
  const toggle = (id) =>
    setPicked((p) => {
      const n = new Set(p)
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
  async function save() {
    setBusy(true)
    setError('')
    const { error } = await supabase.rpc('machinery_machtrek_set_machines', { p_company: company.id, p_user: user.user_id, p_machines: [...picked] })
    if (error) {
      setError(error.message)
      setBusy(false)
      return
    }
    onSaved()
  }
  return (
    <Modal open onClose={onClose} title={`Machines of ${user.full_name}`}>
      <div className="space-y-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search machine"
          className="h-11 w-full rounded-xl border border-slate-300 px-3"
        />
        <div className="max-h-[50vh] space-y-1 overflow-auto rounded-xl border border-slate-200 p-2">
          {shown.map((m) => {
            const others = (m.driver_ids || []).filter((id) => id !== user.user_id).map((id) => nameOf.get(id) || 'someone else')
            return (
              <label key={m.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-slate-50">
                <input type="checkbox" className="h-5 w-5" checked={picked.has(m.id)} onChange={() => toggle(m.id)} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-slate-800">{machineLabel(m)}</span>
                  {others.length > 0 && <span className="block truncate text-xs text-slate-500">Also driven by {others.join(', ')}</span>}
                </span>
              </label>
            )
          })}
          {!shown.length && <p className="p-3 text-sm text-slate-500">No machine found. Machines are added in Machinery Profile.</p>}
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button full onClick={save} disabled={busy}>
          {busy ? 'Saving…' : `Save (${picked.size} machine${picked.size === 1 ? '' : 's'})`}
        </Button>
      </div>
    </Modal>
  )
}

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card, Modal, Spinner } from '../../components/ui.jsx'
import { IconPencil, IconPlus, IconX } from '../../components/icons.jsx'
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
      <h1 className="text-lg font-bold text-slate-800">User setting</h1>
      {state.error && <Card className="border-red-200 bg-red-50 p-4 text-sm text-red-700">{state.error}</Card>}
      <Card className="overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Person</th>
              <th className="px-4 py-2.5">User ID</th>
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
                  <td className="px-4 py-3 font-semibold text-slate-800">{u.full_name}</td>
                  <td className="px-4 py-3 text-slate-600">{u.login !== u.full_name ? u.login : ''}</td>
                  <td className="px-4 py-3">
                    {role ? <Badge color={role[1]}>{role[0]}</Badge> : <span className="text-xs text-slate-500">Not shown</span>}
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
                    <button type="button" onClick={() => setEditing(u)} title="Edit" aria-label={`Edit ${u.full_name}`} className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-brand">
                      <IconPencil width={18} height={18} />
                    </button>
                  </td>
                </tr>
              )
            })}
            {!state.users.length && !state.error && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">
                  Nobody yet. Mantap worker logins of this company appear here after they open Mantap once.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
      <UserEditor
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

// Order of the machines to choose from: heavy machine, lorry, tractor, light vehicle, then
// generator sets, water pumps, and everything else by name.
const TYPE_ORDER = [/^HEAVY MACHINE/, /^LORRY|^VAN\b/, /^TRACTOR/, /^LIGHT VEHICLE/, /^GENERATOR|^GENSET/, /^WATER PUMP/]
const typeName = (m) => String(m.machine_type || '').trim().toUpperCase()
const typeRank = (m) => {
  const i = TYPE_ORDER.findIndex((r) => r.test(typeName(m)))
  return i >= 0 ? i : TYPE_ORDER.length
}
const byType = (a, b) => typeRank(a) - typeRank(b) || typeName(a).localeCompare(typeName(b)) || machineLabel(a).localeCompare(machineLabel(b), undefined, { numeric: true })

// One person: name, e-mail / user ID, the machines they drive ("+" opens the company's machines
// to add more) and whether MachTrek shows for them in Mantap. Saved together.
function UserEditor({ user, company, machines, users, onClose, onSaved }) {
  const [picked, setPicked] = useState(() => new Set(user?.machine_ids || []))
  const [show, setShow] = useState(Boolean(user?.show_mantap))
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  if (!user) return null
  const nameOf = new Map(users.map((u) => [u.user_id, u.full_name]))
  const mine = machines.filter((m) => picked.has(m.id)).sort(byType)
  const shown = machines.filter((m) => !q.trim() || `${machineLabel(m)} ${m.machine_type || ''}`.toLowerCase().includes(q.trim().toLowerCase())).sort(byType)
  const toggle = (id) =>
    setPicked((p) => {
      const n = new Set(p)
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
  const before = new Set(user.machine_ids || [])
  const dirty = show !== Boolean(user.show_mantap) || picked.size !== before.size || [...picked].some((id) => !before.has(id))
  async function save() {
    setBusy(true)
    setError('')
    const a = await supabase.rpc('machinery_machtrek_set_machines', { p_company: company.id, p_user: user.user_id, p_machines: [...picked] })
    const b = a.error ? a : show !== Boolean(user.show_mantap) ? await supabase.rpc('machinery_machtrek_set_show', { p_company: company.id, p_user: user.user_id, p_show: show }) : a
    const err = a.error || b.error
    if (err) {
      setError(['PGRST202', '42883'].includes(err.code) ? 'Database not up to date. Run 20270308120000_machtrek_show_on_mantap.sql in Supabase.' : err.message)
      setBusy(false)
      return
    }
    onSaved()
  }
  const close = () => (!dirty || window.confirm('You have changes that are not saved. Discard the changes?')) && onClose()
  const line = 'grid grid-cols-[110px_1fr] items-start gap-3 border-b border-slate-100 py-2.5 text-sm'
  return (
    <Modal open wide onClose={close} title="Edit user">
      <div>
        <div className={line}>
          <span className="font-semibold text-slate-500">Name</span>
          <span className="font-semibold text-slate-900">{user.full_name}</span>
        </div>
        <div className={line}>
          <span className="font-semibold text-slate-500">Email / User ID</span>
          <span className="break-words text-slate-800">{user.login || '—'}</span>
        </div>
        <div className={line}>
          <span className="pt-1.5 font-semibold text-slate-500">Machine list</span>
          <div>
            <div className="flex items-start gap-2">
              <div className="flex min-h-9 flex-1 flex-wrap items-center gap-1.5">
                {mine.map((m) => (
                  <span key={m.id} className="inline-flex items-center gap-1 rounded-full bg-brand-light py-1 pl-2.5 pr-1 text-xs font-semibold text-brand-dark">
                    {machineLabel(m)}
                    <button type="button" onClick={() => toggle(m.id)} className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-white/70" aria-label={`Remove ${machineLabel(m)}`} title="Remove">
                      <IconX width={12} height={12} />
                    </button>
                  </span>
                ))}
                {!mine.length && <span className="text-xs text-slate-500">No machine yet</span>}
              </div>
              <button
                type="button"
                onClick={() => setAdding((v) => !v)}
                aria-pressed={adding}
                aria-label="Add machines"
                title="Add machines"
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${adding ? 'border-brand bg-brand text-white' : 'border-slate-300 text-slate-700 hover:border-brand hover:text-brand'}`}
              >
                <IconPlus width={16} height={16} />
              </button>
            </div>
            {adding && (
              <div className="mt-2 space-y-2">
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search machine" className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm" />
                <div className="max-h-[40vh] overflow-auto rounded-xl border border-slate-200 p-1.5">
                  {shown.map((m, i) => {
                    const others = (m.driver_ids || []).filter((id) => id !== user.user_id).map((id) => nameOf.get(id) || 'someone else')
                    const head = i === 0 || typeName(shown[i - 1]) !== typeName(m)
                    return (
                      <div key={m.id}>
                        {head && <p className="px-2 pb-0.5 pt-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">{typeName(m) || 'No type'}</p>}
                        <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50">
                          <input type="checkbox" className="h-5 w-5" checked={picked.has(m.id)} onChange={() => toggle(m.id)} />
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">{machineLabel(m)}</span>
                          {others.length > 0 && <span className="shrink-0 truncate text-xs text-slate-500" title="Also driven by">{others.join(', ')}</span>}
                        </label>
                      </div>
                    )
                  })}
                  {!shown.length && <p className="p-3 text-sm text-slate-500">No machine found. Machines are added in Machinery Profile.</p>}
                </div>
              </div>
            )}
          </div>
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 py-2.5 text-sm font-semibold text-slate-800">
          <input type="checkbox" className="h-5 w-5" checked={show} onChange={(e) => setShow(e.target.checked)} />
          Show on Mantap app
        </label>
        {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy || !dirty}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, Card, Modal, Spinner } from '../../components/ui.jsx'
import { IconPencil, IconPlus, IconX } from '../../components/icons.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { supabase } from '../../lib/supabase.js'
import { listLocations } from '../../lib/companies.js'
import { linkOffice, machineLabel } from '../../../machtrek/cmmsLink.js'
import { db } from '../../../machtrek/db/database.js'
import { setPersonPay } from '../../../machtrek/db/repo.js'

// MachTrek → User setting: office logins with MachTrek in CMMS 2 User Access (Intranet user) and the
// worker logins of the Mantap / Nursery app; nobody else. (Mantap: MANTAP User Setting →
// MachTrek), and the machines each one drives. A person only sees their own machines
// on the phone. The machines are Machinery Profile's own driver list, so a change
// here shows there too. Needs migration 20270304120000_machtrek_in_cmms.sql.
// the name alone: without the bracket some logins carry after it
const plainName = (n) => String(n || '').replace(/\s*[(\[][^)\]]*[)\]]\s*$/, '').trim() || String(n || '')

export default function MachTrekUsers() {
  const { current } = useCompany()
  const [state, setState] = useState({ loading: true, users: [], machines: [], error: '' })
  const [editing, setEditing] = useState(null)
  const [locations, setLocations] = useState([]) // the company's locations, each with its business
  const [where, setWhere] = useState('') // '' all · 'b:<business>' · 'l:<location name>' · 'none'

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
    if (current) listLocations(current.id).then(setLocations).catch(() => setLocations([]))
  }, [load, current])

  // A person's locations come from Mantap / Nursery (by name); the business is that of the company's location of the same name.
  const norm = (v) => String(v || '').trim().toLowerCase()
  const locOf = useMemo(() => {
    const m = new Map()
    for (const l of locations) for (const n of [l.name, l.short_name]) if (n) m.set(norm(n), l)
    return m
  }, [locations])
  const businessOf = (name) => locOf.get(norm(name))?.business || ''
  // Where a person comes from: an office login with MachTrek in CMMS 2 User Access, or a worker
  // login of the Mantap / Nursery app (Nursery when their location is of the Nursery business).
  const from = (u) =>
    u.source === 'intranet'
      ? ['Intranet user', 'violet']
      : u.source === 'nursery' || (u.locations || []).some((n) => /nursery/i.test(businessOf(n)))
      ? ['Nursery app user', 'green']
      : ['Mantap app user', 'blue']
  const businesses = [...new Set(locations.map((l) => l.business).filter(Boolean))].sort()
  const locNames = [...new Set([...locations.map((l) => l.name), ...state.users.flatMap((u) => u.locations || [])].filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const shownUsers = state.users.filter((u) => {
    const mine = u.locations || []
    if (!where) return true // (the list has no Location column; the filter still narrows it)
    if (where === 'none') return mine.length === 0
    if (where.startsWith('b:')) return mine.some((n) => businessOf(n) === where.slice(2))
    return mine.some((n) => norm(n) === norm(where.slice(2)))
  })

  if (state.loading)
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )

  return (
    <div className="space-y-4 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-bold text-slate-800">User setting</h1>
        <select value={where} onChange={(e) => setWhere(e.target.value)} aria-label="Location" className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm">
          <option value="">All locations ({state.users.length})</option>
          {businesses.map((b) => (
            <option key={'b' + b} value={'b:' + b}>
              {b} (all its locations)
            </option>
          ))}
          {locNames.map((n) => (
            <option key={'l' + n} value={'l:' + n}>
              {n}
              {businessOf(n) ? ` · ${businessOf(n)}` : ''}
            </option>
          ))}
          <option value="none">No location (office logins)</option>
        </select>
      </div>
      {state.error && <Card className="border-red-200 bg-red-50 p-4 text-sm text-red-700">{state.error}</Card>}
      <Card className="overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="w-48 px-4 py-2.5">From</th>
              <th className="px-4 py-2.5">User</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shownUsers.map((u) => {
              return (
                <tr key={u.user_id}>
                  <td className="px-4 py-3">
                    <Badge color={from(u)[1]}>{from(u)[0]}</Badge>
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-800">{plainName(u.full_name)}</td>
                  <td className="px-4 py-3 text-right">
                    <button type="button" onClick={() => setEditing(u)} title="Edit" aria-label={`Edit ${plainName(u.full_name)}`} className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-brand">
                      <IconPencil width={18} height={18} />
                    </button>
                  </td>
                </tr>
              )
            })}
            {!shownUsers.length && !state.error && (
              <tr>
                <td colSpan={3} className="px-4 py-8 text-center text-sm text-slate-500">
                  {state.users.length ? 'Nobody at this location.' : 'Nobody yet. Listed here: office logins with MachTrek ticked in CMMS 2 User Access, and the Mantap / Nursery app logins of this company.'}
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
        businessOf={businessOf}
        locIdOf={(n) => locOf.get(norm(n))?.id || null}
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
function UserEditor({ user, company, machines, users, businessOf, locIdOf, onClose, onSaved }) {
  const [picked, setPicked] = useState(() => new Set(user?.machine_ids || []))
  const [show, setShow] = useState(Boolean(user?.show_mantap)) // Show on: Mantap app
  const [showN, setShowN] = useState(Boolean(user?.show_nursery)) // Show on: Nursery app
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [everywhere, setEverywhere] = useState(false) // the machines of every location, not only the person's
  // Pay (payroll + claim form): the MachTrek operator record of this person
  const [pay, setPay] = useState({ basicSalary: '', phoneAllowance: '', dieselSubsidy: '' })
  const [payBefore, setPayBefore] = useState({ basicSalary: '', phoneAllowance: '', dieselSubsidy: '' })
  useEffect(() => {
    if (!user) return
    db.operators.get(user.user_id).then((o) => {
      const v = (x) => (x == null ? '' : String(x))
      const p = { basicSalary: v(o?.basicSalary), phoneAllowance: v(o?.phoneAllowance), dieselSubsidy: v(o?.dieselSubsidy) }
      setPay(p)
      setPayBefore(p)
    })
  }, [user])
  if (!user) return null
  // The machines to choose from: those at the person's own locations (Mantap / Nursery), when
  // they have locations that are locations of this company; else every machine of the company.
  const myLocs = new Set((user.locations || []).map((n) => locIdOf?.(n)).filter(Boolean))
  const byLocation = myLocs.size > 0 && !everywhere
  const atMine = (m) => !byLocation || myLocs.has(m.location_id)
  const nameOf = new Map(users.map((u) => [u.user_id, plainName(u.full_name)]))
  const mine = machines.filter((m) => picked.has(m.id)).sort(byType)
  const shown = machines.filter((m) => atMine(m) && (!q.trim() || `${machineLabel(m)} ${m.reg_no || ''} ${m.machine_type || ''}`.toLowerCase().includes(q.trim().toLowerCase()))).sort(byType)
  const toggle = (id) =>
    setPicked((p) => {
      const n = new Set(p)
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
  const before = new Set(user.machine_ids || [])
  const payDirty = Object.keys(pay).some((k) => pay[k] !== payBefore[k])
  const dirty = payDirty || show !== Boolean(user.show_mantap) || showN !== Boolean(user.show_nursery) || picked.size !== before.size || [...picked].some((id) => !before.has(id))
  async function save() {
    setBusy(true)
    setError('')
    const a = await supabase.rpc('machinery_machtrek_set_machines', { p_company: company.id, p_user: user.user_id, p_machines: [...picked] })
    const setOn = (system, v) => supabase.rpc('machinery_machtrek_set_show_on', { p_company: company.id, p_user: user.user_id, p_system: system, p_show: v })
    const b = a.error ? a : show !== Boolean(user.show_mantap) ? await setOn('mantap', show) : a
    const c = a.error || b.error ? b : showN !== Boolean(user.show_nursery) ? await setOn('nursery', showN) : b
    const err = a.error || b.error || c.error
    if (err) {
      setError(['PGRST202', '42883'].includes(err.code) ? 'Database not up to date. Run 20270311120000_machtrek_show_on_apps.sql in Supabase.' : err.message)
      setBusy(false)
      return
    }
    if (payDirty) await setPersonPay(user.user_id, { name: plainName(user.full_name), companyId: company.id, ...pay })
    onSaved()
  }
  const close = () => (!dirty || window.confirm('You have changes that are not saved. Discard the changes?')) && onClose()
  // minmax(0, 1fr): a long machine row wraps inside the window instead of widening it
  const line = 'grid grid-cols-[110px_minmax(0,1fr)] items-start gap-3 border-b border-slate-100 py-2.5 text-sm'
  return (
    <Modal open wide onClose={close} title="Edit user">
      <div>
        <div className={line}>
          <span className="font-semibold text-slate-500">Name</span>
          <span className="font-semibold text-slate-900">{plainName(user.full_name)}</span>
        </div>
        <div className={line}>
          <span className="font-semibold text-slate-500">Email / User ID</span>
          <span className="break-words text-slate-800">{user.login || '—'}</span>
        </div>
        <div className={line}>
          <span className="font-semibold text-slate-500">Location</span>
          <span className="text-slate-800">
            {(user.locations || []).length
              ? (user.locations || []).map((n) => (
                  <span key={n} className="block">
                    {n}
                    {businessOf(n) && <span className="text-xs text-slate-500"> · {businessOf(n)}</span>}
                  </span>
                ))
              : '—'}
          </span>
        </div>
        <div className={line}>
          <span className="pt-1.5 font-semibold text-slate-500">Machine list</span>
          <div className="min-w-0">
            <div className="flex items-start gap-2">
              <div className="flex min-h-9 min-w-0 flex-1 flex-wrap items-center gap-1.5">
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
                {myLocs.size > 0 && (
                  <label className="flex cursor-pointer items-center gap-2 px-1 text-xs font-medium text-slate-600">
                    <input type="checkbox" className="h-4 w-4" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />
                    Show machines of every location (not only this person's)
                  </label>
                )}
                <div className="max-h-[40vh] overflow-y-auto overflow-x-hidden rounded-xl border border-slate-200 p-1.5">
                  {shown.map((m, i) => {
                    const others = (m.driver_ids || []).filter((id) => id !== user.user_id).map((id) => nameOf.get(id) || 'someone else')
                    const head = i === 0 || typeName(shown[i - 1]) !== typeName(m)
                    return (
                      <div key={m.id}>
                        {head && <p className="px-2 pb-0.5 pt-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">{typeName(m) || 'No type'}</p>}
                        <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50">
                          <input type="checkbox" className="h-5 w-5" checked={picked.has(m.id)} onChange={() => toggle(m.id)} />
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">
                            {machineLabel(m)}
                            {/* the car plate, when there is one, small and lighter */}
                            {m.reg_no && m.reg_no !== m.name && <span className="ml-2 text-xs font-normal text-slate-400">{m.reg_no}</span>}
                          </span>
                          {others.length > 0 && <span className="min-w-0 max-w-[40%] truncate text-right text-xs text-slate-500" title={`Also driven by ${others.join(', ')}`}>{others.join(', ')}</span>}
                        </label>
                      </div>
                    )
                  })}
                  {!shown.length && (
                    <p className="p-3 text-sm text-slate-500">
                      {byLocation && !q.trim() ? 'No machine at this person’s location. Give the machines a location in Machinery Profile, or tick “Show machines of every location”.' : 'No machine found. Machines are added in Machinery Profile.'}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        {/* Show on: which phone app shows MachTrek for this person */}
        <div className={line.replace('border-b border-slate-100 ', '')}>
          <span className="pt-2 font-semibold text-slate-500">Show on</span>
          <div className="flex flex-wrap gap-x-6">
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-semibold text-slate-800">
              <input type="checkbox" className="h-5 w-5" checked={show} onChange={(e) => setShow(e.target.checked)} />
              Mantap app
            </label>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-semibold text-slate-800">
              <input type="checkbox" className="h-5 w-5" checked={showN} onChange={(e) => setShowN(e.target.checked)} />
              Nursery app
            </label>
          </div>
        </div>
        {/* Pay: shows in this person's payroll and claim form when filled */}
        <div className="grid grid-cols-1 gap-3 border-t border-slate-100 py-3 sm:grid-cols-3">
          {[
            ['basicSalary', 'Basic salary', 'Gaji Bulanan in claim form'],
            ['phoneAllowance', 'Phone allowance', 'Elaun telefon in claim form'],
            ['dieselSubsidy', 'Diesel subsidy', 'Subsidi diesel in claim form']
          ].map(([k, label, hint]) => (
            <label key={k} className="block">
              <span className="text-sm font-semibold text-slate-700">{label}</span>
              <input
                value={pay[k]}
                onChange={(e) => setPay((p) => ({ ...p, [k]: e.target.value.replace(/[^0-9.]/g, '') }))}
                inputMode="decimal"
                placeholder="0.00"
                className="mt-1 h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
              />
              <span className="mt-0.5 block text-xs text-slate-500">{hint}</span>
            </label>
          ))}
        </div>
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

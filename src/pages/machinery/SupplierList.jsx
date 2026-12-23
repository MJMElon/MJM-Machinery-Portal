import { useCallback, useEffect, useState } from 'react'
import PageHeader from '../../components/PageHeader.jsx'
import { Button, Card, Field, Modal, Spinner, TextArea, TextInput } from '../../components/ui.jsx'
import { IconEye, IconPencil, IconPlus, IconTrash } from '../../components/icons.jsx'
import { catalogChoices, deleteSupplier, getMachineCatalog, listMachines, listSuppliers, saveSupplier, useCmmsAccess } from '../../lib/cmms.js'
import { useCompany } from '../../lib/CompanyContext.jsx'

// Suppliers / workshops and the machines each one handles. The machine list is
// what lets a case propose the right supplier.
export default function SupplierList() {
  const { current } = useCompany()
  const access = useCmmsAccess(current?.id)
  const [suppliers, setSuppliers] = useState([])
  const [machines, setMachines] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null) // supplier, or {} for new
  const [viewing, setViewing] = useState(null) // the supplier opened with the eye icon

  const load = useCallback(async () => {
    if (!current) return
    try {
      const [s, m] = await Promise.all([listSuppliers(current.id), listMachines(current.id)])
      setSuppliers(s)
      setMachines(m)
      setError('')
    } catch (e) {
      setError(e.message || 'Could not load suppliers.')
    } finally {
      setLoading(false)
    }
  }, [current])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  const machineName = (id) => machines.find((m) => m.id === id)?.name

  const handled = (s) => (s.machine_ids || []).map((id) => machineName(id) || 'Removed machine')
  async function remove(s) {
    if (!window.confirm(`Delete supplier "${s.name}"?`)) return
    try {
      await deleteSupplier(s.id)
      setViewing(null)
      await load()
    } catch (e) {
      setError(e.message || 'Could not delete.')
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Supplier / Workshop Profile List"
        right={
          access.can_suppliers && (
            <Button onClick={() => setEditing({})}>
              <IconPlus width={18} height={18} /> Add supplier
            </Button>
          )
        }
      />
      {error && <p className="rounded-xl bg-red-100 p-3 text-sm text-red-700">{error}</p>}

      <Card className="overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3">
          <h3 className="font-semibold text-slate-800">Listing</h3>
        </div>
        {loading ? (
          <div className="flex justify-center py-12 text-brand">
            <Spinner className="h-7 w-7" />
          </div>
        ) : suppliers.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">No suppliers yet. Add the workshops and suppliers you send repairs to, and the machines each one handles.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] table-fixed text-sm">
              <colgroup>
                <col className="w-16" />
                <col className="w-[28%]" />
                <col />
                <col className="w-[24%]" />
                <col className="w-24" />
              </colgroup>
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="px-5 py-2.5">No.</th>
                  <th className="px-3 py-2.5">Supplier name</th>
                  <th className="px-3 py-2.5">Major (machines handled)</th>
                  <th className="px-3 py-2.5">Services</th>
                  <th className="px-3 py-2.5 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppliers.map((s, i) => (
                  <tr key={s.id} className="hover:bg-slate-50/60">
                    <td className="px-5 py-3 font-semibold tabular-nums text-slate-500">{i + 1}</td>
                    <td className="break-words px-3 py-3">
                      <button type="button" onClick={() => setViewing(s)} className="text-left font-semibold text-slate-800 hover:text-brand">
                        {s.name}
                      </button>
                    </td>
                    <td className="px-3 py-3">
                      {handled(s).length === 0 ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {handled(s).map((n, k) => (
                            <span key={k} className="rounded-full bg-brand-light px-2.5 py-0.5 text-xs font-semibold text-brand-dark">
                              {n}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="break-words px-3 py-3 text-slate-700">{s.services || '—'}</td>
                    <td className="px-3 py-3 text-center">
                      <button type="button" onClick={() => setViewing(s)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-brand" title="View" aria-label={`View ${s.name}`}>
                        <IconEye width={18} height={18} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {viewing && !editing && (
        <Modal open wide onClose={() => setViewing(null)} title={viewing.name}>
          <dl className="space-y-2 text-sm">
            <Line label="Services" value={viewing.services || '—'} />
            <Line label="Contact" value={viewing.contact_person || '—'} />
            <Line
              label="Phone"
              value={
                viewing.phone ? (
                  <a href={`https://wa.me/${viewing.phone.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">
                    {viewing.phone}
                  </a>
                ) : (
                  '—'
                )
              }
            />
            <Line
              label="Email"
              value={
                viewing.email ? (
                  <a href={`mailto:${viewing.email}`} className="text-brand hover:underline">
                    {viewing.email}
                  </a>
                ) : (
                  '—'
                )
              }
            />
            <Line label="Notes" value={viewing.notes || '—'} />
            <Line
              label="Machines handled"
              value={
                handled(viewing).length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {handled(viewing).map((n, k) => (
                      <span key={k} className="rounded-full bg-brand-light px-2.5 py-0.5 text-xs font-semibold text-brand-dark">
                        {n}
                      </span>
                    ))}
                  </div>
                ) : (
                  'None selected'
                )
              }
            />
          </dl>
          <div className="mt-5 flex justify-end gap-2">
            {access.can_suppliers && (
              <>
                <Button size="sm" variant="secondary" onClick={() => remove(viewing)}>
                  <IconTrash width={16} height={16} /> Delete
                </Button>
                <Button size="sm" onClick={() => setEditing(viewing)}>
                  <IconPencil width={16} height={16} /> Edit
                </Button>
              </>
            )}
            <Button size="sm" variant="secondary" onClick={() => setViewing(null)}>
              Close
            </Button>
          </div>
        </Modal>
      )}

      {editing && (
        <SupplierForm
          supplier={editing}
          machines={machines}
          onClose={() => setEditing(null)}
          onSave={async (values) => {
            await saveSupplier(current.id, values)
            setViewing(null)
            await load()
          }}
        />
      )}
    </div>
  )
}

function Line({ label, value }) {
  return (
    <div className="grid grid-cols-[130px_1fr] gap-2 border-b border-slate-100 pb-2">
      <dt className="text-slate-400">{label}</dt>
      <dd className="break-words text-slate-800">{value}</dd>
    </div>
  )
}

function SupplierForm({ supplier, machines, onClose, onSave }) {
  const [v, setV] = useState({
    name: supplier.name || '',
    contact_person: supplier.contact_person || '',
    phone: supplier.phone || '',
    email: supplier.email || '',
    services: supplier.services || '',
    notes: supplier.notes || '',
    machine_ids: supplier.machine_ids || []
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // choose the machines by type and brand (Master Setting → Machinery type)
  const [catalog, setCatalog] = useState([])
  const [fType, setFType] = useState('')
  const [fBrand, setFBrand] = useState('')
  useEffect(() => {
    getMachineCatalog().then(setCatalog)
  }, [])
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
  const uniq = (list) => [...new Map(list.map((x) => String(x || '').trim()).filter(Boolean).map((x) => [x.toLowerCase(), x])).values()].sort((a, b) => a.localeCompare(b))
  const shownMachines = machines.filter((m) => (!fType || same(m.machine_type, fType)) && (!fBrand || same(m.brand, fBrand)))
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }))
  const toggle = (id) =>
    setV((x) => ({
      ...x,
      machine_ids: x.machine_ids.includes(id) ? x.machine_ids.filter((m) => m !== id) : [...x.machine_ids, id]
    }))

  async function save() {
    setBusy(true)
    setError('')
    try {
      const t = (s) => s.trim() || null
      await onSave({
        ...(supplier.id ? { id: supplier.id } : {}),
        name: v.name.trim(),
        contact_person: t(v.contact_person),
        phone: t(v.phone),
        email: t(v.email),
        services: t(v.services),
        notes: t(v.notes),
        machine_ids: v.machine_ids
      })
      onClose()
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open wide onClose={onClose} title={supplier.id ? `Edit ${supplier.name}` : 'Add supplier / workshop'}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" required>
            <TextInput value={v.name} onChange={set('name')} placeholder="e.g. Ah Seng Hydraulic Workshop" />
          </Field>
          <Field label="Services">
            <TextInput value={v.services} onChange={set('services')} placeholder="Hydraulics, engine, tyres…" />
          </Field>
          <Field label="Contact person">
            <TextInput value={v.contact_person} onChange={set('contact_person')} />
          </Field>
          <Field label="Phone / WhatsApp">
            <TextInput value={v.phone} onChange={set('phone')} placeholder="60123456789" />
          </Field>
          <Field label="Email">
            <TextInput type="email" value={v.email} onChange={set('email')} placeholder="workshop@example.com" />
          </Field>
        </div>
        <Field label="Notes">
          <TextArea rows={2} value={v.notes} onChange={set('notes')} />
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">Machines handled</p>
          {machines.length === 0 ? (
            <p className="text-sm text-slate-400">Add machines in Machinery Profile first.</p>
          ) : (
            <>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <select value={fType} onChange={(e) => (setFType(e.target.value), setFBrand(''))} className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm" aria-label="Type">
                <option value="">All types</option>
                {uniq([...catalogChoices(catalog).types, ...machines.map((m) => m.machine_type)]).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              <select value={fBrand} onChange={(e) => setFBrand(e.target.value)} className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm" aria-label="Brand">
                <option value="">All brands</option>
                {uniq([...(fType ? catalogChoices(catalog, fType).brands : []), ...machines.filter((m) => !fType || same(m.machine_type, fType)).map((m) => m.brand)]).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              <button type="button" onClick={() => setV((x) => ({ ...x, machine_ids: [...new Set([...x.machine_ids, ...shownMachines.map((m) => m.id)])] }))} disabled={!shownMachines.length} className="h-9 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40">
                Tick all shown ({shownMachines.length})
              </button>
            </div>
            <div className="grid max-h-48 gap-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2 sm:grid-cols-2">
              {shownMachines.map((m) => (
                <label
                  key={m.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[#2563eb]"
                    checked={v.machine_ids.includes(m.id)}
                    onChange={() => toggle(m.id)}
                  />
                  <span className="text-sm font-medium text-slate-800">{m.name}</span>
                  {m.machine_type && <span className="text-xs text-slate-400">{m.machine_type}</span>}
                </label>
              ))}
            </div>
            </>
          )}
        </div>
        {error && <p className="rounded-lg bg-red-100 p-2.5 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" disabled={busy || !v.name.trim()} onClick={save}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

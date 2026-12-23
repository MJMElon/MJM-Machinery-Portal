import { useCallback, useEffect, useState } from 'react'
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
      const [s, m] = await Promise.all([listSuppliers(), listMachines(current.id)])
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

  // what the supplier services: machine types, then brands
  const handled = (s) => [...(s.machine_types || []), ...(s.brands || [])]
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
      {access.can('suppliers', 'add') && (
        <div className="flex justify-end">
          <Button onClick={() => setEditing({})}>
            <IconPlus width={18} height={18} /> Add supplier
          </Button>
        </div>
      )}
      {error && <p className="rounded-xl bg-red-100 p-3 text-sm text-red-700">{error}</p>}

      <Card className="overflow-hidden">
        {loading ? (
          <div className="flex justify-center py-12 text-brand">
            <Spinner className="h-7 w-7" />
          </div>
        ) : suppliers.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">No suppliers yet. Add the workshops and suppliers you send repairs to, and what each one services.</p>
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
                  <th className="px-3 py-2.5">Services (type · brand)</th>
                  <th className="px-3 py-2.5">Contact</th>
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
                    <td className="break-words px-3 py-3 text-slate-700">{[s.contact_person, s.phone].filter(Boolean).join(' · ') || '—'}</td>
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
            <Line label="Company reg. no." value={viewing.reg_no || '—'} />
            <Line label="Contact person" value={viewing.contact_person || '—'} />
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
            <Line label="Address" value={viewing.address || '—'} />
            <Line label="Notes" value={viewing.notes || '—'} />
            <Line label="Other services" value={viewing.services || '—'} />
            <Line
              label="Services"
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
                  'None chosen'
                )
              }
            />
          </dl>
          <div className="mt-5 flex justify-end gap-2">
            {access.can('suppliers', 'delete') && (
              <Button size="sm" variant="secondary" onClick={() => remove(viewing)}>
                <IconTrash width={16} height={16} /> Delete
              </Button>
            )}
            {access.can('suppliers', 'edit') && (
              <Button size="sm" onClick={() => setEditing(viewing)}>
                <IconPencil width={16} height={16} /> Edit
              </Button>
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

function SupplierForm({ supplier, onClose, onSave }) {
  const [v, setV] = useState({
    name: supplier.name || '',
    contact_person: supplier.contact_person || '',
    phone: supplier.phone || '',
    email: supplier.email || '',
    address: supplier.address || '',
    reg_no: supplier.reg_no || '',
    services: supplier.services || '',
    notes: supplier.notes || '',
    machine_types: supplier.machine_types || [],
    brands: supplier.brands || []
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Service section: types and brands from Master Setting → Machinery type
  const [catalog, setCatalog] = useState([])
  useEffect(() => {
    getMachineCatalog().then(setCatalog)
  }, [])
  const uniq = (list) => [...new Map(list.map((x) => String(x || '').trim()).filter(Boolean).map((x) => [x.toLowerCase(), x])).values()].sort((a, b) => a.localeCompare(b))
  const types = uniq([...catalogChoices(catalog).types, ...v.machine_types])
  // the brands of the ticked types (of every type when none is ticked)
  const brands = uniq([...(v.machine_types.length ? v.machine_types.flatMap((t) => catalogChoices(catalog, t).brands) : catalogChoices(catalog).brands), ...v.brands])
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }))
  const toggle = (k, name) => setV((x) => ({ ...x, [k]: x[k].includes(name) ? x[k].filter((n) => n !== name) : [...x[k], name] }))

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
        address: t(v.address),
        reg_no: t(v.reg_no),
        services: t(v.services),
        notes: t(v.notes),
        machine_types: v.machine_types,
        brands: v.brands
      })
      onClose()
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  const chips = (k, list, empty) =>
    list.length === 0 ? (
      <p className="text-sm text-slate-500">{empty}</p>
    ) : (
      <div className="flex flex-wrap gap-1.5">
        {list.map((name) => {
          const on = v[k].includes(name)
          return (
            <button
              key={name}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(k, name)}
              className={`min-h-9 rounded-full border px-3 text-sm font-semibold ${on ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-brand'}`}
            >
              {name}
            </button>
          )
        })}
      </div>
    )

  return (
    <Modal open wide onClose={onClose} title={supplier.id ? `Edit ${supplier.name}` : 'Add supplier / workshop'}>
      <div className="space-y-4">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Details</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" required>
            <TextInput value={v.name} onChange={set('name')} placeholder="e.g. Ah Seng Hydraulic Workshop" />
          </Field>
          <Field label="Company reg. no.">
            <TextInput value={v.reg_no} onChange={set('reg_no')} />
          </Field>
          <Field label="Contact person">
            <TextInput value={v.contact_person} onChange={set('contact_person')} />
          </Field>
          <Field label="Contact person phone (WhatsApp)">
            <TextInput value={v.phone} onChange={set('phone')} placeholder="60123456789" />
          </Field>
          <Field label="Supplier email">
            <TextInput type="email" value={v.email} onChange={set('email')} placeholder="workshop@example.com" />
          </Field>
        </div>
        <Field label="Company address">
          <TextArea rows={2} value={v.address} onChange={set('address')} />
        </Field>
        <Field label="Notes">
          <TextArea rows={2} value={v.notes} onChange={set('notes')} />
        </Field>

        <div className="space-y-3 border-t border-slate-200 pt-4">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Service</p>
          <div>
            <p className="mb-1.5 text-sm font-medium text-slate-700">Type of machine</p>
            {chips('machine_types', types, 'No machine types yet. Add them in Master Setting → Machinery Type Master Setting.')}
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium text-slate-700">Brand</p>
            {chips('brands', brands, v.machine_types.length ? 'No brands under the chosen types in Master Setting.' : 'No brands yet. Add them in Master Setting → Machinery Type Master Setting.')}
          </div>
          <Field label="Other services">
            <TextInput value={v.services} onChange={set('services')} placeholder="Hydraulics, engine, tyres…" />
          </Field>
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

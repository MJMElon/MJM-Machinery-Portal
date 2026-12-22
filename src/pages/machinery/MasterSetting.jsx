import { useEffect, useState } from 'react'
import { Button, Card, Modal, Spinner } from '../../components/ui.jsx'
import { IconPencil, IconTrash } from '../../components/icons.jsx'
import { canEditBenchmarks, deleteInsurer, listBenchmarks, listInsurers, saveBenchmarks, saveInsurer } from '../../lib/cmms.js'

// Machinery Manage → Master setting.
//   Benchmark  the standard time for each kind of work (Service Request, Minor repair, Major
//              repair, …): add, rename, change the hours, remove, and move up / down. "Default
//              for" makes it the benchmark of every case of that type that has none chosen
//              (the first one in the list wins). One list for all companies.
//   Insurance company  the insurance companies the machines are insured with, and who to
//              contact at each. Chosen on an insurance renewal (Machinery Renewal). One list
//              for all companies.
// Benchmark changes stay on the page until Save.
const TYPES = [
  ['', '—'],
  ['repair_request', 'Repair requests'],
  ['service_request', 'Service requests']
]
const blank = () => ({ key: Math.random().toString(36).slice(2), id: null, name: '', target: '', unit: 'h', applies_to: '' })
// shown in days when it is whole days of 24 h or more
const toRow = (b) => {
  const h = Number(b.target_hours)
  const days = h >= 24 && h % 24 === 0
  return { key: b.id, id: b.id, name: b.name, target: String(days ? h / 24 : h), unit: days ? 'd' : 'h', applies_to: b.applies_to || '' }
}

export default function MasterSetting() {
  const [rows, setRows] = useState(null)
  const [saved, setSaved] = useState('[]')
  const [admin, setAdmin] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const load = () =>
    listBenchmarks()
      .then((list) => {
        const r = list.map(toRow)
        setRows(r)
        setSaved(JSON.stringify(r))
      })
      .catch((e) => (setError(e.message), setRows([])))
  useEffect(() => {
    load()
    canEditBenchmarks().then(setAdmin)
  }, [])

  const set = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const move = (i, d) =>
    setRows((rs) => {
      const n = [...rs]
      const [x] = n.splice(i, 1)
      n.splice(i + d, 0, x)
      return n
    })
  const changed = rows && JSON.stringify(rows) !== saved
  const bad = (rows || []).find((r) => !r.name.trim() || !(Number(r.target) > 0))
  const dupe = (rows || []).find((r, i) => rows.findIndex((x) => x.name.trim().toLowerCase() === r.name.trim().toLowerCase()) !== i)

  async function save() {
    setBusy(true)
    setError('')
    setNote('')
    try {
      await saveBenchmarks(rows.map((r) => ({ id: r.id, name: r.name.trim(), target_hours: Number(r.target) * (r.unit === 'd' ? 24 : 1), applies_to: r.applies_to || null })))
      await load()
      setNote('Saved.')
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  const input = 'h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-50'
  return (
    <div className="max-w-4xl space-y-5">
      <Card className="p-5 sm:p-6">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">Benchmark</h2>
          {admin && changed && (
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => setRows(JSON.parse(saved))} disabled={busy}>
                Cancel
              </Button>
              <Button size="sm" onClick={save} disabled={busy || Boolean(bad) || Boolean(dupe)}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          )}
        </div>
        <p className="mb-4 text-sm text-slate-500">
          The standard time for each kind of work. Every repair and service request is measured against one: the one chosen on the case, or else the default for its type. The status dashboard shows the jobs that take longer.
        </p>
        {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {note && !changed && <p className="mb-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{note}</p>}
        {rows == null ? (
          <div className="flex justify-center py-8 text-brand">
            <Spinner className="h-6 w-6" />
          </div>
        ) : (
          <>
            <div className="hidden grid-cols-[2rem_1fr_9rem_10rem_4.5rem] gap-2 px-1 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400 sm:grid">
              <span />
              <span>Work</span>
              <span>Standard time</span>
              <span>Default for</span>
              <span />
            </div>
            <ul className="space-y-2">
              {rows.map((r, i) => (
                <li key={r.key} className="grid grid-cols-[2rem_1fr] gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-2 sm:grid-cols-[2rem_1fr_9rem_10rem_4.5rem] sm:items-center sm:border-0 sm:bg-transparent sm:p-1">
                  <span className="text-center text-sm font-semibold tabular-nums text-slate-400">{i + 1}</span>
                  <input value={r.name} disabled={!admin} onChange={(e) => set(r.key, { name: e.target.value })} placeholder="e.g. Minor repair" maxLength={60} className={input} />
                  <div className="col-start-2 flex sm:col-start-auto">
                    <input value={r.target} disabled={!admin} onChange={(e) => set(r.key, { target: e.target.value.replace(/[^\d.]/g, '') })} inputMode="decimal" placeholder="72" className={`${input} w-full min-w-0 rounded-r-none text-right tabular-nums`} />
                    <select value={r.unit} disabled={!admin} onChange={(e) => set(r.key, { unit: e.target.value })} className={`${input} -ml-px rounded-l-none px-2`}>
                      <option value="h">hours</option>
                      <option value="d">days</option>
                    </select>
                  </div>
                  <select value={r.applies_to} disabled={!admin} onChange={(e) => set(r.key, { applies_to: e.target.value })} className={`${input} col-start-2 sm:col-start-auto`} title="Cases of this type with no benchmark chosen use the first one set as their default">
                    {TYPES.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                  {admin && (
                    <div className="col-start-2 flex justify-end gap-0.5 sm:col-start-auto">
                      <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="rounded-md px-1.5 py-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30" aria-label="Move up">
                        ↑
                      </button>
                      <button type="button" disabled={i === rows.length - 1} onClick={() => move(i, 1)} className="rounded-md px-1.5 py-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30" aria-label="Move down">
                        ↓
                      </button>
                      <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${r.name || 'row'}`}>
                        <IconTrash width={15} height={15} />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {rows.length === 0 && <p className="py-4 text-center text-sm text-slate-500">No benchmark yet.</p>}
            {admin && (
              <button type="button" onClick={() => setRows((rs) => [...rs, blank()])} className="mt-3 text-sm font-semibold text-brand hover:underline">
                + Add work
              </button>
            )}
            {admin && changed && dupe && <p className="mt-2 text-xs text-red-600">“{dupe.name.trim()}” is in the list twice.</p>}
            {!admin && <p className="mt-3 text-xs text-slate-400">Only a super admin or a Machinery Manage admin can change the benchmarks.</p>}
          </>
        )}
      </Card>
      <Insurers admin={admin} />
    </div>
  )
}

const BLANK = { name: '', contact_person: '', phone: '', email: '', address: '', notes: '' }
const FIELDS = [
  ['name', 'Company name', 120],
  ['contact_person', 'Contact person / agent', 120],
  ['phone', 'Phone / WhatsApp', 60],
  ['email', 'E-mail', 160],
  ['address', 'Address', 500],
  ['notes', 'Notes', 500]
]

function Insurers({ admin }) {
  const [list, setList] = useState(null)
  const [edit, setEdit] = useState(null) // null | a row (BLANK = new)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')

  const load = () =>
    listInsurers()
      .then(setList)
      .catch((e) => (setError(e.message), setList([])))
  useEffect(() => {
    load()
  }, [])

  async function save(e) {
    e.preventDefault()
    if (!edit.name.trim()) return setFormError('Enter the name of the insurance company.')
    setBusy(true)
    setFormError('')
    try {
      const row = { id: edit.id }
      for (const [k] of FIELDS) row[k] = String(edit[k] || '').trim() || null
      await saveInsurer(row)
      await load()
      setEdit(null)
    } catch (e2) {
      setFormError(e2.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }
  async function remove(i) {
    if (!window.confirm(`Remove ${i.name}? Renewals recorded with it stay, without the company name.`)) return
    setError('')
    try {
      await deleteInsurer(i.id)
      await load()
    } catch (e) {
      setError(e.message || 'Could not remove.')
    }
  }

  const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20'
  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">Insurance company</h2>
        {admin && (
          <Button size="sm" onClick={() => (setFormError(''), setEdit({ ...BLANK }))}>
            + Add insurance company
          </Button>
        )}
      </div>
      <p className="mb-4 text-sm text-slate-500">
        The insurance companies the machines are insured with, and who to contact at each. Choose one when recording an insurance renewal (Machinery Renewal), so the next renewal knows who to contact.
      </p>
      {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {list == null ? (
        <div className="flex justify-center py-8 text-brand">
          <Spinner className="h-6 w-6" />
        </div>
      ) : list.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">No insurance company yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {list.map((i) => (
            <li key={i.id} className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-slate-900">{i.name}</p>
                <p className="text-sm text-slate-600">{[i.contact_person, i.phone, i.email].filter(Boolean).join(' · ') || 'No contact details yet'}</p>
                {i.address && <p className="whitespace-pre-line text-xs text-slate-500">{i.address}</p>}
                {i.notes && <p className="whitespace-pre-line text-xs text-slate-500">{i.notes}</p>}
              </div>
              {admin && (
                <div className="flex shrink-0 gap-1">
                  <button type="button" onClick={() => (setFormError(''), setEdit({ ...BLANK, ...i }))} className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800" aria-label={`Edit ${i.name}`}>
                    <IconPencil width={17} height={17} />
                  </button>
                  <button type="button" onClick={() => remove(i)} className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${i.name}`}>
                    <IconTrash width={17} height={17} />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!admin && <p className="mt-3 text-xs text-slate-500">Only a super admin or a Machinery Manage admin can change this list here. New companies can also be added from a renewal in Machinery Renewal.</p>}

      {edit && (
        <Modal open wide onClose={() => !busy && setEdit(null)} title={edit.id ? `Edit ${edit.name}` : 'Add insurance company'}>
          <form onSubmit={save} className="space-y-3">
            {formError && <p className="rounded-lg bg-red-100 p-2.5 text-sm text-red-700">{formError}</p>}
            {FIELDS.map(([k, label, max]) => (
              <label key={k} className="block">
                <span className="mb-1 block text-sm font-semibold text-slate-700">{label}</span>
                {k === 'address' || k === 'notes' ? (
                  <textarea rows={2} value={edit[k] || ''} maxLength={max} onChange={(e) => setEdit((x) => ({ ...x, [k]: e.target.value }))} className={input} />
                ) : (
                  <input type={k === 'email' ? 'email' : 'text'} value={edit[k] || ''} maxLength={max} onChange={(e) => setEdit((x) => ({ ...x, [k]: e.target.value }))} className={`${input} h-11`} autoFocus={k === 'name'} />
                )}
              </label>
            ))}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={() => setEdit(null)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </Card>
  )
}

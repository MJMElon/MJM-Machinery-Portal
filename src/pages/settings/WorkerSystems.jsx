import { useCallback, useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Button, Card, Field, Modal, Spinner, TextInput } from '../../components/ui.jsx'
import { useAuth } from '../../auth/AuthContext.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { portalModules, usePerms } from '../../lib/perms.js'
import { WORKER_MODULES, deleteWorkerSystem, listWorkerSystems, saveWorkerSystem, workerUrl } from '../../lib/workerSystems.js'

// Worker CMMS setting (super admins, and people given it in User Access → Machinery Manage): Worker CMMS lives in CMMS 2; Mantap, Nursery
// and other systems link to it. Here: which module is open for which system, the
// name on the bar of the phone screens, and where their "Home" goes.
export default function WorkerSystems() {
  const { isSuperAdmin } = useAuth()
  const { current, loaded } = useCompany()
  const perms = usePerms(current?.id)
  const checked = loaded && (!current || perms.loaded)
  const allowed = portalModules(current, perms, isSuperAdmin).workerSetting || isSuperAdmin
  const [rows, setRows] = useState(undefined) // undefined = loading, null = table not there yet
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [edit, setEdit] = useState(null) // { row, isNew }
  const [copied, setCopied] = useState('')

  const load = useCallback(async () => {
    try {
      setRows(await listWorkerSystems())
    } catch (e) {
      setError(e.message || 'Could not load the setting.')
      setRows([])
    }
  }, [])
  useEffect(() => {
    load()
  }, [load])

  if (checked && !allowed) return <Navigate to="/" replace />

  // Tick or untick a module: saved at once.
  async function toggle(row, module) {
    const modules = row.modules.includes(module) ? row.modules.filter((m) => m !== module) : [...row.modules, module]
    setBusy(row.key + module)
    setError('')
    try {
      const saved = await saveWorkerSystem({ ...row, modules }, false)
      setRows((list) => list.map((r) => (r.key === saved.key ? saved : r)))
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  // Publish or unpublish a system: saved at once.
  async function publish(row, on) {
    setBusy(row.key + 'publish')
    setError('')
    try {
      const saved = await saveWorkerSystem({ ...row, is_active: on }, false)
      setRows((list) => list.map((r) => (r.key === saved.key ? saved : r)))
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  async function copy(key) {
    try {
      await navigator.clipboard.writeText(workerUrl(key))
      setCopied(key)
      setTimeout(() => setCopied(''), 1500)
    } catch {
      window.prompt('Copy this link', workerUrl(key))
    }
  }

  if (rows === undefined || !checked)
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div />
        {rows && (
          <Button size="sm" onClick={() => setEdit({ isNew: true, row: { key: '', name: '', title: '', home_url: '', modules: [], is_active: true, sort_order: (rows.length + 1) * 1 } })}>
            Add system
          </Button>
        )}
      </div>

      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {rows === null ? (
        <Card className="p-6 text-center">
          <p className="font-semibold text-slate-800">Not set up yet</p>
          <p className="mt-1 text-sm text-slate-500">Run the SQL “20270223120000_worker_systems.sql” in Supabase first. Until then every system opens every module.</p>
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3 font-semibold">System</th>
                {WORKER_MODULES.map((m) => (
                  <th key={m.key} className="w-32 px-2 py-3 text-center font-semibold normal-case tracking-normal">
                    {m.label}
                  </th>
                ))}
                <th className="px-4 py-3 font-semibold">Link for this system</th>
                <th className="px-2 py-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-3 align-middle">
                    <span className="font-semibold text-slate-900">{r.name}</span>
                    <span className="block text-xs text-slate-500">
                      Bar: {r.title || r.name} · Home: {r.home_url || 'CMMS 2'}
                    </span>
                    <span className="block text-xs text-slate-500">
                      Locations: {r.businesses?.length ? `${r.businesses.join(', ')} business` : 'every business'}
                    </span>
                    <span className="block text-xs text-slate-500">
                      {r.user_setting ? `Each person’s modules: ${r.name}’s own user setting` : 'Each person: every module ticked here'}
                    </span>
                  </td>
                  {WORKER_MODULES.map((m) => (
                    <td key={m.key} className="px-2 py-3 text-center align-middle">
                      <label className="inline-flex h-11 w-11 cursor-pointer items-center justify-center">
                        <input
                          type="checkbox"
                          className="h-5 w-5 accent-[rgb(var(--brand))]"
                          checked={r.modules.includes(m.key)}
                          disabled={busy === r.key + m.key}
                          onChange={() => toggle(r, m.key)}
                          aria-label={`${r.name}: ${m.label}`}
                        />
                      </label>
                    </td>
                  ))}
                  <td className="px-4 py-3 align-middle">
                    <code className="block max-w-[22rem] truncate rounded bg-slate-100 px-2 py-1 text-xs text-slate-700" title={workerUrl(r.key)}>
                      {workerUrl(r.key)}
                    </code>
                  </td>
                  <td className="whitespace-nowrap px-2 py-3 text-right align-middle">
                    <button onClick={() => copy(r.key)} className="h-9 rounded-lg px-2 text-sm font-semibold text-brand hover:bg-brand-light">
                      {copied === r.key ? 'Copied' : 'Copy'}
                    </button>
                    <button onClick={() => setEdit({ isNew: false, row: r })} className="h-9 rounded-lg px-2 text-sm font-semibold text-brand hover:bg-brand-light">
                      Edit
                    </button>
                    {/* Published: the system's people see its modules in Worker CMMS. Unpublished: nobody does. */}
                    <select
                      value={r.is_active === false ? 'off' : 'on'}
                      disabled={busy === r.key + 'publish'}
                      onChange={(e) => publish(r, e.target.value === 'on')}
                      aria-label={`${r.name}: published or unpublished`}
                      className={`ml-1 h-9 rounded-lg border px-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-brand/30 ${
                        r.is_active === false ? 'border-slate-300 bg-slate-100 text-slate-600' : 'border-emerald-300 bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      <option value="on">Published</option>
                      <option value="off">Unpublished</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {edit && (
        <SystemForm
          key={edit.row.key || 'new'}
          {...edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null)
            load()
          }}
        />
      )}
    </div>
  )
}

function SystemForm({ row, isNew, onClose, onSaved }) {
  const { businesses } = useCompany()
  const [f, setF] = useState(row)
  // The column is there when the rows carry it (or no row was read yet).
  const hasBusinesses = isNew || Array.isArray(row.businesses)
  const picked = f.businesses || []
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }))

  async function run(fn) {
    setSaving(true)
    setError('')
    try {
      await fn()
      onSaved()
    } catch (e) {
      setError(e.message)
      setSaving(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={isNew ? 'Add system' : `Edit ${row.name}`}>
      <div className="space-y-3">
        <Field label="Name" required>
          <TextInput value={f.name} onChange={set('name')} placeholder="Nursery" />
        </Field>
        <Field label="Key" required hint={isNew ? 'Small letters and numbers, no spaces. It goes in the link (?from=key) and cannot be changed later.' : 'The key in the link; it cannot be changed.'}>
          <TextInput value={f.key} onChange={(e) => setF((v) => ({ ...v, key: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '') }))} disabled={!isNew} placeholder="nursery" />
        </Field>
        <Field label="Name on the bar" hint="The big name on top of the phone screens. Empty: the system's name.">
          <TextInput value={f.title} onChange={set('title')} maxLength={20} placeholder="NURSERY" />
        </Field>
        <Field label="Home address" hint="Where “Home”, the first Back and Log out go. Empty: the CMMS 2 main page.">
          <TextInput value={f.home_url} onChange={set('home_url')} placeholder="https://…" inputMode="url" />
        </Field>
        <div>
          <span className="mb-1 block text-sm font-medium text-slate-700">Modules</span>
          {WORKER_MODULES.map((m) => (
            <label key={m.key} className="flex min-h-[44px] items-center gap-3 text-sm text-slate-800">
              <input
                type="checkbox"
                className="h-5 w-5 accent-[rgb(var(--brand))]"
                checked={f.modules.includes(m.key)}
                onChange={() => setF((v) => ({ ...v, modules: v.modules.includes(m.key) ? v.modules.filter((x) => x !== m.key) : [...v.modules, m.key] }))}
              />
              {m.label}
            </label>
          ))}
        </div>
        {hasBusinesses && businesses.length > 0 && (
          <div>
            <span className="mb-1 block text-sm font-medium text-slate-700">Business</span>
            <span className="mb-1 block text-xs text-slate-500">Worker CMMS opened from this system shows only the companies, locations and machines of these businesses. None ticked: every business.</span>
            {businesses.map((b) => (
              <label key={b.id} className="flex min-h-[44px] items-center gap-3 text-sm text-slate-800">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-[rgb(var(--brand))]"
                  checked={picked.includes(b.name)}
                  onChange={() => setF((v) => ({ ...v, businesses: picked.includes(b.name) ? picked.filter((x) => x !== b.name) : [...picked, b.name] }))}
                />
                {b.name}
              </label>
            ))}
          </div>
        )}
        <label className="flex min-h-[44px] items-start gap-3 py-2 text-sm text-slate-800">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[rgb(var(--brand))]" checked={f.user_setting === true} onChange={(e) => setF((v) => ({ ...v, user_setting: e.target.checked }))} />
          <span>
            This system’s own user setting decides each person’s modules
            <span className="block text-xs text-slate-500">Ticked: the person sees only what their user setting in that system allows (Mantap). Not ticked: everyone with Worker CMMS sees every module ticked above.</span>
          </span>
        </label>
        <label className="flex min-h-[44px] items-center gap-3 text-sm text-slate-800">
          <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--brand))]" checked={f.is_active !== false} onChange={(e) => setF((v) => ({ ...v, is_active: e.target.checked }))} />
          Published (its people see the modules in Worker CMMS)
        </label>
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex items-center justify-between gap-2 pt-1">
          {!isNew && row.key !== 'cmms' ? (
            <Button
              variant="ghost"
              size="sm"
              className="!text-red-600"
              disabled={saving}
              onClick={() => window.confirm(`Delete the system “${row.name}”? Its link then opens Worker CMMS as CMMS 2.`) && run(() => deleteWorkerSystem(row.key))}
            >
              Delete
            </Button>
          ) : (
            <span />
          )}
          <span className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button size="sm" disabled={saving} onClick={() => run(() => saveWorkerSystem(f, isNew))}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </span>
        </div>
      </div>
    </Modal>
  )
}

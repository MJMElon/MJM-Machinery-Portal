import { useState } from 'react'
import { Button, Modal } from '../ui.jsx'
import { IconTrash } from '../icons.jsx'
import { inputCls } from './shared.jsx'
import { personLabel, saveCard } from '../../lib/diesel.js'

// Fleet card drivers pop-up for a card still being applied for (the card page
// of an Applying card): the company's Fuel Manage users on the left (Add →),
// the card's drivers on the right (bin: back to the left). ★ marks the main
// driver; it is optional (click the main driver's star again: none).
// Save writes the drivers straight away (no need to edit the whole card).
const box = `${inputCls} h-9 px-3 text-sm`

export function CardDriversModal({ company, card, people, onClose, onSaved }) {
  const [drivers, setDrivers] = useState(() => (card.driver_ids?.length ? card.driver_ids : card.driver_id ? [card.driver_id] : []))
  const [main, setMain] = useState(card.driver_id || null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const person = new Map(people.map((p) => [p.user_id, p]))
  const nameOf = (uid) => (person.get(uid) ? personLabel(person.get(uid)) : 'Unknown user')
  const t = q.trim().toLowerCase()
  const users = people
    .filter((p) => (p.has_access || p.is_super_admin) && !drivers.includes(p.user_id))
    .filter((p) => !t || [p.full_name, p.email].some((v) => String(v || '').toLowerCase().includes(t)))
    .sort((a, b) => personLabel(a).localeCompare(personLabel(b)))

  async function save() {
    setBusy(true)
    setError('')
    try {
      await saveCard(company.id, { id: card.id, driver_ids: drivers, driver_id: main && drivers.includes(main) ? main : null })
      await onSaved()
      onClose()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <Modal open wide="xl" onClose={() => !busy && onClose()} title="Fleet card drivers">
      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Fuel Manage users of {company.short_name || company.name}</p>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email…" className={`${box} mb-2 w-full`} aria-label="Search user" />
          <div className="h-80 overflow-y-auto rounded-xl border border-slate-200">
            {users.length === 0 && <p className="px-3 py-4 text-sm text-slate-400">{t ? 'Nobody matches the search.' : 'Everyone is a driver of this card.'}</p>}
            <ul className="divide-y divide-slate-100">
              {users.map((p) => (
                <li key={p.user_id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-slate-800">{personLabel(p)}</span>
                    <span className="block truncate text-xs text-slate-500">{p.email}</span>
                  </span>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setDrivers((d) => (d.includes(p.user_id) ? d : [...d, p.user_id]))}>
                    Add →
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="flex min-w-0 flex-col">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Drivers of this card <span className="font-normal normal-case text-slate-400">({drivers.length})</span>
          </p>
          <div className="h-[calc(20rem+2.75rem)] overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/50">
            {drivers.length === 0 && <p className="px-3 py-4 text-sm text-slate-400">No driver yet. Add from the list on the left.</p>}
            <ul className="divide-y divide-slate-100">
              {drivers.map((uid, i) => (
                <li key={uid} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{nameOf(uid)}</span>
                  {uid === main && <span className="shrink-0 text-xs font-semibold text-amber-600">Main driver</span>}
                  <button
                    type="button"
                    onClick={() => setMain((m) => (m === uid ? null : uid))}
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-lg leading-none ${uid === main ? 'text-amber-500 hover:bg-amber-50' : 'text-slate-300 hover:bg-amber-50 hover:text-amber-500'}`}
                    aria-label={uid === main ? `${nameOf(uid)} is the main driver: click for no main driver` : `Make ${nameOf(uid)} the main driver`}
                    title={uid === main ? 'Main driver (click again: no main driver)' : 'Make main driver'}
                  >
                    {uid === main ? '★' : '☆'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrivers((d) => d.filter((x) => x !== uid))}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
                    aria-label={`Remove ${nameOf(uid)}`}
                    title="Remove (back to the list)"
                  >
                    <IconTrash width={15} height={15} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" disabled={busy} onClick={save}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </Modal>
  )
}

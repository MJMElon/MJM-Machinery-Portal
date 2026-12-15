import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, useOutletContext } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Badge, Button, Card, Modal } from '../../components/ui.jsx'
import { IconPencil, IconPlus, IconTrash } from '../../components/icons.jsx'
import { Empty, ErrorBox, F, Loading, inputCls } from '../../components/diesel/shared.jsx'
import { deleteTank, listTanks, saveTank, tanksFor } from '../../lib/diesel.js'
import { listLocations } from '../../lib/companies.js'
import { num } from '../../lib/format.js'

// Fuel Manage → System setting (Fuel Manage admins): the company's diesel
// tanks and the locations each gives diesel to. One location may have more
// than one tank (Suai), one tank may serve several locations (Ulu Niah Estate
// and its nurseries). When a site worker records diesel in Mantap, the tank
// is the one of their location, or they choose when there are more.
export default function DieselSettings() {
  const { company, access } = useOutletContext()
  const [tanks, setTanks] = useState([])
  const [locations, setLocations] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null) // null | {} (new) | tank
  const [busyId, setBusyId] = useState(null)

  const load = useCallback(async () => {
    try {
      const [t, l] = await Promise.all([listTanks(company.id), listLocations(company.id).catch(() => [])])
      setTanks(t)
      setLocations(l.filter((x) => x.is_active !== false).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name)))
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [company.id])
  useEffect(() => {
    load()
  }, [load])

  const locName = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations])

  if (!access.fuelAdmin) return <Navigate to="/diesel" replace />

  async function remove(t) {
    if (!window.confirm(`Delete the tank "${t.name}"? Diesel records issued from it keep their litres but no longer show the tank.`)) return
    setBusyId(t.id)
    try {
      await deleteTank(t.id)
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Diesel tanks"
        subtitle={`The tanks of ${company.name} and the locations each gives diesel to. Site workers record which tank the diesel came out of.`}
        right={
          <Button onClick={() => setEditing({})} disabled={loading}>
            <IconPlus width={18} height={18} /> Add tank
          </Button>
        }
      />
      <ErrorBox>{error}</ErrorBox>

      <Card>
        {loading ? (
          <Loading />
        ) : tanks.length === 0 ? (
          <Empty>No diesel tank yet. Add the company's tanks and the locations each one serves.</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2.5">Tank</th>
                <th className="px-3 py-2.5 text-right">Capacity</th>
                <th className="px-3 py-2.5">Gives diesel to</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tanks.map((t) => (
                <tr key={t.id} className={t.is_active === false ? 'text-slate-500' : ''}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">{t.name}</p>
                    {t.notes && <p className="text-xs text-slate-500">{t.notes}</p>}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{t.capacity_l ? `${num(t.capacity_l, 0)} L` : '—'}</td>
                  <td className="px-3 py-3">
                    {(t.location_ids || []).length ? (
                      <div className="flex flex-wrap gap-1">
                        {t.location_ids.map((id) => (
                          <Badge key={id} color="blue">
                            {locName.get(id) || 'Location removed'}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <span className="text-amber-700">No location yet</span>
                    )}
                  </td>
                  <td className="px-3 py-3">{t.is_active === false ? <Badge>Not in use</Badge> : <Badge color="green">In use</Badge>}</td>
                  <td className="px-3 py-3">
                    <div className="flex justify-end gap-1">
                      <Button variant="secondary" size="sm" onClick={() => setEditing(t)} disabled={busyId === t.id} aria-label={`Edit ${t.name}`}>
                        <IconPencil width={16} height={16} /> Edit
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => remove(t)} disabled={busyId === t.id} aria-label={`Delete ${t.name}`}>
                        <IconTrash width={16} height={16} />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {/* Each location and its tanks, so a location left without one shows */}
      {!loading && locations.length > 0 && (
        <Card className="p-4">
          <p className="mb-2 text-sm font-semibold text-slate-700">Tanks by location</p>
          <ul className="divide-y divide-slate-100 text-sm">
            {locations.map((l) => {
              const here = tanksFor(tanks, l.id)
              return (
                <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="font-medium text-slate-800">{l.name}</span>
                  {here.length === 0 ? (
                    <span className="text-amber-700">No tank</span>
                  ) : (
                    <span className="text-slate-700">
                      {here.map((t) => t.name).join(' · ')}
                      {here.length > 1 && <span className="ml-2 text-xs text-slate-500">(the worker chooses)</span>}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      {editing && (
        <TankForm
          tank={editing}
          locations={locations}
          onClose={() => setEditing(null)}
          onSave={async (row) => {
            await saveTank(company.id, row)
            setEditing(null)
            await load()
          }}
        />
      )}
    </div>
  )
}

function TankForm({ tank, locations, onClose, onSave }) {
  const [f, setF] = useState(() => ({
    id: tank.id,
    name: tank.name || '',
    capacity_l: tank.capacity_l ?? '',
    location_ids: tank.location_ids || [],
    notes: tank.notes || '',
    is_active: tank.is_active !== false,
    sort_order: tank.sort_order ?? 0
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const toggle = (id) => set('location_ids', f.location_ids.includes(id) ? f.location_ids.filter((x) => x !== id) : [...f.location_ids, id])

  async function submit(e) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      await onSave(f)
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={tank.id ? `Edit tank · ${tank.name}` : 'Add diesel tank'}>
      <form onSubmit={submit} className="space-y-3">
        <F label="Tank name *" hint="As the workers know it, e.g. Suai Tank 1">
          <input className={inputCls} value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus required />
        </F>
        <F label="Capacity (litres)" hint="Optional">
          <input className={inputCls} type="number" inputMode="decimal" min="0" step="any" value={f.capacity_l} onChange={(e) => set('capacity_l', e.target.value)} />
        </F>
        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">Gives diesel to</p>
          {locations.length === 0 ? (
            <p className="text-sm text-slate-500">This company has no location yet.</p>
          ) : (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {locations.map((l) => (
                <label key={l.id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50">
                  <input type="checkbox" className="h-4 w-4" checked={f.location_ids.includes(l.id)} onChange={() => toggle(l.id)} />
                  {l.name}
                </label>
              ))}
            </div>
          )}
        </div>
        <F label="Notes">
          <input className={inputCls} value={f.notes} onChange={(e) => set('notes', e.target.value)} />
        </F>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="h-4 w-4" checked={f.is_active} onChange={(e) => set('is_active', e.target.checked)} />
          In use (untick for a tank no longer used: workers no longer see it, old records keep it)
        </label>
        <ErrorBox>{error}</ErrorBox>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

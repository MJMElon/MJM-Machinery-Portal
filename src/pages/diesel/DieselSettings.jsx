import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, useOutletContext } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Badge, Button, Card, Modal } from '../../components/ui.jsx'
import { IconPencil, IconPlus, IconTrash } from '../../components/icons.jsx'
import { Empty, ErrorBox, F, Loading, inputCls } from '../../components/diesel/shared.jsx'
import { deleteTank, listTanks, saveTank, tankLitres, tanksFor } from '../../lib/diesel.js'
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
                <th className="px-3 py-2.5 text-center">Capacity</th>
                <th className="px-3 py-2.5 text-center">Tank chart</th>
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
                  <td className="px-3 py-3 text-center">
                    <span className="tabular-nums">{t.capacity_l ? `${num(t.capacity_l, 0)} L` : '—'}</span>
                    {t.length_cm && t.diameter_cm ? (
                      <p className="text-xs text-slate-500">
                        L {num(t.length_cm, 0)} × Ø {num(t.diameter_cm, 0)} cm
                      </p>
                    ) : null}
                  </td>
                  <td className="px-3 py-3 text-center text-slate-700">{(t.chart || []).length ? `${t.chart.length} rows` : <span className="text-slate-500">—</span>}</td>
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
    sort_order: tank.sort_order ?? 0,
    length_cm: tank.length_cm ?? '',
    diameter_cm: tank.diameter_cm ?? '',
    chart: (tank.chart || []).map((r) => ({
      h: r.h ?? '',
      v: r.v ?? '',
      auto: r.v == null || roundL(tankLitres(tank.length_cm, tank.diameter_cm, r.h)) === r.v
    }))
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
      await onSave({
        ...f,
        chart: withinTank(f.chart, f).map(({ h, v }) => ({ h, v }))
      })
    } catch (err) {
      setError(err.message)
      setSaving(false)
    }
  }

  return (
    <Modal open onClose={onClose} wide title={tank.id ? `Edit tank · ${tank.name}` : 'Add diesel tank'}>
      <form onSubmit={submit} className="space-y-3">
        <F label="Tank name *" hint="As the workers know it, e.g. Suai Tank 1">
          <input className={inputCls} value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus required />
        </F>
        <F label="Capacity (litres)" hint="Optional">
          <input className={inputCls} type="number" inputMode="decimal" min="0" step="any" value={f.capacity_l} onChange={(e) => set('capacity_l', e.target.value)} />
        </F>
        <TankChart part="size" f={f} setF={setF} />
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
        <TankChart part="chart" f={f} setF={setF} />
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

/**
 * The rows of a chart that are inside the tank: not higher than its diameter,
 * and not more litres than its capacity (when one is given).
 */
function withinTank(chart, f) {
  const D = Number(f.diameter_cm)
  const cap = Number(f.capacity_l)
  return chart.filter((r) => !(D > 0 && r.h !== '' && Number(r.h) > D) && !(cap > 0 && r.v !== '' && r.v != null && Number(r.v) > cap))
}

/** Litres on the chart: whole litres, rounded up (a hair over a whole number from floating point stays that number). */
const roundL = (v) => (v == null ? null : Math.ceil(v - 1e-6))

/**
 * Tank size and tank chart (dip height → litres). Litres are worked out from
 * the size with the lying-cylinder formula; a litre typed over by hand stays
 * as typed (marked) until "Work out again".
 */
function TankChart({ part, f, setF }) {
  const calc = (h, L = f.length_cm, D = f.diameter_cm) => roundL(tankLitres(L, D, h))
  const sized = Number(f.length_cm) > 0 && Number(f.diameter_cm) > 0
  const full = sized ? tankLitres(f.length_cm, f.diameter_cm, f.diameter_cm) : null
  const [step, setStep] = useState('1')

  // A new size works the litres out again on every row not typed over.
  function setSize(k, v) {
    setF((x) => {
      const n = { ...x, [k]: v }
      const D = Number(n.diameter_cm)
      return {
        ...n,
        chart: n.chart.filter((r) => !(D > 0 && r.h !== '' && Number(r.h) > D)).map((r) => (r.auto ? { ...r, v: calc(r.h, n.length_cm, n.diameter_cm) ?? '' } : r))
      }
    })
  }
  const setRow = (i, patch) =>
    setF((x) => ({
      ...x,
      chart: x.chart.map((r, j) => (j === i ? { ...r, ...patch } : r))
    }))
  const setHeight = (i, h) =>
    setF((x) => ({
      ...x,
      chart: x.chart.map((r, j) => (j === i ? { ...r, h, ...(r.auto ? { v: calc(h) ?? '' } : {}) } : r))
    }))
  const remove = (i) => setF((x) => ({ ...x, chart: x.chart.filter((_, j) => j !== i) }))
  function addRow() {
    setF((x) => {
      const hs = x.chart.map((r) => Number(r.h)).filter(Number.isFinite)
      const s = Number(step) > 0 ? Number(step) : 1
      let h = Math.round(((hs.length ? Math.max(...hs) : 0) + s) * 100) / 100
      const D = Number(x.diameter_cm)
      // Not past the top of the tank: the last row is the full tank.
      if (D > 0 && h > D) {
        if (hs.length && Math.max(...hs) >= D) return x
        h = D
      }
      const row = { h, v: calc(h) ?? '', auto: true }
      if (withinTank([row], x).length === 0) return x
      return { ...x, chart: [...x.chart, row] }
    })
  }
  function fill() {
    const s = Number(step)
    if (!sized || !(s > 0)) return
    if (f.chart.length && !window.confirm('Replace the rows of the chart with a row every ' + s + ' cm from the bottom to the top of the tank?')) return
    const D = Number(f.diameter_cm)
    const rows = []
    for (let k = 1; k * s <= D + 1e-9 && rows.length < 2000; k++) {
      const h = Math.round(k * s * 100) / 100
      rows.push({ h, v: calc(h), auto: true })
    }
    // Up to the top: a last row at the full height when the steps stop short of it.
    if (rows.length < 2000 && (!rows.length || rows[rows.length - 1].h < D)) rows.push({ h: D, v: calc(D), auto: true })
    setF((x) => ({ ...x, chart: withinTank(rows, x) }))
  }
  const recalc = () =>
    setF((x) => ({
      ...x,
      chart: x.chart.map((r) => ({ ...r, v: calc(r.h) ?? '', auto: true }))
    }))
  const sortRows = () =>
    setF((x) => ({
      ...x,
      chart: [...x.chart].sort((a, b) => (Number(a.h) || 0) - (Number(b.h) || 0))
    }))

  if (part === 'size') {
    return (
      <div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <F label="Length L (cm)">
            <input className={inputCls} type="number" inputMode="decimal" min="0" step="any" value={f.length_cm} onChange={(e) => setSize('length_cm', e.target.value)} />
          </F>
          <F label="Diameter (cm)">
            <input className={inputCls} type="number" inputMode="decimal" min="0" step="any" value={f.diameter_cm} onChange={(e) => setSize('diameter_cm', e.target.value)} />
          </F>
          <div className="col-span-2 flex flex-col justify-end text-sm sm:col-span-1">
            {full != null ? (
              <>
                <span className="text-slate-700">
                  Full: <b className="tabular-nums">{num(roundL(full), 0)} L</b>
                </span>
                {Number(f.capacity_l) !== roundL(full) && (
                  <button type="button" className="self-start text-xs font-medium text-brand hover:underline" onClick={() => setF((x) => ({ ...x, capacity_l: roundL(full) }))}>
                    Use as the capacity
                  </button>
                )}
              </>
            ) : (
              <span className="text-xs text-slate-500">Give the length and diameter to work out the litres.</span>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-slate-200 p-3">
      <p className="text-sm font-semibold text-slate-800">Tank chart</p>
      <Formula />
      <div className="overflow-hidden rounded-lg border border-slate-200">
        {f.chart.length === 0 ? (
          <p className="p-3 text-sm text-slate-500">No rows yet. Fill the chart from the tank size (length and diameter above), or add rows one by one.</p>
        ) : (
          <div className="max-h-80 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="w-12 px-2 py-2 text-center">#</th>
                  <th className="px-2 py-2 text-center">Height (cm)</th>
                  <th className="px-2 py-2 text-center">Volume (litre)</th>
                  <th className="w-12 px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {f.chart.map((r, i) => {
                  const formula = calc(r.h)
                  const over = sized && r.h !== '' && Number(r.h) > Number(f.diameter_cm)
                  return (
                    <tr key={i}>
                      <td className="px-2 py-1 text-center tabular-nums text-slate-500">{i + 1}</td>
                      <td className="px-2 py-1">
                        <input
                          className={inputCls + ' h-9 text-center tabular-nums' + (over ? ' border-amber-500' : '')}
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="any"
                          value={r.h}
                          onChange={(e) => setHeight(i, e.target.value)}
                          aria-label={`Height of row ${i + 1}`}
                          title={over ? 'Higher than the tank' : undefined}
                        />
                      </td>
                      <td className="px-2 py-1">
                        <div className="flex items-center gap-1">
                          <input
                            className={inputCls + ' h-9 text-center tabular-nums' + (r.auto ? '' : ' !bg-amber-50')}
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            value={r.v}
                            onChange={(e) => setRow(i, { v: e.target.value, auto: false })}
                            aria-label={`Volume of row ${i + 1}`}
                          />
                          {!r.auto && formula != null && (
                            <button
                              type="button"
                              className="shrink-0 rounded px-1 text-xs text-brand hover:underline"
                              title={`By the formula: ${formula} L`}
                              onClick={() => setRow(i, { v: formula, auto: true })}
                            >
                              ↺ {formula}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-1 text-center">
                        <button
                          type="button"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600"
                          onClick={() => remove(i)}
                          aria-label={`Remove row ${i + 1}`}
                        >
                          <IconTrash width={16} height={16} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-end gap-2 border-t border-slate-200 bg-slate-50/60 p-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">Every (cm)</span>
            <input className={inputCls.replace('w-full', 'w-24')} type="number" inputMode="decimal" min="0" step="any" value={step} onChange={(e) => setStep(e.target.value)} />
          </label>
          <Button type="button" variant="secondary" size="sm" onClick={fill} disabled={!sized || !(Number(step) > 0)}>
            Fill bottom to top
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={addRow}>
            <IconPlus width={16} height={16} /> Add row
          </Button>
          {f.chart.length > 0 && (
            <>
              <Button type="button" variant="secondary" size="sm" onClick={recalc} disabled={!sized}>
                Work out again
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={sortRows}>
                Sort by height
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => window.confirm('Remove every row of the chart?') && setF((x) => ({ ...x, chart: [] }))}>
                Clear
              </Button>
            </>
          )}
        </div>
      </div>
      {Number(f.capacity_l) > 0 && <p className="mt-1 text-xs text-slate-500">The chart ends at the capacity, {num(f.capacity_l, 0)} L: rows above it are left out when saved.</p>}
      {f.chart.some((r) => !r.auto) && <p className="mt-1 text-xs text-slate-500">Litres on a yellow field were typed by hand; ↺ puts back the formula's litres.</p>}
    </div>
  )
}

/** The tank chart formula, written out as in maths: V = L[r² cos⁻¹((r − h) ⁄ r) − (r − h)√(2rh − h²)]. */
function Formula() {
  return (
    <div
      className="my-2 flex flex-wrap items-center justify-center gap-x-[3px] py-1 font-serif text-xl italic text-slate-800"
      aria-label="V = L times [ r squared times inverse cosine of (r minus h) over r, minus (r minus h) times the square root of (2 r h minus h squared) ]"
    >
      <span>V</span>
      <span className="not-italic">=</span>
      <span>L</span>
      <span className="not-italic">[</span>
      <span>
        r<sup className="not-italic">2</sup>
      </span>
      <span className="not-italic">
        cos<sup>−1</sup>(
      </span>
      <span className="inline-flex flex-col items-center px-0.5 align-middle leading-tight">
        <span className="border-b border-slate-800 px-1">
          r <span className="not-italic">−</span> h
        </span>
        <span>r</span>
      </span>
      <span className="not-italic">)</span>
      <span className="not-italic">−</span>
      <span>
        <span className="not-italic">(</span>r <span className="not-italic">−</span> h<span className="not-italic">)</span>
      </span>
      <span className="inline-flex items-stretch">
        <span className="not-italic">√</span>
        <span className="border-t border-slate-800 px-0.5">
          2rh <span className="not-italic">−</span> h<sup className="not-italic">2</sup>
        </span>
      </span>
      <span className="not-italic">]</span>
      <span className="ml-3 font-sans text-sm not-italic text-slate-500">r = diameter ÷ 2</span>
    </div>
  )
}

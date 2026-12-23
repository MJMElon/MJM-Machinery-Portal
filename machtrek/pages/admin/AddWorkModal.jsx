import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { addManualTask, listAreas, listOperators, listMachines, listCompanies, listPieceRates, kerjaJamRate } from '../../db/repo.js'
import { getMeta } from '../../db/database.js'
import { CreatedBy, GpsSource } from '../../db/models.js'
import { fromLocalInput, toLocalInput, formatMoney, formatLatLng, parseLatLng } from '../../lib/format.js'
import { minutesBetween, hoursQty, formatDuration } from '../../lib/duration.js'
import { isHourUnit, isDistanceUnit } from '../../lib/dashboard.js'
import { evalExpr, isExpression } from '../../lib/expr.js'
import { compressImage } from '../../lib/image.js'
import { readExif } from '../../lib/photoMeta.js'
import { uuid } from '../../lib/uuid.js'
import PhotoCapture from '../../components/PhotoCapture.jsx'
import { Button } from '../../components/ui.jsx'
import { IconPlus, IconTrash, IconCamera as IconImage } from '../../components/icons.jsx'

// Add work from the office, in a floating window over Work Done Manage.
//   Opened from the Operator tab: the operator is filled in, the machine is theirs
//   (chosen by itself when they drive one, a list when they drive several).
//   Opened from the Machinery tab: the machine is filled in, the operator is one of its drivers.
// Single entry: operator · machine · area, then start / end (date, time, location), the work,
// quantity and its unit, notes and photos. Bulk entry (top right): the same operator and
// machine, and a table with one row per job, saved together.
export const UNITS = [
  ['m', 'Meter'],
  ['unit', 'Unit'],
  ['jam', 'Hour']
]
// a rate's own unit as one of the three choices
const unitOf = (u) => (isDistanceUnit(u) ? 'm' : isHourUnit(u) ? 'jam' : u ? 'unit' : '')

const blankRow = (carry = {}) => ({ key: uuid(), start: '', end: '', startLoc: '', endLoc: '', areaId: carry.areaId || '', rateId: carry.rateId || '', quantity: '', unit: carry.unit || '', notes: '', photo: null })

const geoOf = (loc, fallback) => {
  const { lat, lng } = parseLatLng(loc)
  if (lat == null && lng == null) return fallback || undefined
  return { lat, lng, source: fallback && lat === fallback.lat && lng === fallback.lng ? fallback.source : GpsSource.MANUAL, accuracy: null }
}

const input = 'h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-100 disabled:text-slate-600'
const label = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500'

export default function AddWorkModal({ operatorId = '', machineId = '', companyId = '', createdBy = CreatedBy.ADMIN, onClose }) {
  const operators = useLiveQuery(() => listOperators({ includeInactive: true }), [], [])
  const machines = useLiveQuery(() => listMachines({ includeInactive: true }), [], [])
  const companies = useLiveQuery(() => listCompanies({ includeInactive: true }), [], [])
  const currency = useLiveQuery(() => getMeta('currency', 'RM'), [], 'RM')

  const [bulk, setBulk] = useState(false)
  const [opId, setOpId] = useState(operatorId)
  const [mId, setMId] = useState(machineId)
  const [rows, setRows] = useState(() => [blankRow()])
  const [photos, setPhotos] = useState({ start: null, work: null, endwork: null, end: null }) // single entry
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)

  // Opened with nobody / nothing filled in (the Add work button of the listing): two tabs,
  // By operator (the person first, then one of their machines) and By machinery (the machine
  // first, then one of its drivers).
  const free = !operatorId && !machineId
  const [mode, setMode] = useState(machineId ? 'machine' : 'operator')
  const byMachine = mode === 'machine'
  const allOps = useMemo(() => (operators || []).filter((o) => !o.isSiteAdmin && o.active && (!companyId || o.companyId === companyId)), [operators, companyId])
  const allMachines = useMemo(() => (machines || []).filter((m) => m.active && (!companyId || m.companyId === companyId)), [machines, companyId])
  // Operator choices. By machinery: the machine's drivers (nobody drives it yet: every operator).
  const opChoices = useMemo(() => {
    if (!byMachine) return allOps
    const drivers = mId ? allOps.filter((o) => (o.machineIds || []).includes(mId)) : []
    return drivers.length ? drivers : allOps
  }, [byMachine, allOps, mId])
  const operator = (operators || []).find((o) => o.id === opId) || null
  // Machine choices. By operator: the ones the operator drives.
  const mChoices = useMemo(() => {
    if (machineId) return (machines || []).filter((m) => m.id === machineId)
    if (byMachine) return allMachines
    const ids = new Set(operator?.machineIds || [])
    return (machines || []).filter((m) => m.active && ids.has(m.id))
  }, [machines, machineId, byMachine, allMachines, operator])
  const machine = (machines || []).find((m) => m.id === mId) || null
  // The second choice fills in by itself when there is only one, and is cleared when it no longer fits.
  useEffect(() => {
    if (byMachine) {
      if (operatorId) return
      if (opChoices.length === 1 && opId !== opChoices[0].id) setOpId(opChoices[0].id)
      else if (opId && !opChoices.some((o) => o.id === opId)) setOpId('')
    } else {
      if (machineId) return
      if (mChoices.length === 1 && mId !== mChoices[0].id) setMId(mChoices[0].id)
      else if (mId && !mChoices.some((m) => m.id === mId)) setMId('')
    }
  }, [byMachine, operatorId, machineId, opChoices, mChoices, opId, mId])
  const switchMode = (m) => {
    setMode(m)
    setOpId('')
    setMId('')
    setRows((rs) => rs.map((r) => ({ ...r, rateId: '', areaId: '' })))
  }

  const areaCompany = machine?.companyId || operator?.companyId || companyId
  const areas = useLiveQuery(() => (areaCompany ? listAreas({ companyId: areaCompany }) : Promise.resolve([])), [areaCompany], [])
  const rates = useLiveQuery(() => (mId ? listPieceRates({ machineId: mId }) : Promise.resolve([])), [mId], [])
  const rateChoices = useMemo(() => (machine ? [kerjaJamRate(machine), ...(rates || [])] : []), [machine, rates])

  const setRow = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  // choosing the work also sets its unit (still changeable)
  const pickRate = (key, rateId) => setRow(key, { rateId, unit: unitOf(rateChoices.find((r) => r.id === rateId)?.unit) })
  const shown = bulk ? rows : rows.slice(0, 1)

  const calc = (r) => {
    const rate = rateChoices.find((x) => x.id === r.rateId) || null
    const mins = minutesBetween(fromLocalInput(r.start), fromLocalInput(r.end))
    // hour work with no quantity typed: the hours between start and end
    const typed = r.quantity.trim()
    const qty = typed ? evalExpr(typed) : r.unit === 'jam' && mins != null ? Number(hoursQty(mins)) : null
    return { rate, mins, qty, amount: rate && qty != null ? qty * Number(rate.price) : null }
  }
  const total = shown.reduce((sum, r) => sum + (calc(r).amount || 0), 0)

  // Single entry: a photo fills in its time and place (start photos → start, end photos → end).
  function onPhoto(which, photo) {
    setPhotos((p) => ({ ...p, [which]: photo }))
    if (!photo) return
    const isEnd = which === 'end' || which === 'endwork'
    const patch = {}
    if (photo.capturedAt) patch[isEnd ? 'end' : 'start'] = toLocalInput(photo.capturedAt).slice(0, 16)
    if (photo.gps?.lat != null) patch[isEnd ? 'endLoc' : 'startLoc'] = formatLatLng(photo.gps.lat, photo.gps.lng)
    setRows((rs) => rs.map((r, i) => (i === 0 ? { ...r, ...patch } : r)))
  }

  // Bulk entry: a photo dropped on a row (kept as the job's work photo).
  async function dropPhoto(key, file) {
    if (!file || !file.type.startsWith('image/')) return
    try {
      const [blob, exif] = await Promise.all([compressImage(file), readExif(file).catch(() => ({}))])
      const photo = {
        blob,
        capturedAt: (exif.time || new Date()).toISOString(),
        timeSource: exif.time ? GpsSource.EXIF : GpsSource.DEVICE,
        gps: exif.hasGps ? { lat: exif.lat, lng: exif.lng, source: GpsSource.EXIF, accuracy: null } : { lat: null, lng: null, source: GpsSource.NONE, accuracy: null }
      }
      setRow(key, { photo: { ...photo, url: URL.createObjectURL(blob) } })
    } catch {
      setError('Could not read that photo.')
    }
  }

  async function save(e) {
    e.preventDefault()
    if (saving.current) return
    setError('')
    if (!operator) return setError('Choose an operator.')
    if (!machine) return setError('Choose a machine.')
    const list = bulk ? rows.filter((r) => r.start || r.end || r.rateId || r.quantity.trim() || r.photo) : rows.slice(0, 1)
    if (!list.length) return setError('Fill in at least one row.')
    for (let i = 0; i < list.length; i++) {
      const r = list[i]
      const at = bulk ? `Row ${rows.indexOf(r) + 1}: ` : ''
      if (!r.start) return setError(`${at}Choose the start date and time.`)
      if (r.end && new Date(r.end) < new Date(r.start)) return setError(`${at}The end is before the start.`)
      if (r.quantity.trim() && !(evalExpr(r.quantity) > 0)) return setError(`${at}Quantity must be a number or sum greater than 0 (e.g. 5+5+10).`)
    }
    const company = (companies || []).find((c) => c.id === machine.companyId) || null
    saving.current = true
    setBusy(true)
    const done = []
    try {
      for (const r of list) {
        const { rate, qty } = calc(r)
        const one = !bulk
        const rowPhoto = r.photo ? { blob: r.photo.blob, capturedAt: r.photo.capturedAt, timeSource: r.photo.timeSource, gps: r.photo.gps } : null
        await addManualTask({
          operator,
          machine,
          company,
          createdBy,
          startTime: fromLocalInput(r.start),
          endTime: fromLocalInput(r.end),
          startGps: geoOf(r.startLoc, one ? photos.start?.gps || photos.work?.gps : rowPhoto?.gps),
          endGps: geoOf(r.endLoc, one ? photos.end?.gps || photos.endwork?.gps : null),
          pieceRate: rate,
          unit: r.unit || undefined,
          quantity: qty,
          quantityExpr: isExpression(r.quantity) ? r.quantity.trim() : null,
          area: (areas || []).find((a) => a.id === r.areaId) || null,
          notes: r.notes,
          startPhoto: one ? photos.start : null,
          workPhoto: one ? photos.work : rowPhoto,
          endWorkPhoto: one ? photos.endwork : null,
          endPhoto: one ? photos.end : null
        })
        done.push(r.key)
      }
      onClose(true)
    } catch (err) {
      // the rows that did save are taken out, so saving again cannot duplicate them
      if (done.length) setRows((rs) => rs.filter((r) => !done.includes(r.key)))
      setError(done.length ? `Saved ${done.length} of ${list.length}, then failed: ${err.message || 'Could not save.'}` : err.message || 'Could not save.')
      setBusy(false)
      saving.current = false
    }
  }

  const first = rows[0]
  const c0 = calc(first)
  const unitSelect = (r) => (
    <select value={r.unit} onChange={(e) => setRow(r.key, { unit: e.target.value })} className={input} aria-label="Unit">
      <option value="">Unit…</option>
      {UNITS.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  )
  const rateSelect = (r) => (
    <select value={r.rateId} onChange={(e) => pickRate(r.key, e.target.value)} className={input} aria-label="Work" disabled={!machine}>
      <option value="">{machine ? 'Choose work…' : 'Choose a machine first'}</option>
      {rateChoices.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
    </select>
  )
  const areaSelect = (r) => (
    <select value={r.areaId} onChange={(e) => setRow(r.key, { areaId: e.target.value })} className={input} aria-label="Area">
      <option value="">{(areas || []).length ? 'Area…' : 'No areas'}</option>
      {(areas || []).map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </select>
  )

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4">
      <form onSubmit={save} className={`flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl ${bulk ? 'max-w-[min(98vw,84rem)]' : 'max-w-3xl'}`}>
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <h3 className="text-base font-bold text-slate-800">Add work{bulk ? ' · bulk entry' : ''}</h3>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setBulk((v) => !v)} aria-pressed={bulk} className={`h-9 rounded-lg border px-3 text-sm font-semibold ${bulk ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-brand hover:text-brand'}`}>
              {bulk ? 'Single entry' : 'Bulk entry'}
            </button>
            <button type="button" onClick={() => onClose(false)} className="flex h-9 w-9 items-center justify-center rounded-lg text-xl leading-none text-slate-500 hover:bg-slate-100" aria-label="Close">
              ×
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* By operator / By machinery: as wide as the window */}
          {free && (
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1" role="tablist">
              {[
                ['operator', 'By operator'],
                ['machine', 'By machinery']
              ].map(([k, name]) => (
                <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => mode !== k && switchMode(k)} className={`h-10 rounded-lg text-sm font-bold ${mode === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>
                  {name}
                </button>
              ))}
            </div>
          )}
          {/* Operator · machine (· area); By machinery: the machine first */}
          <div className={`grid gap-3 ${bulk ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
            <label className={`block ${byMachine ? 'sm:order-2' : ''}`}>
              <span className={label}>Operator</span>
              <select value={opId} onChange={(e) => setOpId(e.target.value)} disabled={Boolean(operatorId) || (byMachine && !mId)} className={input}>
                <option value="">{byMachine && !mId ? 'Choose a machine first' : opChoices.length ? 'Choose operator…' : 'No operators'}</option>
                {opChoices.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
                {operator && !opChoices.some((o) => o.id === operator.id) && <option value={operator.id}>{operator.name}</option>}
              </select>
            </label>
            <label className={`block ${byMachine ? 'sm:order-1' : ''}`}>
              <span className={label}>Machine</span>
              <select value={mId} onChange={(e) => setMId(e.target.value)} disabled={Boolean(machineId) || (!byMachine && mChoices.length === 1)} className={input}>
                <option value="">{byMachine ? (mChoices.length ? 'Choose machine…' : 'No machines') : !operator ? 'Choose an operator first' : mChoices.length ? 'Choose machine…' : 'No machine assigned'}</option>
                {mChoices.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            {!bulk && (
              <label className="block sm:order-3">
                <span className={label}>Area</span>
                {areaSelect(first)}
              </label>
            )}
          </div>

          {!bulk ? (
            <>
              {/* Work details: start on the left, end on the right */}
              <div>
                <p className="mb-2 text-sm font-bold text-slate-800">Work details</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {[
                    ['Start', 'start', 'startLoc'],
                    ['End', 'end', 'endLoc']
                  ].map(([name, t, loc]) => (
                    <div key={t} className="space-y-2 rounded-xl border border-slate-200 p-3">
                      <label className="block">
                        <span className={label}>{name} date & time</span>
                        <input type="datetime-local" value={first[t]} onChange={(e) => setRow(first.key, { [t]: e.target.value })} className={input} />
                      </label>
                      <label className="block">
                        <span className={label}>{name} location</span>
                        <input value={first[loc]} onChange={(e) => setRow(first.key, { [loc]: e.target.value })} placeholder="lat, lng" className={input} />
                      </label>
                    </div>
                  ))}
                </div>
                {c0.mins != null && <p className="mt-1.5 text-xs text-slate-500">Duration: {formatDuration(c0.mins)}</p>}
              </div>

              <div>
                <p className="mb-2 text-sm font-bold text-slate-800">Work</p>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                  <label className="block">
                    <span className={label}>Work</span>
                    {rateSelect(first)}
                  </label>
                  <label className="block">
                    <span className={label}>Quantity</span>
                    <input value={first.quantity} onChange={(e) => setRow(first.key, { quantity: e.target.value })} inputMode="decimal" placeholder={first.unit === 'jam' && c0.mins != null ? hoursQty(c0.mins) : 'e.g. 120 or 50+70'} className={input} />
                  </label>
                  <label className="block">
                    <span className={label}>Unit</span>
                    {unitSelect(first)}
                  </label>
                </div>
                {c0.amount != null && <p className="mt-1.5 text-sm font-semibold text-slate-700">Amount: {formatMoney(c0.amount, currency)}</p>}
              </div>

              <label className="block">
                <span className={label}>Notes</span>
                <textarea rows={2} value={first.notes} onChange={(e) => setRow(first.key, { notes: e.target.value })} className={`${input} h-auto py-2`} />
              </label>

              <div>
                <p className="mb-2 text-sm font-bold text-slate-800">Photos</p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    ['start', 'Start meter'],
                    ['work', 'Start work'],
                    ['endwork', 'End work'],
                    ['end', 'End meter']
                  ].map(([k, name]) => (
                    <PhotoCapture key={k} compact label={name} value={photos[k]} onChange={(p) => onPhoto(k, p)} previewHeight="h-24" />
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[1080px] table-fixed text-sm">
                <colgroup>
                  <col className="w-10" />
                  <col className="w-[190px]" />
                  <col className="w-[190px]" />
                  <col className="w-[140px]" />
                  <col />
                  <col className="w-[110px]" />
                  <col className="w-[110px]" />
                  <col className="w-[84px]" />
                  <col className="w-10" />
                </colgroup>
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="px-2 py-2 text-center">#</th>
                    <th className="px-2 py-2">Start date & time</th>
                    <th className="px-2 py-2">End date & time</th>
                    <th className="px-2 py-2">Area</th>
                    <th className="px-2 py-2">Work description</th>
                    <th className="px-2 py-2">Quantity</th>
                    <th className="px-2 py-2">Unit</th>
                    <th className="px-2 py-2 text-center">Photo</th>
                    <th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r, i) => {
                    const c = calc(r)
                    return (
                      <tr key={r.key} className="align-top">
                        <td className="px-2 py-2 text-center font-semibold tabular-nums text-slate-500">{i + 1}</td>
                        <td className="px-2 py-2">
                          <input type="datetime-local" value={r.start} onChange={(e) => setRow(r.key, { start: e.target.value })} className={input} aria-label={`Row ${i + 1} start`} />
                        </td>
                        <td className="px-2 py-2">
                          <input type="datetime-local" value={r.end} onChange={(e) => setRow(r.key, { end: e.target.value })} className={input} aria-label={`Row ${i + 1} end`} />
                        </td>
                        <td className="px-2 py-2">{areaSelect(r)}</td>
                        <td className="px-2 py-2">{rateSelect(r)}</td>
                        <td className="px-2 py-2">
                          <input value={r.quantity} onChange={(e) => setRow(r.key, { quantity: e.target.value })} inputMode="decimal" placeholder={r.unit === 'jam' && c.mins != null ? hoursQty(c.mins) : ''} className={input} aria-label={`Row ${i + 1} quantity`} />
                        </td>
                        <td className="px-2 py-2">{unitSelect(r)}</td>
                        <td className="px-2 py-2">
                          {/* small box: drop a photo, or click to choose */}
                          <label
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => {
                              e.preventDefault()
                              dropPhoto(r.key, e.dataTransfer.files?.[0])
                            }}
                            title={r.photo ? 'Drop another photo to replace it' : 'Drag & drop a photo, or click'}
                            className="mx-auto flex h-10 w-14 cursor-pointer items-center justify-center overflow-hidden rounded-lg border-2 border-dashed border-slate-300 text-slate-400 hover:border-brand hover:text-brand"
                          >
                            {r.photo ? <img src={r.photo.url} alt="" className="h-full w-full object-cover" /> : <IconImage width={18} height={18} />}
                            <input type="file" accept="image/*" hidden onChange={(e) => (dropPhoto(r.key, e.target.files?.[0]), (e.target.value = ''))} />
                          </label>
                        </td>
                        <td className="px-1 py-2">
                          <button type="button" onClick={() => setRows((rs) => (rs.length > 1 ? rs.filter((x) => x.key !== r.key) : [blankRow()]))} className="flex h-10 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remove row ${i + 1}`}>
                            <IconTrash width={15} height={15} />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              <div className="border-t border-slate-200 px-3 py-2">
                <button type="button" onClick={() => setRows((rs) => [...rs, blankRow(rs[rs.length - 1])])} className="inline-flex h-9 items-center gap-1 text-sm font-semibold text-brand hover:underline">
                  <IconPlus width={16} height={16} /> Add row
                </button>
              </div>
            </div>
          )}
          {error && <p className="rounded-lg bg-red-100 p-2.5 text-sm text-red-700">{error}</p>}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-3">
          <p className="text-sm font-semibold text-slate-700">{total > 0 ? `Total: ${formatMoney(total, currency)}` : ''}</p>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={() => onClose(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : bulk ? `Save ${rows.length} row${rows.length > 1 ? 's' : ''}` : 'Save'}
            </Button>
          </div>
        </div>
      </form>
    </div>
  )
}

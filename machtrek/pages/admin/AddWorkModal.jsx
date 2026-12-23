import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { addManualTask, listAreas, listOperators, listMachines, listCompanies, listPieceRates, kerjaJamRate } from '../../db/repo.js'
import { getMeta } from '../../db/database.js'
import { CreatedBy, GpsSource } from '../../db/models.js'
import { fromLocalInput, toLocalInput, formatMoney, formatLatLng, parseLatLng } from '../../lib/format.js'
import { minutesBetween, hoursQty } from '../../lib/duration.js'
import { isHourUnit, isDistanceUnit } from '../../lib/dashboard.js'
import { evalExpr, isExpression } from '../../lib/expr.js'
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
const IconBook = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />
  </svg>
)

// Date and time as two simple boxes: the day, and a list of times (every 15 minutes).
// The value is "YYYY-MM-DDTHH:MM"; a day with no time yet is "YYYY-MM-DD".
// a day with no time chosen yet does not count as a date and time
const full = (v) => (v && v.length >= 16 ? v : '')
const TIMES = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`)
const time12 = (t) => {
  const [h, m] = t.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}
function DateTimePick({ value, onChange, label: name }) {
  const d = (value || '').slice(0, 10)
  const t = (value || '').slice(11, 16)
  const box = 'h-10 rounded-lg border border-slate-300 bg-white px-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20'
  return (
    <div className="flex gap-1">
      <input type="date" value={d} onChange={(e) => onChange(e.target.value ? `${e.target.value}${t ? 'T' + t : ''}` : '')} className={`${box} min-w-0 flex-1`} aria-label={`${name} date`} />
      <select value={t} onChange={(e) => onChange(d ? `${d}${e.target.value ? 'T' + e.target.value : ''}` : '')} disabled={!d} className={`${box} w-[92px] disabled:bg-slate-100`} aria-label={`${name} time`}>
        <option value="">Time</option>
        {/* a time read from a photo (e.g. 8:07) stays choosable */}
        {[...new Set([...(t ? [t] : []), ...TIMES])].sort().map((x) => (
          <option key={x} value={x}>
            {time12(x)}
          </option>
        ))}
      </select>
    </div>
  )
}

export const UNITS = [
  ['m', 'Meter'],
  ['unit', 'Unit'],
  ['jam', 'Hour']
]
// a rate's own unit as one of the three choices
const unitOf = (u) => (isDistanceUnit(u) ? 'm' : isHourUnit(u) ? 'jam' : u ? 'unit' : '')

// up to 5 photos a row, in this order
export const PHOTO_SLOTS = [
  ['start', 'Start meter'],
  ['work', 'Start work'],
  ['endwork', 'End work'],
  ['end', 'End meter'],
  ['extra', 'Extra']
]
const blankRow = (carry = {}) => ({ key: uuid(), start: '', end: '', startLoc: '', endLoc: '', areaId: carry.areaId || '', rateId: carry.rateId || '', quantity: '', unit: carry.unit || '', notes: '', photos: {} })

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

  const bulk = true // one entry window: a table with a row per job
  const [photoRow, setPhotoRow] = useState(null) // key of the row whose photos are open
  const [noteRow, setNoteRow] = useState(null) // key of the row whose remark is open
  const [noteText, setNoteText] = useState('')
  const [opId, setOpId] = useState(operatorId)
  const [mId, setMId] = useState(machineId)
  const [rows, setRows] = useState(() => [blankRow()])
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
  const shown = rows

  const calc = (r) => {
    const rate = rateChoices.find((x) => x.id === r.rateId) || null
    const mins = minutesBetween(fromLocalInput(full(r.start)), fromLocalInput(full(r.end)))
    // hour work with no quantity typed: the hours between start and end
    const typed = r.quantity.trim()
    const qty = typed ? evalExpr(typed) : r.unit === 'jam' && mins != null ? Number(hoursQty(mins)) : null
    return { rate, mins, qty, amount: rate && qty != null ? qty * Number(rate.price) : null }
  }
  const total = shown.reduce((sum, r) => sum + (calc(r).amount || 0), 0)

  // A photo of a row. It fills in the row's time and place when those are still empty
  // (start photos → start, end photos → end).
  function onPhoto(key, which, photo) {
    setRows((rs) =>
      rs.map((r) => {
        if (r.key !== key) return r
        const next = { ...r, photos: { ...r.photos, [which]: photo } }
        if (!photo || which === 'extra') return next
        const isEnd = which === 'end' || which === 'endwork'
        const t = isEnd ? 'end' : 'start'
        const loc = isEnd ? 'endLoc' : 'startLoc'
        if (!r[t] && photo.capturedAt) next[t] = toLocalInput(photo.capturedAt).slice(0, 16)
        if (!r[loc] && photo.gps?.lat != null) next[loc] = formatLatLng(photo.gps.lat, photo.gps.lng)
        return next
      })
    )
  }
  const photoCount = (r) => Object.values(r.photos || {}).filter(Boolean).length

  async function save(e) {
    e.preventDefault()
    if (saving.current) return
    setError('')
    if (!operator) return setError('Choose an operator.')
    if (!machine) return setError('Choose a machine.')
    const list = rows.filter((r) => r.start || full(r.end) || r.rateId || r.quantity.trim() || r.notes.trim() || photoCount(r))
    if (!list.length) return setError('Fill in at least one row.')
    for (let i = 0; i < list.length; i++) {
      const r = list[i]
      const at = bulk ? `Row ${rows.indexOf(r) + 1}: ` : ''
      if (!full(r.start)) return setError(`${at}Choose the start date and time.`)
      if (full(r.end) && new Date(r.end) < new Date(r.start)) return setError(`${at}The end is before the start.`)
      if (r.quantity.trim() && !(evalExpr(r.quantity) > 0)) return setError(`${at}Quantity must be a number or sum greater than 0 (e.g. 5+5+10).`)
    }
    const company = (companies || []).find((c) => c.id === machine.companyId) || null
    saving.current = true
    setBusy(true)
    const done = []
    try {
      for (const r of list) {
        const { rate, qty } = calc(r)
        const ph = r.photos || {}
        await addManualTask({
          operator,
          machine,
          company,
          createdBy,
          startTime: fromLocalInput(r.start),
          endTime: fromLocalInput(full(r.end)),
          startGps: geoOf(r.startLoc, ph.start?.gps || ph.work?.gps),
          endGps: geoOf(r.endLoc, ph.end?.gps || ph.endwork?.gps),
          pieceRate: rate,
          unit: r.unit || undefined,
          quantity: qty,
          quantityExpr: isExpression(r.quantity) ? r.quantity.trim() : null,
          area: (areas || []).find((a) => a.id === r.areaId) || null,
          notes: r.notes,
          startPhoto: ph.start || null,
          workPhoto: ph.work || null,
          endWorkPhoto: ph.endwork || null,
          endPhoto: ph.end || null,
          extraPhotos: ph.extra ? [ph.extra] : []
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
      <form onSubmit={save} className={`flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl max-w-[min(98vw,84rem)]`}>
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <h3 className="text-base font-bold text-slate-800">Add new machinery work done record</h3>
          <button type="button" onClick={() => onClose(false)} className="flex h-9 w-9 items-center justify-center rounded-lg text-xl leading-none text-slate-500 hover:bg-slate-100" aria-label="Close">
            ×
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* By operator / By machinery: as wide as the window */}
          {free && (
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-300 bg-slate-200 p-1.5" role="tablist">
              {[
                ['operator', 'By operator'],
                ['machine', 'By machinery']
              ].map(([k, name]) => (
                <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => mode !== k && switchMode(k)} className={`h-11 rounded-lg text-sm font-bold transition ${mode === k ? 'bg-slate-900 text-white shadow' : 'bg-white/60 text-slate-600 hover:bg-white hover:text-slate-900'}`}>
                  {name}
                </button>
              ))}
            </div>
          )}
          {/* Operator · machine (· area); By machinery: the machine first */}
          <div className="grid gap-3 sm:grid-cols-2">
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
          </div>

          {(
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[1160px] table-fixed text-sm">
                <colgroup>
                  <col className="w-10" />
                  <col className="w-[240px]" />
                  <col className="w-[240px]" />
                  <col className="w-[150px]" />
                  <col />
                  <col className="w-[100px]" />
                  <col className="w-[100px]" />
                  <col className="w-[64px]" />
                  <col className="w-[64px]" />
                  <col className="w-10" />
                </colgroup>
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="px-2 py-2 text-center">#</th>
                    <th className="px-2 py-2">Start</th>
                    <th className="px-2 py-2">End</th>
                    <th className="px-2 py-2">Area</th>
                    <th className="px-2 py-2">Work description</th>
                    <th className="px-2 py-2">Quantity</th>
                    <th className="px-2 py-2">Unit</th>
                    <th className="px-2 py-2 text-center">Photo</th>
                    <th className="px-2 py-2 text-center">Remark</th>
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
                          <DateTimePick value={r.start} onChange={(v) => setRow(r.key, { start: v, ...(!r.end && v ? { end: v.slice(0, 10) } : {}) })} label={`Row ${i + 1} start`} />
                          <input value={r.startLoc} onChange={(e) => setRow(r.key, { startLoc: e.target.value })} placeholder="Location (lat, lng)" className={`${input} mt-1 h-8 text-xs`} aria-label={`Row ${i + 1} start location`} />
                        </td>
                        <td className="px-2 py-2">
                          <DateTimePick value={r.end} onChange={(v) => setRow(r.key, { end: v })} label={`Row ${i + 1} end`} />
                          <input value={r.endLoc} onChange={(e) => setRow(r.key, { endLoc: e.target.value })} placeholder="Location (lat, lng)" className={`${input} mt-1 h-8 text-xs`} aria-label={`Row ${i + 1} end location`} />
                        </td>
                        <td className="px-2 py-2">{areaSelect(r)}</td>
                        <td className="px-2 py-2">{rateSelect(r)}</td>
                        <td className="px-2 py-2">
                          <input value={r.quantity} onChange={(e) => setRow(r.key, { quantity: e.target.value })} inputMode="decimal" placeholder={r.unit === 'jam' && c.mins != null ? hoursQty(c.mins) : ''} className={input} aria-label={`Row ${i + 1} quantity`} />
                        </td>
                        <td className="px-2 py-2">{unitSelect(r)}</td>
                        <td className="px-2 py-2 text-center">
                          {/* up to 5 photos: opens a small window */}
                          <button type="button" onClick={() => setPhotoRow(r.key)} title={photoCount(r) ? `${photoCount(r)} of 5 photos` : 'Add photos (up to 5)'} className={`relative mx-auto flex h-10 w-12 items-center justify-center rounded-lg border-2 ${photoCount(r) ? 'border-brand bg-brand/5 text-brand' : 'border-dashed border-slate-300 text-slate-400 hover:border-brand hover:text-brand'}`} aria-label={`Row ${i + 1} photos`}>
                            <IconImage width={18} height={18} />
                            {photoCount(r) > 0 && <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-[11px] font-bold text-white">{photoCount(r)}</span>}
                          </button>
                        </td>
                        <td className="px-2 py-2 text-center">
                          {/* the remark: a book; opens a small window to write and save */}
                          <button type="button" onClick={() => (setNoteText(r.notes), setNoteRow(r.key))} title={r.notes.trim() ? r.notes : 'Add a remark'} className={`relative mx-auto flex h-10 w-12 items-center justify-center rounded-lg border-2 ${r.notes.trim() ? 'border-brand bg-brand/5 text-brand' : 'border-dashed border-slate-300 text-slate-400 hover:border-brand hover:text-brand'}`} aria-label={`Row ${i + 1} remark`}>
                            <IconBook />
                            {r.notes.trim() && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-brand ring-2 ring-white" />}
                          </button>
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
              {busy ? 'Saving…' : `Save ${rows.length} row${rows.length > 1 ? 's' : ''}`}
            </Button>
          </div>
        </div>
      </form>
      {/* photos of a row: five boxes */}
      {photoRow && rows.some((r) => r.key === photoRow) && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && setPhotoRow(null)}>
          <div className="w-full max-w-3xl rounded-2xl bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-base font-bold text-slate-800">Photos · row {rows.findIndex((r) => r.key === photoRow) + 1}</p>
              <span className="text-sm text-slate-500">{photoCount(rows.find((r) => r.key === photoRow))} of 5</span>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {PHOTO_SLOTS.map(([k, name]) => (
                <PhotoCapture key={k} compact label={name} value={rows.find((r) => r.key === photoRow).photos[k] || null} onChange={(p) => onPhoto(photoRow, k, p)} previewHeight="h-24" />
              ))}
            </div>
            <div className="mt-4 flex justify-end">
              <Button type="button" onClick={() => setPhotoRow(null)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      )}
      {/* remark of a row */}
      {noteRow && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && setNoteRow(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <p className="mb-2 text-base font-bold text-slate-800">Remark · row {rows.findIndex((r) => r.key === noteRow) + 1}</p>
            <textarea autoFocus rows={5} value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Write a remark for this work…" className={`${input} h-auto py-2`} />
            <div className="mt-3 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setNoteRow(null)}>
                Cancel
              </Button>
              <Button type="button" onClick={() => (setRow(noteRow, { notes: noteText.trim() }), setNoteRow(null))}>
                Save
              </Button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { addManualTask, listAreas, listOperators, listMachines, listCompanies, listPieceRates, workChoices, KERJA_JAM_ID } from '../../db/repo.js'
import { getMeta } from '../../db/database.js'
import { CreatedBy, GpsSource } from '../../db/models.js'
import { fromLocalInput, toLocalInput, formatMoney, formatLatLng, parseLatLng, personName } from '../../lib/format.js'
import { minutesBetween, hoursQty } from '../../lib/duration.js'
import { isHourUnit } from '../../lib/dashboard.js'
import { evalExpr, isExpression } from '../../lib/expr.js'
import { compressImage } from '../../lib/image.js'
import { readExif } from '../../lib/photoMeta.js'
import { uuid } from '../../lib/uuid.js'
import { supabase } from '../../sync/supabase.js'
import { useAuth } from '../../auth/AuthContext.jsx'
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

// Date and time as two boxes: the day, and the time typed by hand (any minute).
// The value is "YYYY-MM-DDTHH:MM"; only one of the two filled in: "YYYY-MM-DD" or "THH:MM".
// a value with both the day and the time
const full = (v) => (v && v.length >= 16 ? v : '')
const partsOf = (v) => {
  const [d = '', t = ''] = String(v || '').split('T')
  return [d, t.slice(0, 5)]
}
const join = (d, t) => (d || t ? `${d}${t ? 'T' + t : ''}` : '')
/** "8" → 08:00, "807" → 08:07, "1430" → 14:30, "8.07pm" / "8:07 pm" → 20:07; '' when it is not a time. */
export function parseTime(text) {
  const raw = String(text || '').trim().toLowerCase()
  if (!raw) return ''
  const pm = /p/.test(raw)
  const am = /a/.test(raw)
  const digits = raw.replace(/[^0-9:.]/g, '')
  let h
  let m
  if (/[:.]/.test(digits)) [h, m] = digits.split(/[:.]/).map((x) => Number(x || 0))
  else if (digits.length <= 2) [h, m] = [Number(digits), 0]
  else [h, m] = [Number(digits.slice(0, -2)), Number(digits.slice(-2))]
  if (!Number.isFinite(h) || !Number.isFinite(m)) return ''
  if (pm && h < 12) h += 12
  if (am && h === 12) h = 0
  if (h > 23 || m > 59) return ''
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}
function DateTimePick({ value, onChange, label: name }) {
  const [d, t] = partsOf(value)
  // hour and minute in their own boxes, the ":" between them is fixed
  const [hh, setHh] = useState(t.slice(0, 2))
  const [mm, setMm] = useState(t.slice(3, 5))
  const minRef = useRef(null)
  useEffect(() => {
    setHh(t.slice(0, 2)) // a time filled in from outside (a photo)
    setMm(t.slice(3, 5))
  }, [t])
  const bad = (hh !== '' && Number(hh) > 23) || (mm !== '' && Number(mm) > 59)
  // both boxes empty: no time; an hour alone counts as hh:00
  const commit = (h = hh, m = mm) => {
    if ((h !== '' && Number(h) > 23) || (m !== '' && Number(m) > 59)) return
    const v = h === '' && m === '' ? '' : `${String(h || 0).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`
    if (v !== t) onChange(join(d, v))
    else {
      setHh(v.slice(0, 2))
      setMm(v.slice(3, 5))
    }
  }
  const box = 'h-10 rounded-lg border border-slate-300 bg-white px-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20'
  const part = 'h-full w-8 bg-transparent text-center tabular-nums focus:outline-none'
  const digits = (x) => x.replace(/\D/g, '').slice(0, 2)
  return (
    <div className="flex gap-1">
      <input type="date" value={d} onChange={(e) => onChange(join(e.target.value, t))} className={`${box} min-w-0 flex-1`} aria-label={`${name} date`} />
      <div className={`flex h-10 items-center rounded-lg border bg-white px-1 text-sm focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 ${bad ? 'border-red-400 bg-red-50' : 'border-slate-300'}`} title="Hour (0 to 23) and minute" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && commit()}>
        <input
          value={hh}
          onChange={(e) => {
            const v = digits(e.target.value)
            setHh(v)
            // two digits, or a first digit that can only be a whole hour (3 to 9): on to the minutes
            if (v.length === 2 || Number(v) > 2) minRef.current?.focus()
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), commit())}
          placeholder="hh"
          inputMode="numeric"
          className={part}
          aria-label={`${name} hour`}
        />
        <span className="font-bold text-slate-400">:</span>
        <input
          ref={minRef}
          value={mm}
          onChange={(e) => setMm(digits(e.target.value))}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), commit())}
          placeholder="mm"
          inputMode="numeric"
          className={part}
          aria-label={`${name} minute`}
        />
      </div>
    </div>
  )
}

export const UNITS = [
  ['m', 'Meter'],
  ['unit', 'Unit'],
  ['jam', 'Hour']
]

// up to 5 photos a row, in this order
export const PHOTO_SLOTS = [
  ['start', 'Start meter'],
  ['work', 'Start work'],
  ['endwork', 'End work'],
  ['end', 'End meter'],
  ['extra', 'Extra']
]
const blankRow = (carry = {}) => ({ key: uuid(), date: carry.date || '', startMeter: '', endMeter: '', areaId: carry.areaId || '', rateId: carry.rateId || '', quantity: '', unit: carry.unit || '', notes: '', photos: {} })

const geoOf = (loc, fallback) => {
  const { lat, lng } = parseLatLng(loc)
  if (lat == null && lng == null) return fallback || undefined
  return { lat, lng, source: fallback && lat === fallback.lat && lng === fallback.lng ? fallback.source : GpsSource.MANUAL, accuracy: null }
}

// the name alone, without the user ID some logins carry after it in brackets
const plainName = personName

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
  const [noteAt, setNoteAt] = useState(null) // where the remark's book icon is on the screen
  const [opId, setOpId] = useState(operatorId)
  // The operators of MachTrek → User setting of this company (Show on ticked, or a machine in
  // their Machine list, e.g. an operator whose records the office keys in): only they are
  // offered as the operator (null = not known: no signal, or the list could not be read).
  const { user } = useAuth()
  const listCompany = companyId || user?.companyId || ''
  const [ticked, setTicked] = useState(null)
  useEffect(() => {
    let live = true
    setTicked(null)
    if (!supabase || !listCompany) return
    supabase.rpc('machinery_machtrek_users', { p_company: listCompany }).then(({ data, error }) => {
      if (live && !error && Array.isArray(data)) setTicked(new Set(data.filter((u) => u.role === 'operator' || (u.machine_ids || []).length > 0).map((u) => u.user_id)))
    })
    return () => {
      live = false
    }
  }, [listCompany])
  // Car plates of the machines (Machinery Profile in CMMS 2, same ids): shown beside each machine
  const [plates, setPlates] = useState(() => new Map())
  useEffect(() => {
    let live = true
    if (!supabase) return
    supabase
      .from('machinery_machines')
      .select('id, name, reg_no')
      .not('reg_no', 'is', null)
      .then(({ data }) => live && Array.isArray(data) && setPlates(new Map(data.filter((m) => String(m.reg_no).trim() && m.reg_no !== m.name).map((m) => [m.id, String(m.reg_no).trim()]))))
    return () => {
      live = false
    }
  }, [])
  const machineText = (m) => (plates.get(m.id) ? `${m.name} · ${plates.get(m.id)}` : m.name)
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
  const allOps = useMemo(() => (operators || []).filter((o) => !o.isSiteAdmin && o.active && (!companyId || o.companyId === companyId) && (!ticked || ticked.has(o.id))), [operators, companyId, ticked])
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
  const rateChoices = useMemo(() => workChoices(machine, rates), [machine, rates])

  const setRow = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  // choosing the work also sets its unit (still changeable)
  const pickRate = (key, rateId) => setRow(key, { rateId, unit: String(rateChoices.find((r) => r.id === rateId)?.unit || '').trim() })
  const shown = rows

  // The quantity shown and saved: what was typed, or (hour work not typed into) the duration.
  const hourWork = (r) => isHourUnit(r.unit) || r.rateId === KERJA_JAM_ID
  const qtyText = (r, duration) => (r.qtyTyped || !hourWork(r) ? r.quantity : duration != null && duration > 0 ? String(duration) : r.quantity)
  // One date, the start and end meter; the duration is end meter less start meter.
  const meter = (v) => (String(v ?? '').trim() === '' ? null : Number(String(v).replace(/,/g, '')))
  const calc = (r) => {
    const rate = rateChoices.find((x) => x.id === r.rateId) || null
    const a = meter(r.startMeter)
    const b = meter(r.endMeter)
    const duration = a != null && b != null && Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) * 100) / 100 : null
    // hour work (Kerja jam, or the unit Hour): the quantity is the duration until somebody types one
    const typed = qtyText(r, duration).trim()
    const qty = typed ? evalExpr(typed) : null
    return { rate, duration, qty, amount: rate && qty != null ? qty * Number(rate.price) : null }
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
        // the first photo with a time fills in the date when it is still empty
        if (!r.date && photo.capturedAt) next.date = toLocalInput(photo.capturedAt).slice(0, 10)
        return next
      })
    )
  }
  // Several photos dropped at once: read each one's time and place, then put them into the
  // row's empty boxes in the order they were taken (Start meter, Start work, End work, End meter, Extra).
  const [dropOver, setDropOver] = useState(false)
  const [dropBusy, setDropBusy] = useState(false)
  async function dropPhotos(key, files) {
    const row = rows.find((r) => r.key === key)
    const empty = PHOTO_SLOTS.map(([k]) => k).filter((k) => !row?.photos?.[k])
    const list = [...(files || [])].filter((f) => f.type.startsWith('image/')).slice(0, empty.length)
    if (!list.length) return
    setDropBusy(true)
    try {
      const read = await Promise.all(
        list.map(async (file) => {
          const [blob, exif] = await Promise.all([compressImage(file), readExif(file).catch(() => ({}))])
          return {
            blob,
            capturedAt: (exif.time || new Date(file.lastModified || Date.now())).toISOString(),
            timeSource: exif.time ? GpsSource.EXIF : GpsSource.DEVICE,
            gps: exif.hasGps ? { lat: exif.lat, lng: exif.lng, source: GpsSource.EXIF, accuracy: null } : { lat: null, lng: null, source: GpsSource.NONE, accuracy: null }
          }
        })
      )
      read.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt))
      read.forEach((photo, i) => onPhoto(key, empty[i], photo))
    } catch {
      setError('Could not read one of the photos.')
    } finally {
      setDropBusy(false)
    }
  }
  const photoCount = (r) => Object.values(r.photos || {}).filter(Boolean).length

  // something typed and not saved yet: ask before closing
  const [asking, setAsking] = useState(false)
  const dirty = rows.some((r) => r.date || r.startMeter || r.endMeter || r.rateId || r.quantity.trim() || r.notes.trim() || photoCount(r))
  const cancel = () => {
    if (dirty) return setAsking(true) // asked in a box of the page itself (below)
    onClose(false)
  }

  async function save(e) {
    e.preventDefault()
    if (saving.current) return
    setError('')
    if (!operator) return setError('Choose an operator.')
    if (!machine) return setError('Choose a machine.')
    const list = rows.filter((r) => r.date || String(r.startMeter).trim() || String(r.endMeter).trim() || r.rateId || r.quantity.trim() || r.notes.trim() || photoCount(r))
    if (!list.length) return setError('Fill in at least one row.')
    for (let i = 0; i < list.length; i++) {
      const r = list[i]
      const at = bulk ? `Row ${rows.indexOf(r) + 1}: ` : ''
      if (!r.date) return setError(`${at}Choose the date.`)
      const a = meter(r.startMeter)
      const b = meter(r.endMeter)
      if ((a != null && !Number.isFinite(a)) || (b != null && !Number.isFinite(b))) return setError(`${at}The meter must be a number.`)
      if (a != null && b != null && b < a) return setError(`${at}The end meter is less than the start meter.`)
      if (r.qtyTyped && r.quantity.trim() && !(evalExpr(r.quantity) > 0)) return setError(`${at}Quantity must be a number or sum greater than 0 (e.g. 5+5+10).`)
    }
    const company = (companies || []).find((c) => c.id === machine.companyId) || null
    saving.current = true
    setBusy(true)
    const done = []
    try {
      for (const r of list) {
        const { rate, qty, duration } = calc(r)
        const ph = r.photos || {}
        await addManualTask({
          operator,
          machine,
          company,
          createdBy,
          // one date: the day of the work (no times)
          startTime: fromLocalInput(`${r.date}T00:00`),
          endTime: null,
          startMileage: meter(r.startMeter),
          endMileage: meter(r.endMeter),
          // the duration is the meter difference (hour meter: hours)
          durationMinutes: duration != null && duration >= 0 ? Math.round(duration * 60) : null,
          startGps: geoOf('', ph.start?.gps || ph.work?.gps),
          endGps: geoOf('', ph.end?.gps || ph.endwork?.gps),
          pieceRate: rate,
          unit: r.unit || undefined,
          quantity: qty,
          quantityExpr: isExpression(qtyText(r, null)) ? qtyText(r, null).trim() : null,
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

  const rateUnits = useMemo(() => {
    const seen = []
    for (const x of rateChoices) {
      const u = String(x.unit || '').trim()
      if (u && !seen.includes(u)) seen.push(u)
    }
    return seen.length ? seen : UNITS.map(([v]) => v)
  }, [rateChoices])
  const unitChoices = (cur) => (cur && !rateUnits.includes(cur) ? [cur, ...rateUnits] : rateUnits)
  const unitSelect = (r) => (
    <select value={r.unit} onChange={(e) => setRow(r.key, { unit: e.target.value })} className={input} aria-label="Unit">
      <option value="" />
      {/* the units of this machine's own piece rates, written as in Machinery Piece Rate (trip, jam, m …) */}
      {unitChoices(r.unit).map((u) => (
        <option key={u} value={u}>
          {u}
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
          <button type="button" onClick={cancel} className="flex h-9 w-9 items-center justify-center rounded-lg text-xl leading-none text-slate-500 hover:bg-slate-100" aria-label="Close">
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
                <option value="">{byMachine && !mId ? 'Choose a machine first' : opChoices.length ? 'Choose operator…' : ticked ? 'No operator: give the person a machine in MachTrek User setting' : 'No operators'}</option>
                {opChoices.map((o) => (
                  <option key={o.id} value={o.id}>
                    {plainName(o.name)}
                  </option>
                ))}
                {operator && !opChoices.some((o) => o.id === operator.id) && <option value={operator.id}>{plainName(operator.name)}</option>}
              </select>
            </label>
            <label className={`block ${byMachine ? 'sm:order-1' : ''}`}>
              <span className={label}>Machine</span>
              <select value={mId} onChange={(e) => setMId(e.target.value)} disabled={Boolean(machineId) || (!byMachine && mChoices.length === 1)} className={input}>
                <option value="">{byMachine ? (mChoices.length ? 'Choose machine…' : 'No machines') : !operator ? 'Choose an operator first' : mChoices.length ? 'Choose machine…' : 'No machine assigned'}</option>
                {mChoices.map((m) => (
                  <option key={m.id} value={m.id}>
                    {machineText(m)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {(
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[1220px] table-fixed text-sm">
                <colgroup>
                  <col className="w-10" />
                  <col className="w-[160px]" />
                  <col className="w-[110px]" />
                  <col className="w-[110px]" />
                  <col className="w-[90px]" />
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
                    <th className="px-2 py-2">Date</th>
                    <th className="px-2 py-2">Start meter</th>
                    <th className="px-2 py-2">End meter</th>
                    <th className="px-2 py-2">Duration</th>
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
                          <input type="date" value={r.date} onChange={(e) => setRow(r.key, { date: e.target.value })} className={input} aria-label={`Row ${i + 1} date`} />
                        </td>
                        <td className="px-2 py-2">
                          <input value={r.startMeter} onChange={(e) => setRow(r.key, { startMeter: e.target.value })} inputMode="decimal" className={`${input} tabular-nums`} aria-label={`Row ${i + 1} start meter`} />
                        </td>
                        <td className="px-2 py-2">
                          <input value={r.endMeter} onChange={(e) => setRow(r.key, { endMeter: e.target.value })} inputMode="decimal" className={`${input} tabular-nums ${c.duration != null && c.duration < 0 ? 'border-red-400 bg-red-50' : ''}`} aria-label={`Row ${i + 1} end meter`} />
                        </td>
                        <td className="px-2 py-2">
                          {/* end meter less start meter */}
                          <div className={`flex h-10 items-center justify-end rounded-lg bg-slate-50 px-2.5 text-sm font-semibold tabular-nums ${c.duration != null && c.duration < 0 ? 'text-red-600' : 'text-slate-800'}`} aria-label={`Row ${i + 1} duration`}>
                            {c.duration != null ? c.duration : '—'}
                          </div>
                        </td>
                        <td className="px-2 py-2">{areaSelect(r)}</td>
                        <td className="px-2 py-2">{rateSelect(r)}</td>
                        <td className="px-2 py-2">
                          <input value={qtyText(r, c.duration)} onChange={(e) => setRow(r.key, { quantity: e.target.value, qtyTyped: true })} className={input} aria-label={`Row ${i + 1} quantity`} />
                          {/* a sum (1+1) is counted as it is typed */}
                          {isExpression(qtyText(r, c.duration)) && (
                            <span className={`mt-1 block text-right text-xs font-semibold tabular-nums ${c.qty != null && c.qty > 0 ? 'text-brand' : 'text-red-600'}`}>{c.qty != null && Number.isFinite(c.qty) ? `= ${Math.round(c.qty * 1000) / 1000}` : 'Not a sum'}</span>
                          )}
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
                          <button type="button" onClick={(e) => (setNoteText(r.notes), setNoteAt(e.currentTarget.getBoundingClientRect()), setNoteRow(r.key))} title={r.notes.trim() ? r.notes : 'Add a remark'} className={`relative mx-auto flex h-10 w-12 items-center justify-center rounded-lg border-2 ${r.notes.trim() ? 'border-brand bg-brand/5 text-brand' : 'border-dashed border-slate-300 text-slate-400 hover:border-brand hover:text-brand'}`} aria-label={`Row ${i + 1} remark`}>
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
            <Button type="button" variant="secondary" onClick={cancel} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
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
            </div>
            {/* all the photos at once: they go into the empty boxes below, oldest first */}
            <label
              onDragOver={(e) => (e.preventDefault(), setDropOver(true))}
              onDragLeave={() => setDropOver(false)}
              onDrop={(e) => (e.preventDefault(), setDropOver(false), dropPhotos(photoRow, e.dataTransfer.files))}
              className={`mb-3 flex h-20 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed text-sm ${dropOver ? 'border-brand bg-brand/5 text-brand' : 'border-slate-300 text-slate-500 hover:border-brand hover:text-brand'}`}
            >
              <span className="font-semibold">{dropBusy ? 'Reading…' : 'Drag & drop'}</span>
              <input type="file" accept="image/*" multiple hidden onChange={(e) => (dropPhotos(photoRow, e.target.files), (e.target.value = ''))} />
            </label>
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
      {/* not saved yet: are you sure? */}
      {asking && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl" role="alertdialog" aria-label="Not saved yet">
            <p className="text-base font-bold text-slate-800">Not saved yet</p>
            <p className="mt-1 text-sm text-slate-600">What you filled in is not saved. Are you sure you want to cancel?</p>
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="secondary" autoFocus onClick={() => setAsking(false)}>
                Keep editing
              </Button>
              <button type="button" onClick={() => onClose(false)} className="h-11 rounded-xl bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700">
                Yes, cancel
              </button>
            </div>
          </div>
        </div>
      )}
      {noteRow && noteAt && (
        // a small box right under the book icon (click outside closes it without saving)
        <div className="fixed inset-0 z-[60]" onMouseDown={(e) => e.target === e.currentTarget && setNoteRow(null)}>
          <div
            className="absolute w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-2xl"
            style={{ left: Math.max(8, Math.min(noteAt.right - 288, window.innerWidth - 296)), top: noteAt.bottom + 180 > window.innerHeight ? Math.max(8, noteAt.top - 178) : noteAt.bottom + 6 }}
          >
            <textarea autoFocus rows={4} value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Remark…" className={`${input} h-auto py-2`} />
            <div className="mt-2 flex justify-end gap-2">
              <button type="button" onClick={() => setNoteRow(null)} className="h-8 rounded-lg px-3 text-sm font-semibold text-slate-600 hover:bg-slate-100">
                Cancel
              </button>
              <button type="button" onClick={() => (setRow(noteRow, { notes: noteText.trim() }), setNoteRow(null))} className="h-8 rounded-lg bg-slate-900 px-3 text-sm font-semibold text-white hover:bg-slate-700">
                Save
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}

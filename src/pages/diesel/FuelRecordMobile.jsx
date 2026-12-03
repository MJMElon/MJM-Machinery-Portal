import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { Spinner } from '../../components/ui.jsx'
import { IconCamera, IconCheck } from '../../components/icons.jsx'
import { listFuelRecords, listVehicles, removeRecordPhoto, saveFuelRecord, uploadRecordPhoto, vehicleLabel } from '../../lib/diesel.js'
import { METER_READER_VERSION, readMeterPhoto, readPhotoWords } from '../../lib/ocr.js'
import { machinesOnPhoto } from '../../lib/machineMatch.js'
import { machineStatus } from '../../lib/cmms.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { day, num, sum, today } from '../../lib/format.js'
import { useT } from '../worker/prefs.jsx'

// Diesel Usage Record in Worker CMMS (/app/fuel), for site workers. The
// module opens straight on the camera. The recorder takes three photos in any
// order and the system works out which is which:
//   machine  a photo of the machine's number plate, or of its code label
//            (look-alike machines without a plate carry a label, e.g. FT15)
//   zero   a photo of the pump meter showing 0000
//   after  a photo of the pump meter with the litres
// Each is checked as it is taken (the plate / label is a machine of this company, a meter
// that should be 0000 is 0000, the litres are readable). Then the record:
// plate and litres (both changeable), date, time and recorder (fixed), the
// three photos (tap one to take it again), and Submit. Entries land in
// Estate Fuel Record with the three photos attached.
// The machine photo is kept in the qr_photo_path column (named when the machine was found by a QR code).
const SLOTS = ['machine', 'zero', 'after']
// What each photo is called on screen (zero = the meter at 0000, before filling).
const NEED = { machine: 'Machine', zero: 'Before', after: 'After' }
const SHORT = NEED
// After this many failed tries on one photo, a way round is offered (the worker is never stuck).
const TRIES = 2

/** The frame on screen as a JPEG file (full camera resolution). */
async function grab(video) {
  const c = document.createElement('canvas')
  c.width = video.videoWidth
  c.height = video.videoHeight
  c.getContext('2d').drawImage(video, 0, 0)
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9))
  return new File([blob], 'photo.jpg', { type: 'image/jpeg' })
}

export default function FuelRecordMobile() {
  const t = useT()
  const { company, access } = useOutletContext()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [machines, setMachines] = useState([])
  const [records, setRecords] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [shots, setShots] = useState({}) // slot → { file, url, value?, unchecked? } ; machine also { machineId, candidates? }
  const shotsRef = useRef({}) // the same, for callbacks of the live camera
  const [fails, setFails] = useState(0) // photos in a row that could not be read
  const [message, setMessage] = useState(null) // { tone: 'error' | 'ok', text }
  const [checking, setChecking] = useState(false)
  const [review, setReview] = useState(false)
  const [machineId, setMachineId] = useState('')
  const [litres, setLitres] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(null)

  const canAdd = access.can('fuel_record', 'add')

  const load = useCallback(async () => {
    try {
      const [m, r] = await Promise.all([listVehicles(company.id), listFuelRecords(company.id).catch(() => [])])
      setMachines(m)
      setRecords(r)
      setError('')
    } catch (e) {
      setError(e.message || t('Could not load.'))
    } finally {
      setLoading(false)
    }
  }, [company.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load()
  }, [load])

  // Machines that take fuel and are in use
  const usable = useMemo(() => machines.filter((m) => m.fuel_type !== 'none' && machineStatus(m) !== 'inactive'), [machines])
  const machineById = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines])
  const mine = records.filter((r) => r.created_by === user?.id && r.record_date === today())

  // ---- photos
  const firstMissing = (s) => SLOTS.find((k) => !s[k])
  function setShot(slot, shot) {
    const prev = shotsRef.current
    if (prev[slot]?.url) URL.revokeObjectURL(prev[slot].url)
    const next = { ...prev, [slot]: shot }
    shotsRef.current = next
    setShots(next)
    if (!firstMissing(next)) {
      // All three: the record, with what was read
      setMachineId(next.machine?.machineId || '')
      setLitres(next.after?.value != null ? String(next.after.value) : '')
      setReview(true)
    }
    setFails(0)
    if (navigator.vibrate) navigator.vibrate(80)
  }
  const fail = (text, unreadable) => {
    if (unreadable) setFails((n) => n + 1)
    setMessage({ tone: 'error', text })
  }
  // Take a photo out of the set (tap its picture) to take it again.
  function dropShot(slot) {
    const prev = shotsRef.current
    if (prev[slot]?.url) URL.revokeObjectURL(prev[slot].url)
    const next = { ...prev }
    delete next[slot]
    shotsRef.current = next
    setShots(next)
    setMessage(null)
  }

  /**
   * A photo, whatever it shows: a number plate or code label → the machine; a
   * meter at 0000 → Before; a meter with litres → After. Kept, or the reason
   * it is not. While the machine is still missing, the words on the photo are
   * read at the same time as the meter.
   */
  async function takePhoto(file) {
    setMessage(null)
    setChecking(true)
    try {
      const have = shotsRef.current
      const [lines, meter] = await Promise.all([have.machine ? null : readPhotoWords(file), readMeterPhoto(file, { allowZero: true })])
      if (lines) {
        const found = machinesOnPhoto(lines, machines)
        // Just a number that is also a model's ("130") on a photo of a meter: the meter.
        const { machines: hits, read, close, byModel } = found.numberOnly && meter.litres != null ? { machines: [], read: [] } : found
        const inUse = hits.filter((m) => usable.includes(m))
        if (inUse.length === 1) {
          setShot('machine', { file, url: URL.createObjectURL(file), machineId: inUse[0].id, close, byModel })
          return setMessage({ tone: 'ok', text: `✓ ${vehicleLabel(inUse[0])}` })
        }
        if (inUse.length > 1) {
          // Two or more machines carry what was read: the recorder picks one of them on the next screen.
          setShot('machine', { file, url: URL.createObjectURL(file), machineId: '', candidates: inUse.map((m) => m.id), byModel })
          return setMessage({ tone: 'ok', text: t('Several machines match — choose on the next screen.') })
        }
        if (hits.length) return fail(t('{machine} is inactive or takes no fuel.', { machine: vehicleLabel(hits[0]) }))
        // A plate or code was read but is not a machine of this company (and the photo is no meter).
        if (meter.litres == null && read.length) return fail(t('“{text}” is not a machine of {company}. Take the plate or the number label again.', { text: read.join(' '), company: company.name }))
      }
      const value = meter.litres
      if (value == null) return fail(have.machine ? t('Could not read the meter — please take it again.') : t('Plate, number label or meter not clear — please take it again.'), true)
      if (value === 0) {
        setShot('zero', { file, url: URL.createObjectURL(file), value: 0 })
        return setMessage({ tone: 'ok', text: t('✓ Before (meter at 0000)') })
      }
      // A second meter photo with litres while the 0000 photo is still missing: the meter was not reset.
      if (have.after && !have.zero) return fail(t('Meter not reset — it shows {n}, not 0000.', { n: value }))
      setShot('after', { file, url: URL.createObjectURL(file), value })
      setMessage({ tone: 'ok', text: t('✓ {n} litres', { n: value }) })
    } finally {
      setChecking(false)
    }
  }

  // A way round after photos that cannot be read: keep the photo as one of the
  // missing ones, unchecked (the office sees it on the record).
  async function keepUnchecked(slot, file) {
    setMessage(null)
    setShot(slot, { file, url: URL.createObjectURL(file), unchecked: true, value: null, machineId: '' })
  }

  // ---- submit
  const machine = machineById.get(machineId)
  const overTank = machine?.tank_capacity_l && Number(litres) > Number(machine.tank_capacity_l)
  async function submit() {
    if (!machineId) return setMessage({ tone: 'error', text: t('Choose the machine or vehicle.') })
    if (!(Number(litres) > 0)) return setMessage({ tone: 'error', text: t('Enter the litres taken.') })
    setBusy(true)
    setMessage(null)
    const paths = {}
    try {
      for (const slot of SLOTS) if (shots[slot]) paths[slot] = await uploadRecordPhoto(company.id, user.id, shots[slot].file)
      // What the office should know: anything not checked by the camera, or changed by hand.
      const notes = []
      if (shots.machine?.unchecked) notes.push('Machine chosen by hand (plate / label not read)')
      else if (shots.machine?.byModel && shots.machine.machineId && shots.machine.machineId !== machineId) notes.push('Machine changed by hand from the photo')
      else if (shots.machine?.byModel) notes.push(`Machine found by its model on the photo (${machine?.model || ''}), not by plate / label`)
      else if (shots.machine?.candidates) notes.push('Machine chosen from several that matched the photo')
      else if (shots.machine?.close) notes.push('Plate / label read with one character different')
      else if (shots.machine?.machineId && shots.machine.machineId !== machineId) notes.push('Machine changed by hand from the photo')
      if (shots.zero?.unchecked) notes.push('Meter 0000 not checked')
      if (shots.after?.unchecked) notes.push('Litres typed by hand')
      else if (shots.after?.value != null && Number(litres) !== Number(shots.after.value)) notes.push(`Litres changed by hand (meter read ${shots.after.value})`)
      await saveFuelRecord(company.id, {
        record_date: today(),
        machine_id: machineId,
        litres: Number(litres),
        issued_by: user.fullName || user.email || null,
        photo_path: paths.after || null,
        qr_photo_path: paths.machine || null, // the machine photo (plate / label)
        zero_photo_path: paths.zero || null,
        remark: notes.length ? notes.join(' · ') : null
      })
      setSaved({ machine: vehicleLabel(machine), litres: Number(litres), date: today() })
      restart()
      load()
    } catch (e) {
      Object.values(paths).forEach(removeRecordPhoto)
      setMessage({ tone: 'error', text: e.message || t('Could not send. Please try again.') })
    } finally {
      setBusy(false)
    }
  }

  function restart() {
    Object.values(shotsRef.current).forEach((s) => s?.url && URL.revokeObjectURL(s.url))
    shotsRef.current = {}
    setShots({})
    setFails(0)
    setReview(false)
    setMachineId('')
    setLitres('')
    setMessage(null)
  }

  if (loading)
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-8 w-8" />
      </div>
    )

  if (!canAdd)
    return (
      <div className="mx-auto max-w-md rounded-2xl bg-amber-50 p-5 text-center text-amber-900">
        <p className="text-lg font-bold">{t('No access')}</p>
        <p className="mt-1 text-sm">{t('You cannot add fuel records for {company}. Ask your admin to tick “Add records” for you (Fuel Usage Record).', { company: company.name })}</p>
      </div>
    )

  if (saved)
    return (
      <div className="mx-auto max-w-md space-y-5 text-center">
        <div className="rounded-3xl bg-green-50 p-8">
          <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-green-600 text-white">
            <IconCheck width={44} height={44} />
          </span>
          <p className="mt-4 text-2xl font-bold text-green-900">{t('Sent')}</p>
          <p className="mt-1 text-lg text-green-900">
            {num(saved.litres, 2)} L · {saved.machine}
          </p>
          <p className="text-sm text-green-800">{day(saved.date)}</p>
        </div>
        <button onClick={() => setSaved(null)} className="h-16 w-full rounded-2xl bg-brand text-xl font-bold text-white active:bg-brand-dark">
          {t('Add another')}
        </button>
        <button onClick={() => navigate('/app')} className="h-14 w-full rounded-2xl border border-slate-300 bg-white text-lg font-semibold text-slate-700">
          {t('Back to Worker CMMS')}
        </button>
        <Today mine={mine} machineById={machineById} />
      </div>
    )

  if (error) return <p className="mx-auto max-w-md rounded-2xl bg-red-100 p-4 text-base font-medium text-red-800">{error}</p>

  if (review)
    return (
      <Review
        company={company}
        user={user}
        shots={shots}
        machines={usable}
        machineId={machineId}
        setMachineId={setMachineId}
        litres={litres}
        setLitres={setLitres}
        overTank={overTank ? machine.tank_capacity_l : null}
        message={message}
        busy={busy}
        onRetake={(slot) => {
          setReview(false)
          dropShot(slot)
        }}
        onSubmit={submit}
      />
    )

  return (
    <Camera
      shots={shots}
      onDrop={dropShot}
      fails={fails}
      message={message}
      checking={checking}
      onPhoto={takePhoto}
      onKeepUnchecked={keepUnchecked}
      onCancel={() => (Object.keys(shots).length ? restart() : navigate('/app'))}
    />
  )
}

// ---- camera -----------------------------------------------------------------

function Camera({ shots, onDrop, fails, message, checking, onPhoto, onKeepUnchecked, onCancel }) {
  const t = useT()
  const video = useRef(null)
  const fileInput = useRef(null)
  const [live, setLive] = useState(null) // null = starting, true = live camera, false = no camera (photo picker instead)
  const [lastFile, setLastFile] = useState(null) // the last photo, for "use it anyway"

  // Start the back camera; without it (no permission, old phone) the phone's own camera app is used.
  useEffect(() => {
    let stream = null
    let stopped = false
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false
        })
        if (stopped) return stream.getTracks().forEach((tr) => tr.stop())
        video.current.srcObject = stream
        await video.current.play().catch(() => {})
        setLive(true)
      } catch {
        if (!stopped) setLive(false)
      }
    }
    if (navigator.mediaDevices?.getUserMedia) start()
    else setLive(false)
    return () => {
      stopped = true
      stream?.getTracks().forEach((tr) => tr.stop())
    }
  }, [])

  async function shoot() {
    if (checking) return
    if (!live) return fileInput.current?.click()
    const file = await grab(video.current)
    setLastFile(file)
    onPhoto(file)
  }
  async function picked(file) {
    if (!file) return
    setLastFile(file)
    onPhoto(file)
  }

  const missing = SLOTS.filter((s) => !shots[s])
  return (
    <div className="mx-auto max-w-md space-y-3">
      {/* The camera as it is: nothing to line up with */}
      <div className="relative overflow-hidden rounded-2xl bg-black">
        <video ref={video} playsInline muted autoPlay className={`block h-auto w-full ${live ? '' : 'hidden'}`} />
        {live === null && (
          <div className="flex h-72 items-center justify-center text-white">
            <Spinner className="h-8 w-8" />
          </div>
        )}
        {live === false && (
          <button type="button" onClick={() => fileInput.current?.click()} className="flex h-72 w-full flex-col items-center justify-center gap-3 text-white">
            <IconCamera width={56} height={56} />
            <span className="px-6 text-center text-lg font-bold">{t('Tap to open the camera')}</span>
          </button>
        )}
        {checking && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/50 text-white">
            <Spinner className="h-8 w-8" />
            <span className="text-base font-semibold">{t('Checking the photo…')}</span>
          </div>
        )}
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          picked(e.target.files?.[0])
          e.target.value = ''
        }}
      />

      {message && (
        <p className={`rounded-2xl p-3 text-center text-lg font-bold ${message.tone === 'ok' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>{message.text}</p>
      )}

      {/* A way round after photos that cannot be read: keep the last one as a missing photo */}
      {fails >= TRIES && lastFile && !checking && missing.length > 0 && (
        <div className="space-y-2 rounded-2xl border-2 border-dashed border-amber-400 bg-amber-50 p-3">
          <p className="text-sm font-semibold text-amber-900">{t('Still not read? Keep the last photo as:')}</p>
          <div className="flex flex-wrap gap-2">
            {missing.map((s) => (
              <button key={s} type="button" onClick={() => onKeepUnchecked(s, lastFile)} className="rounded-xl bg-white px-3 py-2 text-base font-semibold text-amber-900 ring-1 ring-amber-300">
                {t(NEED[s])}
              </button>
            ))}
          </div>
          <p className="text-xs text-amber-800">{t('It is marked unchecked; you choose the machine or type the litres on the next screen.')}</p>
        </div>
      )}

      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <button type="button" onClick={onCancel} className="h-12 rounded-2xl border border-slate-300 bg-white text-base font-semibold text-slate-700">
          {Object.keys(shots).length ? t('Start again') : t('Cancel')}
        </button>
        <button
          type="button"
          onClick={shoot}
          disabled={checking}
          aria-label={t('Take photo')}
          className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-brand bg-white text-brand shadow-lg active:scale-95 disabled:opacity-50"
        >
          <IconCamera width={34} height={34} />
        </button>
        <span />
      </div>

      {/* The three photos, ticked as they are taken (any order); tap one to take it again */}
      <div className="grid grid-cols-3 gap-2">
        {SLOTS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={!shots[s]}
            onClick={() => onDrop(s)}
            title={shots[s] ? t('Tap to take it again') : undefined}
            className={`relative h-28 overflow-hidden rounded-2xl border-2 ${shots[s] ? (shots[s].unchecked ? 'border-amber-500 bg-slate-800' : 'border-green-600 bg-slate-800') : 'border-dashed border-slate-300 bg-white'}`}
          >
            {shots[s] && <img src={shots[s].url} alt="" className="h-full w-full object-cover" />}
            {shots[s] ? (
              <span
                className={`absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full text-white shadow ${shots[s].unchecked ? 'bg-amber-500' : 'bg-green-600'}`}
                aria-label={shots[s].unchecked ? t('unchecked') : t('Done')}
              >
                {shots[s].unchecked ? '!' : <IconCheck width={20} height={20} />}
              </span>
            ) : (
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="h-8 w-8 rounded-full border-2 border-slate-300" />
              </span>
            )}
            <span className={`absolute inset-x-0 bottom-0 px-1 py-1 text-sm font-bold ${shots[s] ? 'bg-black/60 text-white' : 'text-slate-500'}`}>{t(SHORT[s])}</span>
          </button>
        ))}
      </div>
      {Object.keys(shots).length > 0 && <p className="text-center text-xs text-slate-500">{t('Tap a photo to take it again.')}</p>}
      <p className="text-center text-xs text-slate-400">
        {t('Meter reader')} v{METER_READER_VERSION}
      </p>
    </div>
  )
}

// ---- the record, after the three photos --------------------------------------

function Review({ company, user, shots, machines, machineId, setMachineId, litres, setLitres, overTank, message, busy, onRetake, onSubmit }) {
  const t = useT()
  const [now] = useState(() => new Date())
  const machine = machines.find((m) => m.id === machineId)
  // Machines that matched the photo come first in the list
  const first = new Set(shots.machine?.candidates || [])
  const listed = first.size ? [...machines.filter((m) => first.has(m.id)), ...machines.filter((m) => !first.has(m.id))] : machines
  const field = 'rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200'
  return (
    <div className="mx-auto max-w-md space-y-4 pb-10">
      <div className={field}>
        <p className="text-sm font-semibold text-slate-500">{t('Plate / machine')}</p>
        <p className="mt-1 break-words font-display text-4xl font-extrabold tracking-tight text-slate-900">{machine ? machine.reg_no || machine.name : '—'}</p>
        {machine && machine.reg_no && machine.reg_no !== machine.name && <p className="text-base text-slate-600">{machine.name}</p>}
        <select
          value={machineId}
          onChange={(e) => setMachineId(e.target.value)}
          className="mt-3 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900"
          aria-label={t('Machine or vehicle')}
        >
          <option value="">{t('Choose…')}</option>
          {listed.map((m) => (
            <option key={m.id} value={m.id}>
              {vehicleLabel(m)}
              {m.machine_type ? ` · ${m.machine_type}` : ''}
            </option>
          ))}
        </select>
        {shots.machine?.unchecked && <p className="mt-2 text-sm font-medium text-amber-700">{t('The plate / label was not read — choose the machine above.')}</p>}
        {shots.machine?.candidates && !machineId && <p className="mt-2 text-sm font-medium text-amber-700">{t('Several machines match the photo — choose the right one above.')}</p>}
      </div>

      <div className={field}>
        <p className="text-sm font-semibold text-slate-500">{t('Diesel taken (litres)')}</p>
        <div className="relative mt-1">
          <input
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            value={litres}
            onChange={(e) => setLitres(e.target.value)}
            className="h-20 w-full rounded-xl border border-slate-300 bg-white px-4 pr-14 text-center text-5xl font-extrabold tabular-nums text-slate-900"
            aria-label={t('Litres')}
          />
          <span className="pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 text-2xl font-semibold text-slate-400">L</span>
        </div>
        {overTank && <p className="mt-2 text-sm font-medium text-red-700">{t('More than the tank ({tank} L). Check the number.', { tank: num(overTank, 0) })}</p>}
        {shots.after?.unchecked && <p className="mt-2 text-sm font-medium text-amber-700">{t('The meter was not read — type the litres.')}</p>}
      </div>

      <dl className={`${field} grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-base`}>
        <dt className="text-slate-500">{t('Date')}</dt>
        <dd className="font-semibold text-slate-900">{day(today())}</dd>
        <dt className="text-slate-500">{t('Time')}</dt>
        <dd className="font-semibold text-slate-900">{now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</dd>
        <dt className="text-slate-500">{t('Recorded by')}</dt>
        <dd className="font-semibold text-slate-900">{user?.fullName || user?.email}</dd>
        <dt className="text-slate-500">{t('Company')}</dt>
        <dd className="font-semibold text-slate-900">{company.name}</dd>
      </dl>

      <div>
        <p className="mb-2 text-sm font-semibold text-slate-500">{t('Photos — tap one to take it again')}</p>
        <div className="grid grid-cols-3 gap-2">
          {SLOTS.map((s) => (
            <button key={s} type="button" onClick={() => onRetake(s)} className="relative h-28 overflow-hidden rounded-2xl bg-slate-800">
              {shots[s] && <img src={shots[s].url} alt="" className="h-full w-full object-cover" />}
              <span className={`absolute inset-x-0 bottom-0 px-1 py-0.5 text-xs text-white ${shots[s]?.unchecked ? 'bg-amber-600/90' : 'bg-black/60'}`}>
                {t(SHORT[s])}
                {shots[s]?.unchecked ? ` · ${t('unchecked')}` : ''}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Only problems here; the camera's "✓ …" notes stay behind */}
      {message?.tone === 'error' && <p className="rounded-2xl bg-red-100 p-3 text-center text-base font-bold text-red-800">{message.text}</p>}

      <button onClick={onSubmit} disabled={busy} className="h-16 w-full rounded-2xl bg-brand text-xl font-bold text-white active:bg-brand-dark disabled:opacity-50">
        {busy ? t('Sending…') : t('Submit')}
      </button>
    </div>
  )
}

// What this person sent today, so nothing is sent twice.
function Today({ mine, machineById }) {
  const t = useT()
  if (!mine.length) return null
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 text-left">
      <p className="mb-2 text-sm font-semibold text-slate-500">
        {t('Sent by you today')} · {num(sum(mine, 'litres'), 2)} L
      </p>
      <ul className="divide-y divide-slate-100">
        {mine.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-base">
            <span className="min-w-0 truncate text-slate-800">{vehicleLabel(machineById.get(r.machine_id))}</span>
            <span className="shrink-0 font-semibold tabular-nums text-slate-900">{num(r.litres, 2)} L</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

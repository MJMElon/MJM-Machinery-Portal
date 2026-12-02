import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { Spinner } from '../../components/ui.jsx'
import { IconCamera, IconCheck } from '../../components/icons.jsx'
import { listFuelRecords, listVehicles, removeRecordPhoto, saveFuelRecord, uploadRecordPhoto, vehicleLabel } from '../../lib/diesel.js'
import { METER_READER_VERSION, readMeterPhoto } from '../../lib/ocr.js'
import { machineOfQr, readQrFrom } from '../../lib/qr.js'
import { machineStatus } from '../../lib/cmms.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { day, num, sum, today } from '../../lib/format.js'
import { useT } from '../worker/prefs.jsx'

// Diesel Usage Record in Worker CMMS (/app/fuel), for site workers. The
// module opens straight on the camera; three photos, in any order:
//   qr     the machine's QR label — read live, the photo is taken by itself
//   zero   the pump meter showing 0000 before filling
//   after  the pump meter after filling (the litres)
// Each is checked as it is taken (QR found and a machine of this company,
// meter at 0000, litres readable). Then the record: plate and litres (both
// changeable), date, time and recorder (fixed), the three photos (tap one to
// take it again), and Submit. Entries land in Estate Fuel Record with the
// three photos attached.
const SLOTS = ['qr', 'zero', 'after']
const PROMPT = {
  qr: 'Point at the machine’s QR code',
  zero: 'Photo of the meter showing 0000',
  after: 'Photo of the meter after filling'
}
const SHORT = { qr: 'QR code', zero: '0000', after: 'After' }
const SCAN_MS = 350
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
  const [shots, setShots] = useState({}) // slot → { file, url, value?, unchecked? } ; qr also { machineId }
  const shotsRef = useRef({}) // the same, for callbacks of the live camera
  const [active, setActive] = useState('qr')
  const [fails, setFails] = useState({ qr: 0, zero: 0, after: 0 })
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
    const missing = firstMissing(next)
    if (missing) setActive(missing)
    else {
      // All three: the record, with what was read
      setMachineId(next.qr?.machineId || '')
      setLitres(next.after?.value != null ? String(next.after.value) : '')
      setReview(true)
    }
    setFails((f) => ({ ...f, [slot]: 0 }))
    if (navigator.vibrate) navigator.vibrate(80)
  }
  const fail = (slot, text) => {
    setFails((f) => ({ ...f, [slot]: f[slot] + 1 }))
    setMessage({ tone: 'error', text })
  }

  /** A QR text seen (live or in a photo): the machine, or why not. */
  function qrMachine(text) {
    const m = machineOfQr(text, machines)
    if (!m) return { error: t('This QR is not a machine of {company}.', { company: company.name }) }
    if (!usable.includes(m)) return { error: t('{machine} is inactive or takes no fuel.', { machine: vehicleLabel(m) }) }
    return { machine: m }
  }

  /** A photo for the slot in hand: check it, then keep it or say what is wrong. */
  async function takeFor(slot, file, source) {
    setMessage(null)
    setChecking(true)
    try {
      if (slot === 'qr') {
        const text = await readQrFrom(source)
        if (!text) return fail('qr', t('QR not clear — please take it again.'))
        const r = qrMachine(text)
        if (r.error) return fail('qr', r.error)
        setShot('qr', { file, url: URL.createObjectURL(file), machineId: r.machine.id })
        return setMessage({ tone: 'ok', text: vehicleLabel(r.machine) })
      }
      const { litres: value } = await readMeterPhoto(file, { allowZero: true })
      if (slot === 'zero') {
        if (value == null) return fail('zero', t('Could not read the meter — please take it again.'))
        if (value !== 0) return fail('zero', t('Meter not reset — it shows {n}, not 0000.', { n: value }))
        return setShot('zero', { file, url: URL.createObjectURL(file), value: 0 })
      }
      if (value == null) return fail('after', t('Could not read the litres — please take it again.'))
      if (value === 0) return fail('after', t('The meter still shows 0000. Fill first, then take this photo.'))
      setShot('after', { file, url: URL.createObjectURL(file), value })
    } finally {
      setChecking(false)
    }
  }

  // A way round after repeated failures: keep the photo unchecked (the office sees it on the record).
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
      if (shots.qr?.unchecked) notes.push('Machine chosen by hand (QR not read)')
      else if (shots.qr?.machineId && shots.qr.machineId !== machineId) notes.push('Machine changed by hand from the QR')
      if (shots.zero?.unchecked) notes.push('Meter 0000 not checked')
      if (shots.after?.unchecked) notes.push('Litres typed by hand')
      else if (shots.after?.value != null && Number(litres) !== Number(shots.after.value)) notes.push(`Litres changed by hand (meter read ${shots.after.value})`)
      await saveFuelRecord(company.id, {
        record_date: today(),
        machine_id: machineId,
        litres: Number(litres),
        issued_by: user.fullName || user.email || null,
        photo_path: paths.after || null,
        qr_photo_path: paths.qr || null,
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
    setActive('qr')
    setFails({ qr: 0, zero: 0, after: 0 })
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
          setActive(slot)
          setMessage(null)
        }}
        onSubmit={submit}
      />
    )

  return (
    <Camera
      shots={shots}
      active={active}
      setActive={(s) => {
        setActive(s)
        setMessage(null)
      }}
      fails={fails}
      message={message}
      checking={checking}
      onPhoto={takeFor}
      onLiveQr={(text, video) => {
        // Seen live while the QR photo is still missing: take it straight away.
        const r = qrMachine(text)
        if (r.error) return setMessage({ tone: 'error', text: r.error })
        grab(video).then((file) => {
          setShot('qr', { file, url: URL.createObjectURL(file), machineId: r.machine.id })
          setMessage({ tone: 'ok', text: vehicleLabel(r.machine) })
        })
      }}
      onKeepUnchecked={keepUnchecked}
      onCancel={() => (Object.keys(shots).length ? restart() : navigate('/app'))}
    />
  )
}

// ---- camera -----------------------------------------------------------------

function Camera({ shots, active, setActive, fails, message, checking, onPhoto, onLiveQr, onKeepUnchecked, onCancel }) {
  const t = useT()
  const video = useRef(null)
  const fileInput = useRef(null)
  const [live, setLive] = useState(null) // null = starting, true = live camera, false = no camera (photo picker instead)
  const [lastFile, setLastFile] = useState(null) // the last photo of this slot, for "use it anyway"
  const checkingRef = useRef(false)
  checkingRef.current = checking
  const scanning = useRef(false)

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

  // While the QR photo is missing (or being taken again), look for a QR in the live picture.
  const needQr = !shots.qr || active === 'qr'
  useEffect(() => {
    if (!live || !needQr) return
    let alive = true
    let lastText = ''
    const timer = setInterval(async () => {
      const v = video.current
      if (!alive || scanning.current || checkingRef.current || !v?.videoWidth) return
      scanning.current = true
      try {
        const text = await readQrFrom(v, 720)
        if (alive && text && text !== lastText) {
          lastText = text
          onLiveQr(text, v)
        }
      } finally {
        scanning.current = false
      }
    }, SCAN_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [live, needQr]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setLastFile(null), [active])

  async function shoot() {
    if (checking) return
    if (!live) return fileInput.current?.click()
    const file = await grab(video.current)
    setLastFile(file)
    onPhoto(active, file, video.current)
  }
  async function picked(file) {
    if (!file) return
    setLastFile(file)
    const bmp = await createImageBitmap(file).catch(() => null)
    onPhoto(active, file, bmp || (await fileImage(file)))
  }

  return (
    <div className="mx-auto max-w-md space-y-3">
      {/* The big prompt: what to photograph now */}
      <div className="rounded-2xl bg-slate-900 px-4 py-3 text-center text-white">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
          {t('Photo {n} of 3', { n: SLOTS.indexOf(active) + 1 })}
        </p>
        <p className="mt-0.5 text-2xl font-extrabold leading-tight">{t(PROMPT[active])}</p>
      </div>

      <div className="relative overflow-hidden rounded-2xl bg-black" style={{ aspectRatio: '3 / 4' }}>
        <video ref={video} playsInline muted autoPlay className={`h-full w-full object-cover ${live ? '' : 'hidden'}`} />
        {live === null && (
          <div className="absolute inset-0 flex items-center justify-center text-white">
            <Spinner className="h-8 w-8" />
          </div>
        )}
        {live === false && (
          <button type="button" onClick={() => fileInput.current?.click()} className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-white">
            <IconCamera width={56} height={56} />
            <span className="px-6 text-center text-lg font-bold">{t('Tap to open the camera')}</span>
          </button>
        )}
        {live && active === 'qr' && <div className="pointer-events-none absolute inset-[18%] rounded-3xl border-4 border-white/80" />}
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

      {/* A way round after repeated failures */}
      {fails[active] >= TRIES && lastFile && !checking && (
        <button type="button" onClick={() => onKeepUnchecked(active, lastFile)} className="w-full rounded-2xl border-2 border-dashed border-amber-400 bg-amber-50 px-4 py-3 text-base font-semibold text-amber-900">
          {active === 'qr' ? t('Use this photo and choose the machine by hand') : active === 'zero' ? t('Use this photo anyway (marked unchecked)') : t('Use this photo and type the litres by hand')}
        </button>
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

      {/* The three photos: tap one to take (or retake) it */}
      <div className="grid grid-cols-3 gap-2">
        {SLOTS.map((s, i) => (
          <button
            key={s}
            type="button"
            onClick={() => setActive(s)}
            aria-pressed={active === s}
            className={`relative h-24 overflow-hidden rounded-2xl border-2 text-sm font-semibold ${active === s ? 'border-brand' : 'border-slate-200'} ${shots[s] ? 'bg-slate-800' : 'bg-white text-slate-500'}`}
          >
            {shots[s] ? <img src={shots[s].url} alt="" className="h-full w-full object-cover" /> : <span className="text-2xl font-extrabold text-slate-300">{i + 1}</span>}
            <span className={`absolute inset-x-0 bottom-0 px-1 py-0.5 text-xs ${shots[s] ? 'bg-black/60 text-white' : 'text-slate-600'}`}>
              {shots[s] && !shots[s].unchecked ? '✓ ' : ''}
              {t(SHORT[s])}
            </span>
          </button>
        ))}
      </div>
      <p className="text-center text-xs text-slate-400">
        {t('Meter reader')} v{METER_READER_VERSION}
      </p>
    </div>
  )
}

/** An image element for a picked file (when createImageBitmap is not available). */
function fileImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = URL.createObjectURL(file)
  })
}

// ---- the record, after the three photos --------------------------------------

function Review({ company, user, shots, machines, machineId, setMachineId, litres, setLitres, overTank, message, busy, onRetake, onSubmit }) {
  const t = useT()
  const [now] = useState(() => new Date())
  const machine = machines.find((m) => m.id === machineId)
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
          {machines.map((m) => (
            <option key={m.id} value={m.id}>
              {vehicleLabel(m)}
              {m.machine_type ? ` · ${m.machine_type}` : ''}
            </option>
          ))}
        </select>
        {shots.qr?.unchecked && <p className="mt-2 text-sm font-medium text-amber-700">{t('QR was not read — choose the machine above.')}</p>}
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

      {message && <p className={`rounded-2xl p-3 text-center text-base font-bold ${message.tone === 'ok' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>{message.text}</p>}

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

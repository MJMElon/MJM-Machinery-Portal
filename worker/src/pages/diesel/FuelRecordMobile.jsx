import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
import { Spinner } from '../../components/ui.jsx'
import { IconCamera, IconCheck, IconClock } from '../../components/icons.jsx'
import { listFuelRecords, listTanks, listVehicles, tanksFor, openRecordPhoto, recordPhotos, removeRecordPhoto, saveFuelRecord, setFuelRecordLitres, signRecordPhotos, uploadRecordPhoto, vehicleLabel } from '../../lib/diesel.js'
import { METER_READER_VERSION, readMeterPhoto, warmMeterReader } from '../../lib/ocr.js'
import { machineStatus } from '../../lib/cmms.js'
import { inSystem, listLocations } from '../../lib/companies.js'
import { SITE_LOCATION_EVENT, SITE_LOCATION_KEY } from '../machinery/RepairMobile.jsx'
import { useAuth } from '../../auth/AuthContext.jsx'
import { day, num, sum, today } from '../../lib/format.js'
import { useT } from '../worker/prefs.jsx'
import { isNoSignal, queueFuel } from '../../lib/offline.js'

// Diesel Usage Record in Worker CMMS (/app/fuel), for site workers. The
// module opens straight on the camera. The recorder takes two photos in any
// order and the system works out which is which:
//   zero   a photo of the pump meter showing 0000
//   after  a photo of the pump meter with the litres
// Each is checked as it is taken (a meter that should be 0000 is 0000, the
// litres are readable). Then the record: location and machine (dropdowns; the
// machines listed are those of the location chosen, which is the worker's
// site shared with the other forms), litres (changeable), date, time and
// recorder (fixed), the two photos (tap one to take it again), and Submit.
// Entries land in Estate Fuel Record with the two photos attached.
// (Older records may carry a machine photo in qr_photo_path; new ones do not.)
const SLOTS = ['zero', 'after']
// What each photo is called on screen (zero = the meter at 0000, before filling).
const NEED = { zero: 'Before', after: 'After' }
const SHORT = NEED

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
  const [shots, setShots] = useState({}) // slot → { file, url, value?, unchecked? }
  const shotsRef = useRef({}) // the same, for callbacks of the live camera
  const [message, setMessage] = useState(null) // { tone: 'error' | 'ok', text }
  const [checking, setChecking] = useState(false)
  const [review, setReview] = useState(false)
  const [machineId, setMachineId] = useState('')
  const [litres, setLitres] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(null)
  const [locations, setLocations] = useState([])
  const [tanks, setTanks] = useState([]) // diesel tanks (CMMS 2 → Fuel Manage → System setting)
  const [tankId, setTankId] = useState('')
  // History is its own address (/app/fuel?view=history), so the History button in the page title bar opens it
  const [params] = useSearchParams()
  const history = params.get('view') === 'history'
  const setHistory = (on) => navigate(on ? '/app/fuel?view=history' : '/app/fuel')
  const [loc, setLoc] = useState(() => {
    try {
      return localStorage.getItem(SITE_LOCATION_KEY) || ''
    } catch {
      return ''
    }
  })

  const canAdd = access.can('fuel_record', 'add')

  const load = useCallback(async () => {
    try {
      const [m, r, l, tk] = await Promise.all([listVehicles(company.id), listFuelRecords(company.id).catch(() => []), listLocations(company.id).catch(() => []), listTanks(company.id)])
      setTanks(tk)
      setMachines(m)
      setRecords(r)
      setLocations(l)
      setLoc((v) => (v && !l.some((x) => x.id === v) ? '' : v))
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
  // (of this system's business: a nursery does not see Suai's)
  const usable = useMemo(() => machines.filter((m) => m.fuel_type !== 'none' && machineStatus(m) !== 'inactive' && inSystem(m)), [machines])
  const machineById = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines])
  // ...of the location chosen (all of them when no location is chosen)
  const here = useMemo(() => usable.filter((m) => !loc || m.location_id === loc), [usable, loc])

  // The location is the worker's site, shared with the other forms and the ☰ menu.
  useEffect(() => {
    const on = (e) => setLoc(e.detail || '')
    window.addEventListener(SITE_LOCATION_EVENT, on)
    return () => window.removeEventListener(SITE_LOCATION_EVENT, on)
  }, [])
  function pickLocation(v) {
    setLoc(v)
    try {
      localStorage.setItem(SITE_LOCATION_KEY, v)
    } catch {
      // private mode: just not remembered
    }
    window.dispatchEvent(new CustomEvent(SITE_LOCATION_EVENT, { detail: v }))
    // A machine of another location no longer fits
    if (v && machineId && machineById.get(machineId)?.location_id !== v) setMachineId('')
  }
  const mine = records.filter((r) => r.created_by === user?.id && r.record_date === today())

  // Keep the meter reader on this phone while there is a signal (it then works offline too).
  // Only while the camera is off (record sent, or History): loading it next to the live camera
  // is too much for some phones.
  useEffect(() => {
    if (saved || history) warmMeterReader()
  }, [saved, history])

  // ---- photos
  const firstMissing = (s) => SLOTS.find((k) => !s[k])
  function setShot(slot, shot) {
    const prev = shotsRef.current
    if (prev[slot]?.url) URL.revokeObjectURL(prev[slot].url)
    const next = { ...prev, [slot]: shot }
    shotsRef.current = next
    setShots(next)
    if (!firstMissing(next)) {
      // Both: the record, with what was read
      setLitres(next.after?.value != null ? String(next.after.value) : '')
      setReview(true)
    }
    if (navigator.vibrate) navigator.vibrate(80)
  }
  const fail = (text) => {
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
   * A meter photo: at 0000 → Before; with litres → After. Kept, or the reason
   * it is not.
   */
  async function takePhoto(file) {
    setMessage(null)
    setChecking(true)
    try {
      const have = shotsRef.current
      const meter = await readMeterPhoto(file, { allowZero: true })
      const value = meter.litres
      if (value == null) {
        fail(t('Could not read the meter — please take it again.'))
        return 'unread' // the camera offers Retake / Proceed to save
      }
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
    setShot(slot, { file, url: URL.createObjectURL(file), unchecked: true, value: null })
  }

  // ---- submit
  const machine = machineById.get(machineId)
  const overTank = machine?.tank_capacity_l && Number(litres) > Number(machine.tank_capacity_l)
  // The diesel tank: those of the machine's location (or of the location chosen). One: it is
  // taken; more: the worker chooses.
  const tankChoices = useMemo(() => tanksFor(tanks, machine?.location_id || loc), [tanks, machine?.location_id, loc])
  useEffect(() => {
    setTankId((v) => (tankChoices.some((x) => x.id === v) ? v : tankChoices.length === 1 ? tankChoices[0].id : ''))
  }, [tankChoices])
  async function submit() {
    if (!machineId) return setMessage({ tone: 'error', text: t('Choose the machine or vehicle.') })
    if (tankChoices.length > 0 && !tankId) return setMessage({ tone: 'error', text: t('Choose the diesel tank.') })
    if (!(Number(litres) > 0)) return setMessage({ tone: 'error', text: t('Enter the litres taken.') })
    setBusy(true)
    setMessage(null)
    // What the office should know: anything not checked by the camera, or changed by hand.
    const notes = []
    if (shots.zero?.unchecked) notes.push('Meter 0000 not checked')
    if (shots.after?.unchecked) notes.push('Litres typed by hand')
    else if (shots.after?.value != null && Number(litres) !== Number(shots.after.value)) notes.push(`Litres changed by hand (meter read ${shots.after.value})`)
    const record = {
      record_date: today(),
      machine_id: machineId,
      litres: Number(litres),
      issued_by: user.fullName || user.email || null,
      qr_photo_path: null, // no machine photo: the machine is chosen from the list
      remark: notes.length ? notes.join(' · ') : null,
      // only once tanks are set up (before the migration the column is not there)
      ...(tanks.length ? { tank_id: tankId || null } : {})
    }
    const done = { machine: vehicleLabel(machine), litres: Number(litres), date: today() }
    // No signal: keep it on this phone (photos too); it is sent by itself when the signal is back
    const keep = async (uploaded) => {
      const files = {}
      for (const slot of SLOTS) if (shots[slot] && !uploaded['photo:' + slot]) files[slot] = shots[slot].file
      await queueFuel(`${num(done.litres, 2)} L · ${done.machine}`, { companyId: company.id, userId: user.id, record }, files, uploaded)
      setSaved({ ...done, queued: true })
      restart()
    }
    const paths = {}
    try {
      if (navigator.onLine === false) return await keep({})
      for (const slot of SLOTS) if (shots[slot]) paths[slot] = await uploadRecordPhoto(company.id, user.id, shots[slot].file)
      await saveFuelRecord(company.id, { ...record, photo_path: paths.after || null, zero_photo_path: paths.zero || null })
      setSaved(done)
      restart()
      load()
    } catch (e) {
      if (await isNoSignal(e)) {
        try {
          return await keep(Object.fromEntries(Object.entries(paths).map(([slot, path]) => ['photo:' + slot, path])))
        } catch {
          /* could not keep it on the phone: show the error below */
        }
      }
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
    setReview(false)
    setMachineId('')
    setTankId('')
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
        <p className="mt-1 text-sm">{t('You cannot add fuel records for {company}. Ask your admin.', { company: company.name })}</p>
      </div>
    )

  if (history)
    return (
      <History
        records={records}
        machineById={machineById}
        tankName={new Map(tanks.map((x) => [x.id, x.name]))}
        loc={loc}
        locations={locations}
        onRefresh={load}
        mayEdit={(r) => access.can('fuel_record', 'edit') || (!!user?.id && r.created_by === user.id && canAdd)}
        onEdited={(id, litres) => setRecords((list) => list.map((r) => (r.id === id ? { ...r, litres } : r)))}
      />
    )

  if (saved)
    return (
      <div className="mx-auto max-w-md space-y-5 text-center">
        <div className={`rounded-3xl p-8 ${saved.queued ? 'bg-amber-50' : 'bg-green-50'}`}>
          <span className={`mx-auto flex h-20 w-20 items-center justify-center rounded-full text-white ${saved.queued ? 'bg-amber-500' : 'bg-green-600'}`}>
            <IconCheck width={44} height={44} />
          </span>
          <p className={`mt-4 text-2xl font-bold ${saved.queued ? 'text-amber-900' : 'text-green-900'}`}>{saved.queued ? t('Saved on this phone') : t('Sent')}</p>
          <p className={`mt-1 text-lg ${saved.queued ? 'text-amber-900' : 'text-green-900'}`}>
            {num(saved.litres, 2)} L · {saved.machine}
          </p>
          <p className={`text-sm ${saved.queued ? 'text-amber-800' : 'text-green-800'}`}>{day(saved.date)}</p>
          {saved.queued && <p className="mt-2 text-sm text-amber-800">{t('No signal. It is sent by itself when the signal is back — keep the app installed.')}</p>}
        </div>
        <button onClick={() => setSaved(null)} className="h-16 w-full rounded-2xl bg-brand text-xl font-bold text-white active:bg-brand-dark">
          {t('Add another')}
        </button>
        <button onClick={() => navigate('/app')} className="h-14 w-full rounded-2xl border border-slate-300 bg-white text-lg font-semibold text-slate-700">
          {t('Back to Worker CMMS')}
        </button>
        <button onClick={() => { setSaved(null); setHistory(true) }} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white text-lg font-semibold text-slate-700">
          <IconClock width={22} height={22} />
          {t('History')}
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
        machines={here}
        locations={locations}
        loc={loc}
        pickLocation={pickLocation}
        machineId={machineId}
        setMachineId={setMachineId}
        litres={litres}
        setLitres={setLitres}
        overTank={overTank ? machine.tank_capacity_l : null}
        tankChoices={tankChoices}
        tankId={tankId}
        setTankId={setTankId}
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
    <>
      <Camera
        shots={shots}
        onDrop={dropShot}
        message={message}
        checking={checking}
        onPhoto={takePhoto}
        onKeepUnchecked={keepUnchecked}
        onCancel={() => (Object.keys(shots).length ? restart() : navigate('/app'))}
      />
      {/* More than one tank at the worker's location: which one, before the meter photos */}
      {tankChoices.length > 1 && !tankId && (
        <TankPicker place={locations.find((l) => l.id === (machine?.location_id || loc))?.name} tanks={tankChoices} onPick={setTankId} onBack={() => navigate('/app')} />
      )}
    </>
  )
}

// The tank pop-up over the camera: one big button per tank.
function TankPicker({ place, tanks, onPick, onBack }) {
  const t = useT()
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label={t('Which diesel tank?')}>
      <div className="w-full max-w-md space-y-3 rounded-3xl bg-white p-5 shadow-xl">
        <div>
          <p className="text-2xl font-extrabold text-slate-900">{t('Which diesel tank?')}</p>
          <p className="mt-1 text-base text-slate-600">{place ? t('{place} has more than one tank. Choose the one you are taking diesel from.', { place }) : t('Choose the tank you are taking diesel from.')}</p>
        </div>
        <div className="space-y-2">
          {tanks.map((x) => (
            <button key={x.id} type="button" onClick={() => onPick(x.id)} className="flex h-16 w-full items-center justify-center rounded-2xl bg-brand px-4 text-xl font-bold text-white active:bg-brand-dark">
              {x.name}
            </button>
          ))}
        </div>
        <button type="button" onClick={onBack} className="h-12 w-full rounded-2xl border border-slate-300 bg-white text-base font-semibold text-slate-700">
          {t('Back')}
        </button>
      </div>
    </div>
  )
}

// ---- camera -----------------------------------------------------------------

function Camera({ shots, onDrop, message, checking, onPhoto, onKeepUnchecked, onCancel }) {
  const t = useT()
  const video = useRef(null)
  const fileInput = useRef(null)
  const [live, setLive] = useState(null) // null = starting, true = live camera, false = no camera (photo picker instead)
  const [unread, setUnread] = useState(null) // a photo whose meter could not be read: Retake or Proceed to save
  const [pickSlot, setPickSlot] = useState(false) // Proceed to save: Before or After?

  // Start the back camera; without it (no permission, old phone) the phone's own camera app is used.
  useEffect(() => {
    let stream = null
    let stopped = false
    async function start() {
      try {
        // No answer from the phone in 8 s (no permission asked, a blocked camera): the phone's camera app instead
        stream = await Promise.race([
          navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
            audio: false
          }),
          new Promise((_, no) => setTimeout(() => no(new Error('camera timeout')), 8000))
        ])
        if (stopped) return stream.getTracks().forEach((tr) => tr.stop())
        video.current.srcObject = stream
        await video.current.play().catch(() => {})
        // The camera must show a picture within 5 s; a black / frozen camera → the phone's camera app
        const t0 = Date.now()
        while (!stopped && !(video.current?.videoWidth > 0) && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 200))
        if (stopped) return
        if (!(video.current?.videoWidth > 0)) throw new Error('no picture')
        setLive(true)
      } catch (e) {
        console.warn('[camera] live camera not used:', e?.message || e)
        stream?.getTracks().forEach((tr) => tr.stop())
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
    check(file)
  }
  async function picked(file) {
    if (!file) return
    check(file)
  }
  async function check(file) {
    setUnread(null)
    setPickSlot(false)
    if ((await onPhoto(file)) === 'unread') setUnread(file)
  }
  function retake() {
    setUnread(null)
    setPickSlot(false)
    if (!live) fileInput.current?.click()
  }
  function keepAs(slot) {
    const file = unread
    setUnread(null)
    setPickSlot(false)
    onKeepUnchecked(slot, file)
  }

  const missing = SLOTS.filter((s) => !shots[s])
  // Meter not read: only Retake / Proceed to save (then Sebelum / Selepas) and Cancel are shown
  const choosing = Boolean(unread) && !checking && missing.length > 0
  return (
    <div className="mx-auto max-w-md space-y-3">
      {/* The camera as it is: nothing to line up with. Kept short so the take-photo button fits on the screen
          (the photo itself is the full camera picture). */}
      <div className="relative overflow-hidden rounded-2xl bg-black">
        <video ref={video} playsInline muted autoPlay className={`block h-[45vh] max-h-[26rem] w-full object-cover ${live === false ? 'hidden' : ''}`} />
        {live === null && (
          <div className="absolute inset-0 flex items-center justify-center bg-black text-white">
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

      {/* The meter could not be read: take it again, or keep this photo as Before or After (marked unchecked) */}
      {choosing && (
        <div className="space-y-3 rounded-2xl border-2 border-dashed border-amber-400 bg-amber-50 p-3">
          {!pickSlot ? (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={retake} className="h-12 rounded-xl bg-white text-base font-bold text-slate-800 ring-1 ring-slate-300">
                {t('Retake')}
              </button>
              <button type="button" onClick={() => setPickSlot(true)} className="h-12 rounded-xl bg-amber-500 text-base font-bold text-white">
                {t('Proceed to save')}
              </button>
            </div>
          ) : (
            <>
              <p className="text-sm font-semibold text-amber-900">{t('Save this photo as:')}</p>
              <div className="grid grid-cols-2 gap-2">
                {missing.map((s) => (
                  <button key={s} type="button" onClick={() => keepAs(s)} className="h-12 rounded-xl bg-white text-base font-bold text-amber-900 ring-1 ring-amber-300">
                    {t(NEED[s])}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {choosing ? (
        <button type="button" onClick={onCancel} className="h-12 w-full rounded-2xl border border-slate-300 bg-white text-base font-semibold text-slate-700">
          {t('Cancel')}
        </button>
      ) : (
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
      )}

      {/* The live camera not working on this phone: its own camera app (as in Stock) */}
      {!choosing && live && (
        <button type="button" onClick={() => fileInput.current?.click()} disabled={checking} className="mx-auto block text-sm font-semibold text-brand underline">
          {t('Use the phone camera')}
        </button>
      )}

      {/* The two photos, ticked as they are taken (any order); tap one to take it again */}
      {!choosing && (
      <div className="grid grid-cols-2 gap-2">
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
      )}
      {!choosing && Object.keys(shots).length > 0 && <p className="text-center text-xs text-slate-500">{t('Tap a photo to take it again.')}</p>}
      <p className="text-center text-xs text-slate-400">
        {t('Meter reader')} v{METER_READER_VERSION}
      </p>
    </div>
  )
}

// ---- the record, after the two photos --------------------------------------

function Review({ company, user, shots, machines, locations, loc, pickLocation, machineId, setMachineId, litres, setLitres, overTank, tankChoices, tankId, setTankId, message, busy, onRetake, onSubmit }) {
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
        {locations.length > 0 && (
          <select
            value={loc}
            onChange={(e) => pickLocation(e.target.value)}
            className="mt-3 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900"
            aria-label={t('Location')}
          >
            <option value="">{t('All locations')}</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        )}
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
            </option>
          ))}
        </select>
        {machines.length === 0 && <p className="mt-2 text-sm text-slate-500">{t('No machine in this location.')}</p>}
      </div>

      {/* Which tank the diesel came out of: shown when the location has one, chosen from a dropdown when it has more */}
      {tankChoices.length > 0 && (
        <div className={field}>
          <p className="text-sm font-semibold text-slate-500">{t('Diesel tank')}</p>
          {tankChoices.length === 1 ? (
            <p className="mt-1 text-xl font-bold text-slate-900">{tankChoices[0].name}</p>
          ) : (
            <select
              value={tankId}
              onChange={(e) => setTankId(e.target.value)}
              className={`mt-2 h-12 w-full rounded-xl border bg-white px-3 text-base text-slate-900 ${tankId ? 'border-slate-300' : 'border-amber-400'}`}
              aria-label={t('Diesel tank')}
            >
              <option value="">{t('Choose the diesel tank…')}</option>
              {tankChoices.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          )}
          {tankChoices.length > 1 && !tankId && <p className="mt-2 text-sm font-medium text-amber-700">{t('Choose the tank the diesel came out of.')}</p>}
        </div>
      )}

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
        <div className="grid grid-cols-2 gap-2">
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

// ---- history: the records sent, newest first -----------------------------

const PAGE = 40
const monthName = (ym) => new Date(ym + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })

// Every record of the company (of the machines at the location chosen), with
// filters for the month and the machine. Grouped by day with the day's
// litres; tap a record for its two photos.
function History({ records, machineById, tankName, loc, locations, onRefresh, mayEdit, onEdited }) {
  const t = useT()
  const [month, setMonth] = useState('') // 'YYYY-MM' or '' for every month
  const [machineId, setMachineId] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [open, setOpen] = useState(null) // id of the record opened
  const [refreshing, setRefreshing] = useState(false)
  const place = locations.find((l) => l.id === loc)

  // Records of the location chosen
  const here = useMemo(
    () =>
      records
        .filter((r) => (!loc || machineById.get(r.machine_id)?.location_id === loc) && inSystem(machineById.get(r.machine_id)))
        .sort((a, b) => String(b.record_date).localeCompare(String(a.record_date)) || String(b.created_at || '').localeCompare(String(a.created_at || ''))),
    [records, loc, machineById]
  )
  // What the filters offer: the months and machines that have records
  const months = useMemo(() => [...new Set(here.map((r) => String(r.record_date).slice(0, 7)))].sort().reverse(), [here])
  const machineList = useMemo(
    () =>
      [...new Set(here.map((r) => r.machine_id))]
        .map((id) => ({ id, label: vehicleLabel(machineById.get(id)) }))
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    [here, machineById]
  )
  const list = useMemo(
    () => here.filter((r) => (!month || String(r.record_date).startsWith(month)) && (!machineId || r.machine_id === machineId)),
    [here, month, machineId]
  )
  const days = useMemo(() => {
    const out = []
    for (const r of list.slice(0, shown)) {
      const last = out[out.length - 1]
      if (last && last.date === r.record_date) last.rows.push(r)
      else out.push({ date: r.record_date, rows: [r] })
    }
    // A day's total counts every record of that day, not only those shown.
    for (const d of out) d.total = sum(list.filter((r) => r.record_date === d.date), 'litres')
    return out
  }, [list, shown])

  async function refresh() {
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }
  const pick = (set) => (e) => {
    set(e.target.value)
    setShown(PAGE)
    setOpen(null)
  }
  const select = 'h-12 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-900'

  return (
    <div className="mx-auto max-w-md space-y-3 pb-10">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-base font-semibold text-slate-600">{place ? place.name : t('All locations')}</p>
        <button type="button" onClick={refresh} disabled={refreshing} className="h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50">
          {refreshing ? <Spinner className="h-5 w-5" /> : t('Refresh')}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <select value={month} onChange={pick(setMonth)} className={select} aria-label={t('Month')}>
          <option value="">{t('All months')}</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthName(m)}
            </option>
          ))}
        </select>
        <select value={machineId} onChange={pick(setMachineId)} className={select} aria-label={t('Machine or vehicle')}>
          <option value="">{t('All machines')}</option>
          {machineList.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>

      <p className="text-sm text-slate-500">
        {list.length === 1 ? t('1 record') : t('{n} records', { n: list.length })} · {num(sum(list, 'litres'), 2)} L
      </p>

      {list.length === 0 && <p className="rounded-2xl bg-white p-6 text-center text-base text-slate-500 ring-1 ring-slate-200">{t('No records yet.')}</p>}

      {days.map((d) => (
        <div key={d.date} className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
          <div className="flex items-center justify-between bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-600">
            <span>{day(d.date)}</span>
            <span className="tabular-nums">{num(d.total, 2)} L</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {d.rows.map((r) => (
              <HistoryRow key={r.id} r={r} machine={machineById.get(r.machine_id)} tank={tankName.get(r.tank_id)} open={open === r.id} onToggle={() => setOpen(open === r.id ? null : r.id)} canEdit={mayEdit(r)} onEdited={onEdited} />
            ))}
          </ul>
        </div>
      ))}

      {list.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + PAGE)} className="h-12 w-full rounded-2xl border border-slate-300 bg-white text-base font-semibold text-slate-700">
          {t('Show more')}
        </button>
      )}
    </div>
  )
}

function HistoryRow({ r, machine, tank, open, onToggle, canEdit, onEdited }) {
  const t = useT()
  const [editing, setEditing] = useState(false) // the litres being typed, while editing
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const [editErr, setEditErr] = useState('')
  function startEdit() {
    setValue(String(r.litres ?? ''))
    setEditErr('')
    setEditing(true)
  }
  async function saveEdit() {
    if (!(Number(value) > 0)) return setEditErr(t('Enter the litres taken.'))
    setSaving(true)
    setEditErr('')
    try {
      const saved = await setFuelRecordLitres(r.id, value)
      onEdited(r.id, saved)
      setEditing(false)
    } catch (e) {
      setEditErr(e.message || t('Could not save.'))
    } finally {
      setSaving(false)
    }
  }
  const [urls, setUrls] = useState(null) // path → link, once opened
  const [err, setErr] = useState('')
  const photos = recordPhotos(r)
  const time = r.created_at ? new Date(r.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''

  useEffect(() => {
    if (!open || urls || !photos.length) return
    let active = true
    signRecordPhotos(photos.map((p) => p.path))
      .then((m) => active && setUrls(m))
      .catch((e) => active && setErr(e.message || t('Could not open the photos.')))
    return () => {
      active = false
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <li>
      <div className="flex items-center">
      <button type="button" onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-2 text-left active:bg-slate-50">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold text-slate-900">{vehicleLabel(machine)}</span>
          <span className="block truncate text-sm text-slate-500">
            {time}
            {r.issued_by ? ` · ${r.issued_by}` : ''}
            {tank ? ` · ${tank}` : ''}
          </span>
        </span>
        <span className="shrink-0 text-lg font-bold tabular-nums text-slate-900">{num(r.litres, 2)} L</span>
      </button>
      {canEdit && !editing && (
        <button type="button" onClick={startEdit} className="mr-3 h-9 shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 active:bg-slate-50">
          {t('Edit')}
        </button>
      )}
      </div>
      {editing && (
        <div className="space-y-2 px-4 pb-3">
          <div className="flex items-center gap-2">
            <label className="text-sm font-semibold text-slate-600" htmlFor={'lt-' + r.id}>{t('Litres')}</label>
            <input
              id={'lt-' + r.id}
              type="number"
              inputMode="decimal"
              step="0.001"
              min="0"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              autoFocus
              className="h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-lg font-semibold tabular-nums text-slate-900"
            />
            <span className="text-base font-semibold text-slate-600">L</span>
          </div>
          {editErr && <p className="text-sm text-red-700">{editErr}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => setEditing(false)} disabled={saving} className="h-11 flex-1 rounded-xl border border-slate-300 bg-white text-base font-semibold text-slate-700 disabled:opacity-50">
              {t('Cancel')}
            </button>
            <button type="button" onClick={saveEdit} disabled={saving} className="h-11 flex-1 rounded-xl bg-brand text-base font-semibold text-white active:bg-brand-dark disabled:opacity-50">
              {saving ? t('Saving…') : t('Save')}
            </button>
          </div>
        </div>
      )}
      {open && (
        <div className="px-4 pb-3">
          {photos.length === 0 && <p className="text-sm text-slate-500">{t('No photo')}</p>}
          {err && <p className="text-sm text-red-700">{err}</p>}
          {photos.length > 0 && (
            <div className="grid grid-cols-2 gap-2">
              {photos.map((p) => (
                <button key={p.path} type="button" onClick={() => openRecordPhoto(p.path).catch(() => {})} className="relative h-28 overflow-hidden rounded-xl bg-slate-800">
                  {urls?.[p.path] ? <img src={urls[p.path]} alt="" className="h-full w-full object-cover" /> : !err && !urls && <Spinner className="absolute inset-0 m-auto h-6 w-6 text-white" />}
                  <span className="absolute inset-x-0 bottom-0 bg-black/60 px-1 py-0.5 text-xs text-white">{t(p.label)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </li>
  )
}

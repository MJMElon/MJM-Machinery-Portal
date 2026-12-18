// Machinery forms saved with no signal: kept on this phone and sent by themselves later
// (see outbox.ts).
import { noSignal, onJob, queueJob, startOutbox } from './outbox.ts'
import { SUPABASE_URL } from './supabase.js'
import { saveFuelRecord, uploadRecordPhoto } from './diesel.js'
import { submitCase, uploadCaseFile } from './cmms.js'

export const APP = 'machinery'
export { useOutbox, removeJob, sendWaiting } from './outbox.ts'

/** Was this failure the signal? (the phone is offline, or the server cannot be reached) */
export const isNoSignal = (e) => noSignal(e, SUPABASE_URL)

// Diesel Usage Record: payload { companyId, userId, record }, files { zero?, after? }
onJob(APP, 'fuel', async (job, step) => {
  const { companyId, userId, record } = job.payload
  const paths = {}
  for (const slot of ['zero', 'after']) {
    if (job.files[slot]) paths[slot] = await step('photo:' + slot, () => uploadRecordPhoto(companyId, userId, job.files[slot]))
    else if (job.done['photo:' + slot]) paths[slot] = job.done['photo:' + slot]
  }
  await saveFuelRecord(companyId, { ...record, photo_path: paths.after || null, zero_photo_path: paths.zero || null })
})

// Service / repair case: payload { companyId, userId, type, data, kinds: [kind per file] }, files { f0, f1, … }
onJob(APP, 'case', async (job, step) => {
  const { companyId, userId, type, data, kinds = [] } = job.payload
  const attachments = []
  for (let i = 0; i < kinds.length; i++) {
    const key = 'file:' + i
    const path = job.files['f' + i] ? await step(key, () => uploadCaseFile(companyId, userId, job.files['f' + i])) : job.done[key]
    if (path) attachments.push({ path, kind: kinds[i] })
  }
  await step('case', () => submitCase(companyId, type, { ...data, attachments }))
})

/** Keep a fuel record to send later. done: photos already uploaded ({ 'photo:after': path }). */
export const queueFuel = (label, payload, files, done) => queueJob(APP, 'fuel', label, payload, files, done)
export const queueCase = (label, payload, files, done) => queueJob(APP, 'case', label, payload, files, done)

let started = false
export function startMachineryOutbox() {
  if (started) return
  started = true
  startOutbox(APP, SUPABASE_URL)
}

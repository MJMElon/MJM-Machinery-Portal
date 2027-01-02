import { PIECE_RATE_UNITS_DEFAULT } from '../../machtrek/db/models.js'
import { supabase, ADMIN_TABLE } from './supabase.js'
import { usePerms } from './perms.js'

// CMMS 2 lists (machinery profile, suppliers) and user access.

const MACHINES = 'machinery_machines'
const SUPPLIERS = 'machinery_suppliers'
const MEMBERS = 'machinery_cmms_members'

export const PERMISSIONS = [
  { key: 'can_solve', label: 'Solve', hint: 'Mark cases solved / reopen' },
  { key: 'can_edit', label: 'Edit', hint: 'Edit machine, problem, supplier, sent-out date' },
  { key: 'can_delete', label: 'Delete', hint: 'Delete cases' },
  { key: 'can_manage', label: 'Manage lists', hint: 'Machinery profile and supplier list' }
]

// ---- machinery profile -------------------------------------------------------

export async function listMachines(companyId) {
  const { data, error } = await supabase.from(MACHINES).select('*').eq('company_id', companyId).order('name')
  if (error) throw friendly(error)
  return data || []
}
export async function getMachine(id) {
  const { data, error } = await supabase.from(MACHINES).select('*').eq('id', id).maybeSingle()
  if (error) throw friendly(error)
  return data
}
/** Saves and returns the row's id (new rows get one). */
export async function saveMachine(companyId, { id, ...fields }) {
  const q = id
    ? supabase.from(MACHINES).update(fields).eq('id', id).select('id').single()
    : supabase.from(MACHINES).insert({ company_id: companyId, ...fields }).select('id').single()
  const { data, error } = await q
  if (error) throw friendly(error)
  return data?.id || id
}

/** Running number of a machine within its company: M0001, M0002, … (given on save, never editable). */
export const machineNo = (m) => (m?.machine_no != null ? 'M' + String(m.machine_no).padStart(4, '0') : '—')

export const MACHINE_STATUS = {
  active: { label: 'Active', color: 'green' },
  inactive: { label: 'Inactive', color: 'slate' },
  insurance_only: { label: 'Insurance only', color: 'amber' }
}
/** Status of a machine row (older rows only carry is_active). */
export const machineStatus = (m) => m?.status || (m?.is_active === false ? 'inactive' : 'active')

export const MACHINE_TYPES = ['Light vehicle', 'Pickup', 'Lorry', 'Van', 'Bus', 'Excavator', 'Bulldozer', 'Wheel loader', 'Backhoe', 'Tractor', 'Forklift', 'Crane', 'Generator', 'Compressor', 'Other']
export const SERVICE_UNITS = [
  ['Liter/Km', 'Liter / Km'],
  ['Liter/Hour', 'Liter / Hour']
]

// ---- machine files (photos, reg card, director's resolution) ----------------
const MACHINE_BUCKET = 'machinery_machine_files'
export const isPdf = (path) => /\.pdf$/i.test(path || '')

async function shrinkImage(file, max = 1600) {
  if (!file.type.startsWith('image/')) return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85))
    return blob ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file
  } catch {
    return file
  }
}

/** Uploads a photo / PDF for a machine of the company; returns the storage path. */
export async function uploadMachineFile(companyId, file, { image = false } = {}) {
  if (image && !file.type.startsWith('image/')) throw new Error('Please choose a photo (JPG or PNG).')
  if (!file.type.startsWith('image/') && file.type !== 'application/pdf') throw new Error('Please choose a photo or a PDF.')
  const upload = await shrinkImage(file)
  if (upload.size > 10 * 1024 * 1024) throw new Error('The file is too big (max 10 MB).')
  const ext = upload.type === 'application/pdf' ? 'pdf' : upload.type === 'image/png' ? 'png' : upload.type === 'image/webp' ? 'webp' : 'jpg'
  const path = `${companyId}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from(MACHINE_BUCKET).upload(path, upload, { contentType: upload.type })
  if (error) throw new Error(error.message?.includes('row-level security') ? 'You may not upload files for this company.' : 'Could not upload the file. Please try again.')
  return path
}
export async function machineFileUrl(path, seconds = 600) {
  if (!path) return null
  const { data, error } = await supabase.storage.from(MACHINE_BUCKET).createSignedUrl(path, seconds)
  if (error || !data) return null
  return data.signedUrl
}
export async function openMachineFile(path) {
  const url = await machineFileUrl(path, 60)
  if (!url) throw new Error('Could not open the file.')
  window.open(url, '_blank', 'noopener')
}
export function removeMachineFile(path) {
  if (path) supabase.storage.from(MACHINE_BUCKET).remove([path]).catch(() => {})
}

/** Expiry state of a dated cover (insurance, road tax, Puspakom): 'expired' | 'soon' | 'ok' | null. */
export function coverState(to, soonDays = 30) {
  if (!to) return null
  const d = Math.round((new Date(to) - new Date(new Date().toDateString())) / 86400000)
  return d < 0 ? 'expired' : d <= soonDays ? 'soon' : 'ok'
}
export async function deleteMachine(id) {
  try {
    await remove(MACHINES, id)
  } catch (e) {
    if (e?.code === '23503') throw new Error('This machine / vehicle has diesel claims or card records, so it cannot be deleted. Set it to Inactive instead.')
    throw e
  }
}

// ---- suppliers / workshops ---------------------------------------------------

// One list for every company with CMMS 2 (migration 20270307120000_shared_suppliers.sql);
// company_id on a row is only the company it was added from.
export async function listSuppliers() {
  const { data, error } = await supabase.from(SUPPLIERS).select('*').order('name')
  if (error) throw friendly(error)
  return data || []
}
export const saveSupplier = (companyId, s) => save(SUPPLIERS, companyId, s)
/** The supplier services this machine: ticked for it, or its type (and brand, when brands are ticked) is in the supplier's service list. */
export function supplierHandles(s, machine) {
  if (!s || !machine) return false
  if ((s.machine_ids || []).includes(machine.id)) return true
  const has = (list, v) => Boolean(v) && (list || []).some((x) => String(x).trim().toLowerCase() === String(v).trim().toLowerCase())
  return has(s.machine_types, machine.machine_type) && (!(s.brands || []).length || has(s.brands, machine.brand))
}
export const deleteSupplier = (id) => remove(SUPPLIERS, id)

/** Fill in a workshop's email or phone (from the Send out card); returns the saved row. */
export async function setSupplierContact(id, patch) {
  const { data, error } = await supabase.from(SUPPLIERS).update(patch).eq('id', id).select('*')
  if (error) throw friendly(error)
  if (!data?.length) throw new Error('You have no access to change the supplier list.')
  return data[0]
}

async function save(table, companyId, { id, ...fields }) {
  const q = id
    ? supabase.from(table).update(fields).eq('id', id)
    : supabase.from(table).insert({ company_id: companyId, ...fields })
  const { error } = await q
  if (error) throw friendly(error)
}

async function remove(table, id) {
  const { error } = await supabase.from(table).delete().eq('id', id)
  if (error) throw friendly(error)
}

// ---- cases (all changes go through access-checked RPCs) ----------------------

/** Tells the open pages (the Machine Repair Monitor) that a case changed, so they read it again. */
export const CASES_CHANGED = 'cmms:cases-changed'
const casesChanged = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(CASES_CHANGED))
export async function updateCaseDetails(...args) {
  const r = await updateCaseDetails_(...args)
  casesChanged()
  return r
}
async function updateCaseDetails_(id, { machine_id, machine_name, problem, supplier_id, sent_at }) {
  const { error } = await supabase.rpc('machinery_update_case', {
    p_id: id,
    p_machine_id: machine_id || null,
    p_machine_name: machine_name || null,
    p_problem: problem || null,
    p_supplier_id: supplier_id || null,
    p_sent_at: sent_at || null
  })
  if (error) throw friendly(error)
}

const ASSIGN_SQL = 'Run supabase/migrations/20270302120000_case_assign_and_send.sql in the Supabase SQL Editor first.'

/** Choose (or change) the workshop of a pending case. */
export async function assignCase(...args) {
  const r = await assignCase_(...args)
  casesChanged()
  return r
}
async function assignCase_(id, supplierId) {
  const { error } = await supabase.rpc('machinery_assign_case', { p_id: id, p_supplier: supplierId })
  if (error) throw ['PGRST202', '42883'].includes(error.code) ? new Error(ASSIGN_SQL) : friendly(error)
}

/** The user sent the job from their own WhatsApp / e-mail. via: 'whatsapp' | 'email' */
export async function markCaseSent(...args) {
  const r = await markCaseSent_(...args)
  casesChanged()
  return r
}
async function markCaseSent_(id, via, message) {
  const { error } = await supabase.rpc('machinery_mark_case_sent', { p_id: id, p_via: via, p_body: message })
  if (error) throw ['PGRST202', '42883'].includes(error.code) ? new Error(ASSIGN_SQL) : friendly(error)
}

export async function deleteCase(...args) {
  const r = await deleteCase_(...args)
  casesChanged()
  return r
}
async function deleteCase_(id) {
  const { error } = await supabase.rpc('machinery_delete_case', { p_id: id })
  if (error) throw friendly(error)
}

// ---- cases from the mobile app; office approval and cost --------------------------
const CASE_FILES = 'machinery_case_files'
const REPAIR_SQL = 'Database not up to date. Run the SQL migration …repair_maintenance.sql in Supabase.'

/** A worker's request from the mobile app. type: repair_request | repair_done | service_request. Returns the new case. */
export async function submitCase(companyId, type, data) {
  const { data: row, error } = await supabase.rpc('machinery_submit_case', { p_company: companyId, p_type: type, p_data: data })
  if (error) throw ['PGRST202', '42883', '42703'].includes(error.code) ? new Error(REPAIR_SQL) : friendly(error)
  return row
}

/** Office approves a service request. */
export async function approveCase(id) {
  const { error } = await supabase.rpc('machinery_approve_case', { p_id: id })
  if (error) throw ['PGRST202', '42883'].includes(error.code) ? new Error(REPAIR_SQL) : friendly(error)
}

/** Cost of a case (RM, may be empty), also once it is solved. */
export async function setCaseCost(id, cost) {
  const { error } = await supabase.rpc('machinery_set_case_cost', { p_id: id, p_cost: cost ?? null })
  if (error) throw ['PGRST202', '42883'].includes(error.code) ? new Error(ROUND2_SQL) : friendly(error)
}

/** The office marks a case urgent or not. */
export async function setCaseUrgent(...args) {
  const r = await setCaseUrgent_(...args)
  casesChanged()
  return r
}
async function setCaseUrgent_(id, urgent) {
  const { error } = await supabase.rpc('machinery_set_case_urgent', { p_id: id, p_urgent: urgent })
  if (error) throw ['PGRST202', '42883'].includes(error.code) ? new Error(ROUND2_SQL) : friendly(error)
}

const TAG_SQL = 'Run supabase/migrations/20270305120000_case_tag_and_stopped.sql in the Supabase SQL Editor first.'
/** A case's tag: 'service' | 'minor' | 'major' | null. */
export const WORK_TAGS = { service: 'Service', minor: 'Minor', major: 'Major' }
export async function setCaseTag(...args) {
  const r = await setCaseTag_(...args)
  casesChanged()
  return r
}
async function setCaseTag_(id, tag) {
  const { error } = await supabase.rpc('machinery_set_case_tag', { p_id: id, p_tag: tag || null })
  if (error) throw ['PGRST202', '42883'].includes(error.code) ? new Error(TAG_SQL) : friendly(error)
}
/** Machine stopped? Yes / No. */
export async function setCaseStopped(...args) {
  const r = await setCaseStopped_(...args)
  casesChanged()
  return r
}
async function setCaseStopped_(id, stopped) {
  const { error } = await supabase.rpc('machinery_set_case_stopped', { p_id: id, p_stopped: Boolean(stopped) })
  if (error) throw ['PGRST202', '42883'].includes(error.code) ? new Error(TAG_SQL) : friendly(error)
}

/** An update from HQ that the worker sees on their request (Worker CMMS). */
export async function addCaseUpdate(...args) {
  const r = await addCaseUpdate_(...args)
  casesChanged()
  return r
}
async function addCaseUpdate_(caseId, body) {
  const { error } = await supabase.rpc('machinery_add_case_update', { p_case: caseId, p_body: body })
  if (error) throw ['PGRST202', '42883'].includes(error.code) ? new Error(ROUND2_SQL) : friendly(error)
}
const ROUND2_SQL = 'Run supabase/migrations/20270206120000_work_manage_round2.sql in the Supabase SQL Editor first.'

/** Solve a case with its cost (RM, may be empty) and an optional remark. */
export async function solveCase(...args) {
  const r = await solveCase_(...args)
  casesChanged()
  return r
}
async function solveCase_(id, cost, remark) {
  const { error } = await supabase.rpc('machinery_solve_case', { p_id: id, p_cost: cost ?? null, p_remark: remark || null })
  if (error) throw ['PGRST202', '42883'].includes(error.code) ? new Error(REPAIR_SQL) : friendly(error)
}

/** Photo (shrunk to 1600 px) or video (as it is, max 50 MB) for a case; returns the storage path. */
export async function uploadCaseFile(companyId, userId, file) {
  const video = file.type.startsWith('video/')
  if (!video && !file.type.startsWith('image/')) throw new Error('Please choose a photo or a video.')
  const upload = video ? file : await shrinkImage(file)
  if (upload.size > 50 * 1024 * 1024) throw new Error('The file is too big (max 50 MB). Take a shorter video.')
  const ext = video
    ? (file.name.match(/\.(mp4|mov|webm|3gp)$/i)?.[1] || 'mp4').toLowerCase()
    : upload.type === 'image/png' ? 'png' : upload.type === 'image/webp' ? 'webp' : 'jpg'
  const path = `${companyId}/${userId}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from(CASE_FILES).upload(path, upload, { contentType: upload.type || (video ? 'video/mp4' : 'image/jpeg') })
  if (error) throw new Error(/mime|type/i.test(error.message || '') ? 'This kind of file cannot be sent. Use a photo or an MP4 video.' : 'Could not upload the file. Please try again.')
  return path
}
export function removeCaseFile(path) {
  if (path) supabase.storage.from(CASE_FILES).remove([path]).catch(() => {})
}
/** Map of path → short-lived link for a case's app attachments. */
export async function signCaseFiles(paths, seconds = 600) {
  const unique = [...new Set((paths || []).filter(Boolean))]
  if (!unique.length) return {}
  const { data, error } = await supabase.storage.from(CASE_FILES).createSignedUrls(unique, seconds)
  if (error) return {}
  const map = {}
  for (const row of data || []) if (row.signedUrl) map[row.path] = row.signedUrl
  return map
}
export const isVideo = (path) => /\.(mp4|mov|webm|3gp)$/i.test(path || '')

/** The newest meter reading recorded on a machine's cases: { smu, date } or null. */
export async function lastSmu(machineId) {
  const { data, error } = await supabase
    .from('machinery_cases')
    .select('smu, opened_at')
    .eq('machine_id', machineId)
    .not('smu', 'is', null)
    .order('opened_at', { ascending: false })
    .limit(1)
  if (error || !data?.length) return null
  return { smu: Number(data[0].smu), date: data[0].opened_at.slice(0, 10) }
}

/** The signed-in person's own app requests in a company, newest first. */
export async function listMyCases(companyId, userId, limit = 20) {
  const { data, error } = await supabase
    .from('machinery_cases')
    .select('*')
    .eq('wa_from', `app:${companyId}`)
    .eq('created_by', userId)
    .order('opened_at', { ascending: false })
    .limit(limit)
  if (error) throw ['42703', 'PGRST204'].includes(error.code) ? new Error(REPAIR_SQL) : friendly(error)
  return data || []
}

// ---- case workflow: pins, timeline, notes, send to supplier, close ------------

export async function setCasePinned(id, pinned) {
  const { error } = await supabase.rpc('machinery_set_case_pinned', { p_id: id, p_pinned: pinned })
  if (error) throw friendly(error)
}

export async function listCaseActions(caseId) {
  const { data, error } = await supabase
    .from('machinery_case_actions')
    .select('*')
    .eq('case_id', caseId)
    .order('created_at')
  if (error) throw friendly(error)
  return data || []
}

export async function addCaseNote(...args) {
  const r = await addCaseNote_(...args)
  casesChanged()
  return r
}
async function addCaseNote_(caseId, body) {
  const { error } = await supabase.rpc('machinery_add_case_note', { p_case: caseId, p_body: body })
  if (error) throw friendly(error)
}

/** Close (solved = true) or reopen a case, with an optional remark; logged on the timeline. */
export async function closeCase(...args) {
  const r = await closeCase_(...args)
  casesChanged()
  return r
}
async function closeCase_(id, solved, remark) {
  const { error } = await supabase.rpc('machinery_close_case', { p_id: id, p_solved: solved, p_remark: remark || null })
  if (error) throw friendly(error)
}

/** Official WhatsApp message from the company number to the supplier (Edge Function). */
export async function sendToSupplier({ caseId, supplierId, message }) {
  const { data, error } = await supabase.functions.invoke('case-action', {
    body: { case_id: caseId, supplier_id: supplierId, message }
  })
  if (error) {
    let msg = error.message
    try {
      const body = await error.context?.json?.()
      if (body?.error) msg = body.error
    } catch {
      // keep the generic message
    }
    if (/Failed to send a request|FunctionsFetchError|Function not found|404/i.test(msg)) {
      msg = 'The case-action function is not deployed yet (GitHub → Actions → Deploy WhatsApp webhook).'
    }
    throw new Error(msg)
  }
  return data
}

// ---- users and access --------------------------------------------------------

export async function listPortalUsers() {
  const { data, error } = await supabase.from(ADMIN_TABLE).select('*').order('email')
  if (error) throw friendly(error)
  return data || []
}

export async function addPortalUser(email) {
  const { error } = await supabase.rpc('machinery_add_portal_user', { p_email: email })
  if (error) throw friendly(error)
}

/** Display name shown in Diesel Manage lists / reports (super admin, or your own). */
export async function setUserName(userId, name) {
  const { error } = await supabase.rpc('machinery_set_user_name', { p_user: userId, p_name: name })
  if (error) throw friendly(error)
}

/** Portal users (name + e-mail) for drop-downs; any portal user may call it. */
export async function listPortalPeople() {
  const { data, error } = await supabase.rpc('machinery_portal_people')
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) return [] // before the vehicles migration
    throw friendly(error)
  }
  return data || []
}

/**
 * Mantap worker logins of a company ({ user_id, full_name, email: their User ID }), so one can be
 * picked as a machine's driver. [] before migration 20270304120000_machtrek_in_cmms.sql.
 */
export async function listMantapWorkers(companyId) {
  const { data, error } = await supabase.rpc('machinery_machtrek_people', { p_company: companyId })
  if (error) return []
  return (data || []).filter((p) => p.is_mantap_worker)
}

/** Name to show for a portal user: full name, else the e-mail. */
export const userLabel = (u) => (u ? u.full_name || u.email || u.user_id : '—')

export async function removePortalUser(userId) {
  const { error } = await supabase.rpc('machinery_remove_portal_user', { p_user: userId })
  if (error) throw friendly(error)
}

export async function listMembers(companyId) {
  const { data, error } = await supabase.from(MEMBERS).select('*').eq('company_id', companyId)
  if (error) throw friendly(error)
  return data || []
}

export async function setMember(companyId, userId, perms) {
  const { error } = await supabase
    .from(MEMBERS)
    .upsert({ company_id: companyId, user_id: userId, ...perms }, { onConflict: 'company_id,user_id' })
  if (error) throw friendly(error)
}

/** What the signed-in user may do in Machinery Manage for a company (from the permission matrix). */
export function useCmmsAccess(companyId) {
  const p = usePerms(companyId)
  return {
    loaded: p.loaded,
    can: p.can,
    can_view: p.can('work', 'view'),
    can_add: p.can('work', 'add'),
    can_solve: p.can('work', 'solve'),
    can_edit: p.can('work', 'edit'),
    can_send: p.can('work', 'send'),
    can_delete: p.can('work', 'delete'),
    // machines / suppliers pages: one "may change" flag each
    can_manage: p.can('machines', 'edit') || p.can('suppliers', 'edit'),
    can_machines: p.can('machines', 'edit') || p.can('machines', 'add'),
    can_suppliers: p.can('suppliers', 'edit') || p.can('suppliers', 'add')
  }
}

function friendly(error) {
  if (error?.code === '23505') return new Error(/car plate|location/.test(error.message || '') ? error.message : 'That name is already used.')
  if (error?.code === '42501' || error?.code === '22023')
    return new Error(error.message || 'You do not have access to do this.')
  if (['42P01', 'PGRST205', '42703', 'PGRST204', 'PGRST202', '42883'].includes(error?.code)) {
    return new Error(
      'Database not up to date. Run the latest SQL migrations (…cmms_setup.sql, …case_workflow.sql, …businesses.sql) in Supabase.'
    )
  }
  return error
}

// ---- machinery renewals (insurance / road tax / Puspakom) --------------------
const RENEWALS = 'machinery_renewals'
export const RENEWAL_KINDS = [
  { key: 'insurance', label: 'Insurance', refLabel: 'Insurance (policy no.)' },
  { key: 'road_tax', label: 'Road tax', refLabel: 'Road tax' },
  { key: 'puspakom', label: 'Puspakom', refLabel: 'Puspakom' }
]
export async function listRenewals(companyId, machineId) {
  let q = supabase.from(RENEWALS).select('*').eq('company_id', companyId).order('last_date', { ascending: false })
  if (machineId) q = q.eq('machine_id', machineId)
  const { data, error } = await q.limit(5000)
  if (error) {
    if (error.code === '42P01') return [] // before the renewals migration
    throw friendly(error)
  }
  return data || []
}
export async function saveRenewal(companyId, { id, ...fields }) {
  const q = id
    ? supabase.from(RENEWALS).update(fields).eq('id', id)
    : supabase.from(RENEWALS).insert({ company_id: companyId, ...fields })
  const { error } = await q
  if (error) throw friendly(error)
}
export async function deleteRenewal(id) {
  const { error } = await supabase.from(RENEWALS).delete().eq('id', id)
  if (error) throw friendly(error)
}
/** Expiry = last renewal + months − 1 day (yyyy-mm-dd). */
export function expiryOf(last, months) {
  if (!last || !months) return ''
  const d = new Date(last + 'T00:00:00')
  d.setMonth(d.getMonth() + Number(months))
  d.setDate(d.getDate() - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** Days from today to a date (negative = past). */
export const daysLeft = (to) => (to ? Math.round((new Date(to + 'T00:00:00') - new Date(new Date().toDateString())) / 86400000) : null)

// ---- status dashboard + benchmarks (Machinery Manage main page, Master setting) -----------

const BENCH_SQL = 'Run supabase/migrations/20270301120000_work_benchmarks.sql in the Supabase SQL Editor first.'
const missing = (error) => ['PGRST202', '42883', '42P01', 'PGRST205'].includes(error?.code)

/** The benchmark list (Master setting), in order; [] before the migration. */
export async function listBenchmarks() {
  const { data, error } = await supabase.from('machinery_benchmarks').select('*').order('sort').order('name')
  if (error) {
    if (missing(error)) return []
    throw friendly(error)
  }
  return data || []
}

/** Save the whole list (rows in the order shown). */
export async function saveBenchmarks(rows) {
  const { data, error } = await supabase.rpc('machinery_save_benchmarks', { p_rows: rows })
  if (error) throw missing(error) ? new Error(BENCH_SQL) : friendly(error)
  return data || []
}

/** May I change the benchmark list? false before the migration. */
export async function canEditBenchmarks() {
  const { data, error } = await supabase.rpc('machinery_benchmark_admin')
  return !error && Boolean(data)
}

export async function setCaseBenchmark(...args) {
  const r = await setCaseBenchmark_(...args)
  casesChanged()
  return r
}
async function setCaseBenchmark_(id, benchmarkId) {
  const { error } = await supabase.rpc('machinery_set_case_benchmark', { p_id: id, p_benchmark: benchmarkId || null })
  if (error) throw missing(error) ? new Error(BENCH_SQL) : friendly(error)
}

/** The benchmark a case is measured against: its own choice, else the default of its type. */
export function benchmarkOf(c, list) {
  if (!list?.length) return null
  if (c.benchmark_id) {
    const own = list.find((b) => b.id === c.benchmark_id)
    if (own) return own
  }
  const type = c.case_type || 'repair_request'
  return list.find((b) => b.applies_to === type) || null
}

const dayStart = (d) => new Date(`${d}T00:00:00+08:00`)
/** When the job started: the day the machine stopped, else when it was reported. */
export const jobStart = (c) => (c.machine_stopped && c.stopped_from ? dayStart(c.stopped_from) : new Date(c.opened_at))
/** When the job ended (null = still going): the day the machine ran again, else when it was solved. */
export const jobEnd = (c) => (c.fixed_on ? dayStart(c.fixed_on) : c.status === 'solved' && c.solved_at ? new Date(c.solved_at) : null)
/** Hours the job has taken so far (or took). */
export const jobHours = (c, now = new Date()) => Math.max(0, ((jobEnd(c) || now) - jobStart(c)) / 3600000)
/**
 * Hours machines stood still between `from` and `to`: stopped cases, from the day the machine
 * stopped until it ran again (or now). A machine's overlapping cases count once.
 */
export function downtimeHours(cases, from, to = new Date()) {
  const byMachine = new Map()
  for (const c of cases) {
    if (!c.machine_stopped) continue
    const start = Math.max(jobStart(c), from)
    const end = Math.min(jobEnd(c) || to, to)
    if (!(end > start)) continue
    const key = c.machine_id || c.machine_name || c.id
    byMachine.set(key, [...(byMachine.get(key) || []), [start, end]])
  }
  let ms = 0
  for (const spans of byMachine.values()) {
    spans.sort((a, b) => a[0] - b[0])
    let [s, e] = spans[0]
    for (const [s2, e2] of spans.slice(1)) {
      if (s2 <= e) e = Math.max(e, e2)
      else {
        ms += e - s
        ;[s, e] = [s2, e2]
      }
    }
    ms += e - s
  }
  return ms / 3600000
}
/** "115 h" */
export const hoursText = (h) => `${Math.round(h).toLocaleString('en-MY')} h`
/** "4 d 19 h" (from a day up), else '' */
export function daysText(h) {
  const n = Math.round(h)
  if (n < 24) return ''
  return n % 24 ? `${Math.floor(n / 24)} d ${n % 24} h` : `${n / 24} d`
}

/** Active machines of these companies (not inactive / insurance only, no HQ vehicles). */
export async function listFleet(companyIds) {
  if (!companyIds.length) return []
  const { data, error } = await supabase.from(MACHINES).select('*').in('company_id', companyIds).order('name')
  if (error) throw friendly(error)
  return (data || []).filter((m) => (m.status || (m.is_active === false ? 'inactive' : 'active')) === 'active' && !m.hq_vehicle)
}

/** Repair / service requests still open, and those finished since `since` (YYYY-MM-DD). */
export async function listJobs(since) {
  const cols = 'id, case_no, case_ref, case_type, status, machine_id, machine_name, problem, category, machine_stopped, stopped_from, fixed_on, opened_at, solved_at, urgent, benchmark_id, sender_name, supplier_id, sent_at, work_tag'
  const run = (c) =>
    supabase
      .from('machinery_cases')
      .select(c)
      .eq('case_type', 'repair_request') // the monitor shows repair cases only, not service requests
      .or(`status.eq.pending,solved_at.gte.${since}`)
      .order('opened_at', { ascending: false })
      .limit(1000)
  let { data, error } = await run(cols)
  // before the benchmark migration there is no benchmark_id column
  if (error && /benchmark_id/.test(error.message || '')) ({ data, error } = await run(cols.replace(', benchmark_id', '')))
  if (error) throw friendly(error)
  return data || []
}

/** Service requests still open (not done yet), oldest first: the monitor's "Service" blocks. */
export async function listOpenServices() {
  const { data, error } = await supabase
    .from('machinery_cases')
    .select('*')
    .eq('case_type', 'service_request')
    .eq('status', 'pending')
    .order('opened_at')
    .limit(1000)
  if (error) throw friendly(error)
  return data || []
}

// ---- insurance companies (Master setting; chosen on an insurance renewal) ------------------

// ---- Master Setting presets (one value each; one set for all companies)
export const CASE_STATUS_DEFAULT = [
  { name: 'Pending handling', when: 'new' },
  { name: 'Handling', when: 'handling' },
  { name: 'Complete', when: 'complete' }
]
export const RENEWAL_DUE_DEFAULT = { insurance: 30, road_tax: 30, puspakom: 30 }
const MASTER_DEFAULT = { case_statuses: CASE_STATUS_DEFAULT, renewal_due_days: RENEWAL_DUE_DEFAULT, machine_catalog: [], piece_rate_units: PIECE_RATE_UNITS_DEFAULT }
const masterCache = {}
/** A preset of Master Setting; its default before the migration or when it cannot be read. */
export function getMasterSetting(key) {
  if (!masterCache[key])
    masterCache[key] = supabase
      .from('machinery_master_settings')
      .select('value')
      .eq('key', key)
      .maybeSingle()
      .then(({ data, error }) => (error || data?.value == null ? MASTER_DEFAULT[key] : data.value))
  return masterCache[key]
}
export async function saveMasterSetting(key, value) {
  const { error } = await supabase.from('machinery_master_settings').upsert({ key, value, updated_at: new Date().toISOString() })
  if (error) throw missing(error) ? new Error('Run supabase/migrations/20270305120000_master_settings.sql in the Supabase SQL Editor first.') : error.code === '23514' ? new Error('Run the newest supabase/migrations master-setting file in the Supabase SQL Editor first.') : friendly(error)
  delete masterCache[key]
}
const CATALOG_SQL = 'Run supabase/migrations/20270312120000_machine_catalog_per_company.sql in the Supabase SQL Editor first.'
/**
 * Master Setting → Machinery type, kept per company: [{ type, brands: [{ name, models: [] }] }]
 * ([] = not set up yet). Without a company: the lists of every company the person is in, one
 * after the other (for the supplier form: suppliers are shared by the companies).
 */
export async function getMachineCatalog(companyId) {
  let q = supabase.from('machinery_machine_catalogs').select('value')
  if (companyId) q = q.eq('company_id', companyId)
  const { data, error } = await q
  if (error) return []
  return (data || []).flatMap((r) => (Array.isArray(r.value) ? r.value : []))
}
/** Save a company's catalog; each rename ([{ level, type?, brand?, from, to }]) is carried over to its machines that use the name. */
export async function saveMachineCatalog(companyId, value, renames) {
  const { error } = await supabase.rpc('machinery_save_machine_catalog', { p_company: companyId, p_value: value, p_renames: renames })
  if (error) throw missing(error) ? new Error(CATALOG_SQL) : friendly(error)
}
/** Add every type / brand / model the company's machines already carry to its catalog (nothing is removed). */
export async function fillMachineCatalog(companyId) {
  const { error } = await supabase.rpc('machinery_catalog_fill', { p_company: companyId })
  if (error) throw missing(error) ? new Error(CATALOG_SQL) : friendly(error)
}
/** The choices of a drop-down from the catalog: the brands of a type, the models of a brand (of that type, or of any type). */
export function catalogChoices(catalog, type, brand) {
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
  const rows = type ? catalog.filter((t) => same(t.type, type)) : catalog
  const brands = rows.flatMap((t) => t.brands || [])
  const uniq = (list) => [...new Map(list.filter(Boolean).map((x) => [x.toLowerCase(), x])).values()].sort((a, b) => a.localeCompare(b))
  return {
    types: uniq(catalog.map((t) => t.type)),
    brands: uniq(brands.map((b) => b.name)),
    models: uniq((brand ? brands.filter((b) => same(b.name, brand)) : brands).flatMap((b) => b.models || []))
  }
}
/** The name the office gave to one of the statuses CMMS 2 works out by itself ('new' | 'handling' | 'complete'). */
export function caseStatusName(list, when) {
  return (list || []).find((x) => x.when === when)?.name || CASE_STATUS_DEFAULT.find((x) => x.when === when).name
}

const INSURERS = 'machinery_insurers'
const INSURER_SQL = 'Run supabase/migrations/20270303120000_insurers.sql in the Supabase SQL Editor first.'

/** The insurance companies, by name; [] before the migration. */
export async function listInsurers() {
  const { data, error } = await supabase.from(INSURERS).select('*').order('name')
  if (error) {
    if (missing(error)) return []
    throw friendly(error)
  }
  return data || []
}

/** Add (no id) or change an insurance company; returns the saved row. */
export async function saveInsurer({ id, ...fields }) {
  const row = { ...fields, updated_at: new Date().toISOString() }
  const q = id ? supabase.from(INSURERS).update(row).eq('id', id) : supabase.from(INSURERS).insert(row)
  const { data, error } = await q.select('*').single()
  if (error) throw missing(error) ? new Error(INSURER_SQL) : error.code === '23505' ? new Error('That insurance company is already in the list.') : friendly(error)
  return data
}

export async function deleteInsurer(id) {
  const { error } = await supabase.from(INSURERS).delete().eq('id', id)
  if (error) throw friendly(error)
}

/** Locations of these companies (id, name, short_name, company_id), in their order; [] before the locations migration. */
export async function listLocationsOf(companyIds) {
  if (!companyIds.length) return []
  let { data, error } = await supabase.from('machinery_company_locations').select('id, name, short_name, company_id, sort_order, is_active').in('company_id', companyIds)
  if (error && ['42703', 'PGRST204'].includes(error.code)) ({ data, error } = await supabase.from('machinery_company_locations').select('id, name, company_id').in('company_id', companyIds))
  if (error) return []
  return (data || []).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.name).localeCompare(String(b.name)))
}

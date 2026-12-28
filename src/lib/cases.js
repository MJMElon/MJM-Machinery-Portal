import { supabase, CASE_TABLE } from './supabase.js'

// A maintenance case groups the WhatsApp texts and photos about one breakdown.
// Cases are created by the webhook; the portal edits machine/problem and status.

const MESSAGE_COLUMNS =
  'id, wa_message_id, wa_from, sender_name, message_type, received_at, caption, storage_path, status, ack_status, ack_error, error_details'
// '*' keeps older databases working (columns added by later migrations are optional).
const CASE_COLUMNS = `*, messages:machinery_whatsapp_messages(${MESSAGE_COLUMNS})`

// A request's record has no number of its own (it shows its request's).
// "#UNE-2": the location's code (company's when it has one location) and its running number; older rows: the number
export const caseNo = (c) => (c?.case_ref ? `#${c.case_ref}` : c?.case_no == null ? "#–" : `#${c.case_no}`)

// ---- case types (worker app + WhatsApp) -----------------------------------------
export const CASE_TYPES = {
  repair_request: { label: 'Repair request', color: 'red' },
  repair_done: { label: 'Repair done', color: 'amber' },
  service_request: { label: 'Service request', color: 'blue' },
  service_done: { label: 'Service done', color: 'green' } // in house service (Mantap app)
}
export const caseType = (c) => (CASE_TYPES[c.case_type] ? c.case_type : 'repair_request')
/** Company id of a case made in the mobile app ('app:<company id>'), else null. */
export const appCompanyId = (waFrom) => (String(waFrom || '').startsWith('app:') ? String(waFrom).slice(4) : null)
export const fromApp = (c) => c.source === 'app' || Boolean(appCompanyId(c.wa_from))

// The choices on the worker's forms.
export const PROBLEMS = ["Won't start", 'Leaking', 'Noise', 'Overheat', 'Tyre / track', 'Electrical', 'Others']
export const PARTS = ['Tyre', 'Battery', 'Hydraulic hose', 'Engine', 'Brake', 'Electrical', 'Others']
export const ACTIONS_DONE = ['Changed', 'Repaired', 'Adjusted']

/** Meter unit of a machine (Machinery Profile → Service unit): 'hr' for Liter / Hour, else 'km'. */
export const smuUnit = (machine) => (/hour/i.test(machine?.service_unit || '') ? 'hr' : 'km')
/** A service may be asked this much before it is due, and is late this much after: 50 hr or 500 km. */
export const serviceWindow = (unit) => (unit === 'km' ? 500 : 50)

/** A service by date counts as due this many days before its date. */
export const SERVICE_DATE_DAYS = 7
const ymdKL = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })
const addMonths = (ymd, n) => {
  const [y, m, d] = ymd.split('-').map(Number)
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate() // 31 Jan + 1 month = 28 / 29 Feb
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10)
}
/**
 * The next service by date (Machinery Profile → "Or every … months"): last service date +
 * service_months. null when the machine has no months (then only the meter counts).
 * { date, days, state } — days = days until the date (negative: past it), state 'ok' |
 * 'soon' (within SERVICE_DATE_DAYS) | 'late' (past it). `on` = the day to count from (today).
 */
export function serviceDate(machine, on = ymdKL()) {
  const months = Number(machine?.service_months)
  const last = machine?.last_service_date
  if (!months || !last) return null
  const date = addMonths(String(last).slice(0, 10), months)
  const days = Math.round((new Date(date + 'T00:00:00Z') - new Date(String(on).slice(0, 10) + 'T00:00:00Z')) / 86400000)
  return { date, days, months, state: days < 0 ? 'late' : days <= SERVICE_DATE_DAYS ? 'soon' : 'ok' }
}

/**
 * Where a meter reading stands against a machine's next service. The reading and the date
 * both count; whichever comes first makes the service due.
 * Returns null when the machine has no service schedule, else
 * { due, from, to, unit, interval, state: 'early' | 'ok' | 'late', gap, byDate, reason } —
 * gap = units before (negative) or after (positive) the due reading; byDate = serviceDate();
 * reason = 'smu' | 'date' | null: why it is due (state 'ok' / 'late').
 */
export function serviceCheck(machine, smu, on) {
  const interval = Number(machine?.service_interval)
  const last = machine?.last_service_smu
  const byDate = serviceDate(machine, on)
  const dateDue = byDate && byDate.state !== 'ok'
  if (!interval || last == null || last === '') {
    // by the date only
    return byDate ? { due: null, from: null, to: null, unit: smuUnit(machine), interval: null, state: byDate.state === 'ok' ? 'early' : byDate.state === 'late' ? 'late' : 'ok', gap: null, byDate, reason: dateDue ? 'date' : null } : null
  }
  const unit = smuUnit(machine)
  const w = serviceWindow(unit)
  const due = Number(last) + interval
  const from = due - w
  const to = due + w
  if (smu == null || smu === '' || Number.isNaN(Number(smu))) return { due, from, to, unit, interval, state: dateDue ? (byDate.state === 'late' ? 'late' : 'ok') : null, gap: null, byDate, reason: dateDue ? 'date' : null }
  const gap = Number(smu) - due
  const bySmu = Number(smu) < from ? 'early' : Number(smu) > to ? 'late' : 'ok'
  // the meter says early but the date is here: due by the date
  if (bySmu === 'early' && dateDue) return { due, from, to, unit, interval, state: byDate.state === 'late' ? 'late' : 'ok', gap, byDate, reason: 'date' }
  return { due, from, to, unit, interval, state: bySmu, gap, byDate, reason: bySmu === 'early' ? null : 'smu' }
}

/**
 * How far a service was from its due reading: { gap, unit, early, late } or null.
 * Early / late = outside the window (50 hr / 500 km). A service request counts
 * at the reading it was asked at; an in house service at the reading it was
 * done at. The service done for a request has none of its own: the agent may
 * come later than asked, so only the request's reading counts.
 */
export function serviceGap(c, machine) {
  if (!['service_request', 'service_done'].includes(c.case_type)) return null
  if (c.case_type === 'service_done' && c.request_id) return null
  // By date: a request still open, against the machine's next service date, on the day it was asked
  const byDate = c.case_type === 'service_request' && c.status === 'pending' ? serviceDate(machine, c.opened_at ? ymdKL(new Date(c.opened_at)) : undefined) : null
  const date = byDate && byDate.state !== 'ok' ? byDate : null
  if (c.smu == null || c.service_due == null) return date ? { gap: null, unit: smuUnit(machine), early: false, late: date.state === 'late', date, reason: 'date' } : null
  const unit = smuUnit(machine)
  const w = serviceWindow(unit)
  const gap = Number(c.smu) - Number(c.service_due)
  // early by the meter but due by the date: not early
  const early = gap < -w && !date
  const late = gap > w || date?.state === 'late'
  return { gap, unit, early, late, date, reason: gap >= -w ? 'smu' : date ? 'date' : null }
}

const dmy = (ymd) => new Date(ymd + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
/** "due by date 12 Mar 2027 · 3 days late" / "due by date 12 Mar 2027 · in 5 days" ('' when the date is not the reason). */
export function serviceDateText(date) {
  if (!date || date.state === 'ok') return ''
  const d = Math.abs(date.days)
  return `due by date ${dmy(date.date)} · ${date.days < 0 ? `${d} day${d === 1 ? '' : 's'} late` : date.days === 0 ? 'today' : `in ${d} day${d === 1 ? '' : 's'}`}`
}

const daysSince = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000))

/**
 * What the office sees for a case: { label, color, action } where action is the
 * next step: 'approve' | 'send' | 'solve' | 'cost' | null.
 */
export function caseStage(c, machine) {
  if (c.status === 'solved') return { label: 'Done', color: 'slate', action: null }
  const t = caseType(c)
  if (t === 'service_request') {
    if (!c.approved_at) {
      return serviceGap(c, machine)?.late
        ? { label: 'Late · check', color: 'red', action: 'approve', waiting: true }
        : { label: 'Waiting approval', color: 'amber', action: 'approve', waiting: true }
    }
    return { label: c.sent_at ? 'Sent to supplier' : 'Approved', color: 'green', action: 'solve' }
  }
  if (t === 'service_done') return { label: 'Needs cost', color: 'slate', action: 'cost', waiting: true }
  if (t === 'repair_done') {
    return c.fixed_on || !c.machine_stopped
      ? { label: 'Needs cost', color: 'slate', action: 'cost', waiting: true }
      : { label: 'Open · not fixed', color: 'amber', action: 'cost' }
  }
  if (c.sent_at) return { label: 'At workshop', color: 'amber', action: 'solve' }
  const d = daysSince(c.opened_at)
  return { label: d ? `Pending · ${d} day${d === 1 ? '' : 's'}` : 'Pending', color: 'amber', action: 'send', waiting: true }
}

/** Corrective (repair) or preventive (service) maintenance. */
export const maintenanceKind = (c) => (['service_request', 'service_done'].includes(caseType(c)) ? 'preventive' : 'corrective')
/** A request (still to be done) or a record of work done. */
export const isRequest = (c) => ['repair_request', 'service_request'].includes(caseType(c))

/**
 * Urgent: a pending repair request marked urgent (worker's Urgent button or the
 * office), or a pending service request that is late (over 50 hr / 500 km).
 */
export function isUrgent(c, machine) {
  if (c.status !== 'pending') return false
  if (c.urgent) return true
  return caseType(c) === 'service_request' && Boolean(serviceGap(c, machine)?.late)
}

/** Is the machine of this pending case standing still (breakdown)? */
export const isStopped = (c) => c.status === 'pending' && Boolean(c.machine_stopped) && !c.fixed_on

/** One line for the Problem / Job column. */
export function caseSummary(c, machine) {
  const t = caseType(c)
  const unit = smuUnit(machine)
  const n = (v) => Number(v).toLocaleString('en-MY', { maximumFractionDigits: 1 })
  if (t === 'service_request') {
    const bits = [c.service_interval ? `${n(c.service_interval)} ${unit} service` : 'Service']
    if (c.smu != null) bits.push(`SMU ${n(c.smu)}`)
    return bits.join(' · ')
  }
  if (t === 'service_done') {
    // "in house" only for our own people's work; the record of a request's service was done by the supplier
    const by = c.request_id ? '' : ' · in house'
    const bits = [c.service_interval ? `${n(c.service_interval)} ${unit} service${by}` : `Service${by}`]
    if (c.smu != null) bits.push(`SMU ${n(c.smu)}`)
    return bits.join(' · ')
  }
  if (t === 'repair_done') {
    const parts = (c.parts || []).filter((p) => p?.name).map((p) => `${p.name} ×${p.qty || 1}`)
    const bits = [[c.category, c.action_done?.toLowerCase()].filter(Boolean).join(' ') || null, c.problem, parts.join(', ') || null]
    if (c.smu != null) bits.push(`SMU ${n(c.smu)}`)
    return bits.filter(Boolean).join(' · ') || 'Repair'
  }
  return [c.category, c.problem].filter(Boolean).join(' · ')
}

/** The job as the workshop reads it (the case number goes in front of it). */
export function jobMessage(c, machine) {
  return [
    `${CASE_TYPES[caseType(c)].label}: ${c.machine_name || 'machine'}`,
    caseSummary(c, machine),
    c.preferred_date ? `Preferred date: ${new Date(c.preferred_date + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}` : null
  ]
    .filter(Boolean)
    .join('\n')
}

/** status: pending | solved */
export async function listCases({ status = 'pending', limit = 300 } = {}) {
  const { data, error } = await supabase
    .from(CASE_TABLE)
    .select(CASE_COLUMNS)
    .eq('status', status)
    .order(status === 'solved' ? 'solved_at' : 'opened_at', { ascending: false })
    .limit(limit)
  if (error) throw friendly(error)
  return (data || []).map(withSortedMessages)
}

export async function getCase(id) {
  const { data, error } = await supabase.from(CASE_TABLE).select(CASE_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw friendly(error)
  return data ? withSortedMessages(data) : null
}

/** The worker's record of the work done for a request (service / repair done), or null. */
export async function getDoneFor(requestId) {
  const { data, error } = await supabase.from(CASE_TABLE).select(CASE_COLUMNS).eq('request_id', requestId).order('opened_at', { ascending: false }).limit(1)
  if (error) throw friendly(error)
  return data?.[0] ? withSortedMessages(data[0]) : null
}

/** Status goes through an RPC so "solved by" is always the real caller. */
export async function setCaseSolved(id, solved) {
  const { error } = await supabase.rpc('machinery_set_case_solved', { p_id: id, p_solved: solved })
  if (error) throw friendly(error)
}

export const casePhotos = (c) => (c.messages || []).filter((m) => m.message_type === 'image' && m.storage_path)

function withSortedMessages(c) {
  return { ...c, messages: [...(c.messages || [])].sort((a, b) => a.received_at.localeCompare(b.received_at)) }
}

function friendly(error) {
  if (error?.code === '42P01' || error?.code === 'PGRST205' || /machinery_cases/.test(error?.message || '')) {
    return new Error('Cases table missing. Run the cases SQL migration (20261003120000_cases.sql) in Supabase.')
  }
  return error
}

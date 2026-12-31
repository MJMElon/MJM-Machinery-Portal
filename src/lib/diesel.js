import { useEffect, useState } from 'react'
import { viewFile } from './fileViewer.js'
import { supabase, DIESEL } from './supabase.js'
import { FUEL_SECTIONS, forOthersFor, topupApproveFor, usePerms } from './perms.js'

// Diesel Manage: vehicles, cash fuel claims (receipt photos), fleet cards
// (reloads + card fill-ups), reports and user access — all per company.
// Ported from the Intranet's Diesel Claims module; every rule is enforced by
// the database (RLS + triggers), this file only talks to it.

export const VEHICLE_TYPES = [
  ['car', 'Car'],
  ['pickup', 'Pickup'],
  ['van', 'Van'],
  ['lorry', 'Lorry'],
  ['motorcycle', 'Motorcycle'],
  ['machinery', 'Machinery'],
  ['other', 'Other']
]
export const FUEL_TYPES = [
  ['diesel', 'Diesel'],
  ['petrol', 'Petrol']
]
export const CLAIM_STATUS = {
  draft: { label: 'Draft', color: 'slate' },
  pending: { label: 'Pending for approval', color: 'amber' },
  // fleet card fill-ups only: nothing to pay back, no approval (migration 20261224)
  recorded: { label: 'Recorded', color: 'slate' },
  approved: { label: 'Pending for reimbursement', color: 'green' },
  rejected: { label: 'Rejected', color: 'red' },
  paid: { label: 'Paid', color: 'blue' }
}
export const CARD_STATUS = {
  application: { label: 'Applying', color: 'amber' },
  active: { label: 'Active', color: 'green' },
  inactive: { label: 'Inactive', color: 'slate' },
  blocked: { label: 'Blocked', color: 'amber' },
  cancelled: { label: 'Cancelled', color: 'slate' }
}

// Vehicles and machines are one list (Machinery Manage → Machinery Profile).
export const vehicleLabel = (v) =>
  v
    ? v.name +
      (v.reg_no && v.reg_no.trim().toUpperCase() !== String(v.name).trim().toUpperCase() ? ' · ' + v.reg_no : '') +
      (v.other_company && v.company_name ? ` (${v.company_name})` : '') // a vehicle of another company: its company in brackets
    : '—'
export const MACHINES = 'machinery_machines'
export const personLabel = (p) => (p ? p.full_name || p.email : '—')

// ---- access ------------------------------------------------------------------

/** What the signed-in user may do in Fuel Manage for a company (from the permission matrix). */
export function useDieselAccess(companyId) {
  const p = usePerms(companyId)
  return {
    loaded: p.loaded,
    error: p.error,
    can: p.can,
    use: p.any(FUEL_SECTIONS),
    // Approver = named as the approver of somebody in User setting (a bare 'approve' tick is not enough)
    admin: p.super || (p.can('claims', 'approve') && p.approveFor.length > 0),
    pay: p.can('claims', 'pay'),
    claim: p.can('claims', 'add'),
    report: p.can('report', 'view') || p.can('claims', 'view_all'),
    viewAll: p.can('claims', 'view_all') || p.can('report', 'view'),
    reviewable: p.reviewable,
    approves: p.approves,
    approvesNamed: p.approvesNamed,
    fuelAdmin: p.adminOf('fuel'),
    approveFor: p.approveFor,
    // the people this user may submit claims for (none named = anyone)
    forOthersFor: p.super ? [] : forOthersFor(p.perms),
    approvesTopup: p.approvesTopup,
    topupApprover: p.super || (p.can('topup', 'approve') && topupApproveFor(p.perms).length > 0),
    // Procurement role: may see fleet card web login passwords (eye button)
    procurement: p.fuelRole === 'procurement'
  }
}

/** Portal users with their Diesel access for a company (admins see everyone). */
export async function listPeople(companyId) {
  const { data, error } = await supabase.rpc('machinery_diesel_people', { p_company: companyId })
  if (error) throw friendly(error)
  return data || []
}

export async function setMember(companyId, userId, { is_admin, can_claim, can_report }) {
  const { error } = await supabase
    .from(DIESEL.members)
    .upsert({ company_id: companyId, user_id: userId, is_admin, can_claim, can_report }, { onConflict: 'company_id,user_id' })
  if (error) throw friendly(error)
}

export async function removeMember(companyId, userId) {
  const { error } = await supabase.from(DIESEL.members).delete().eq('company_id', companyId).eq('user_id', userId)
  if (error) throw friendly(error)
}

// ---- vehicles (= machines of the company, managed in Machinery Manage) ----------

export async function listVehicles(companyId) {
  const { data, error } = await supabase.from(MACHINES).select('*').eq('company_id', companyId).order('name')
  if (error) throw friendly(error)
  // Before the vehicles migration these columns do not exist: treat every machine as an active vehicle.
  return (data || []).map((m) => ({ ...m, is_active: m.is_active !== false, kpdn_subsidy: Boolean(m.kpdn_subsidy) }))
}

const otherVehicle = (m) => ({ ...m, is_active: m.is_active !== false, kpdn_subsidy: Boolean(m.kpdn_subsidy), other_company: true })

/** The company's vehicles plus vehicles of other companies used on its fuel claims (flagged other_company). */
export async function listClaimVehicles(companyId) {
  const own = await listVehicles(companyId)
  const { data, error } = await supabase.rpc('machinery_claim_other_vehicles', { p_company: companyId })
  if (error) return own // database without migration 20270112: only the company's own vehicles
  const have = new Set(own.map((v) => v.id))
  return [...own, ...(data || []).filter((m) => !have.has(m.id)).map(otherVehicle)]
}

/**
 * New fuel claim: vehicles of OTHER companies this person may put on a claim of this company
 * without searching: their own car (driver in Machinery Profile) and the general cars shared
 * with this company (migration 20270202). Flagged other_company, with company_name.
 */
export async function listSharedVehicles(companyId) {
  const { data, error } = await supabase.rpc('machinery_claim_shared_vehicles', { p_company: companyId })
  if (error) return [] // database without the migration: as before
  return (data || []).map(otherVehicle)
}

/** Fuel claim search: vehicles of OTHER companies (where I have Fuel Manage access) by vehicle no. */
export async function findOtherVehicles(companyId, term) {
  const { data, error } = await supabase.rpc('machinery_fuel_find_vehicles', { p_company: companyId, p_term: term })
  if (error) return []
  return (data || []).map(otherVehicle)
}

// Vehicle no. as it is matched: lower case, no spaces / dashes ("WXY 1234" = "wxy1234")
export const regKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')

// ---- cash claims -------------------------------------------------------------

/** filter: { mine, from, to } */
export async function listClaims(companyId, filter = {}) {
  let q = supabase
    .from(DIESEL.claims)
    .select('*')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false })
  if (filter.mine) q = q.eq('claimant_id', filter.mine)
  if (filter.from) q = q.gte('fill_date', filter.from)
  if (filter.to) q = q.lte('fill_date', filter.to)
  const { data, error } = await q.limit(2000)
  if (error) throw friendly(error)
  return data || []
}

/** The people MJM Intranet opens Fuel for in a company: { scoped, users: [user ids] }; null before migration 20270214. */
export async function fuelCompanyPeople(companyId) {
  const { data, error } = await supabase.rpc('machinery_fuel_company_people', { p_company: companyId })
  return error ? null : data
}

export async function getClaim(id) {
  const { data, error } = await supabase.from(DIESEL.claims).select('*').eq('id', id).maybeSingle()
  if (error) throw friendly(error)
  return data
}

/** Signed link (10 min) to show a receipt image on the page; null for PDFs. */
export async function receiptUrl(path, seconds = 600) {
  if (!path) return null
  const { data, error } = await supabase.storage.from(DIESEL.bucket).createSignedUrl(path, seconds)
  if (error || !data) return null
  return data.signedUrl
}

/** Signed links (10 min) for many receipts at once: { path: url }; PDFs and failures are left out. */
/** A PDF receipt's pages as images (for the printouts); [] when it cannot be read. */
// A PDF receipt's pages as pictures, kept for the visit: the second print of the same receipts is instant.
const pdfPics = new Map()
export function receiptPdfImages(path, maxPages = 3) {
  const k = `${path}|${maxPages}`
  if (!pdfPics.has(k)) pdfPics.set(k, readPdfImages(path, maxPages).then((r) => (r.length ? r : (pdfPics.delete(k), r))))
  return pdfPics.get(k)
}
async function readPdfImages(path, maxPages) {
  try {
    const { data, error } = await supabase.storage.from(DIESEL.bucket).download(path)
    if (error || !data) return []
    const { pdfPagesToImages } = await import('./ocr.js')
    return await pdfPagesToImages(data, maxPages)
  } catch {
    return []
  }
}

export async function receiptUrls(paths, seconds = 600) {
  const list = [...new Set((paths || []).filter((p) => p && !/\.pdf$/i.test(p)))]
  const out = {}
  for (let i = 0; i < list.length; i += 100) {
    const { data } = await supabase.storage.from(DIESEL.bucket).createSignedUrls(list.slice(i, i + 100), seconds)
    for (const d of data || []) if (d.signedUrl && !d.error) out[d.path] = d.signedUrl
  }
  return out
}

/** Last odometer reading recorded for a vehicle before a date (claims + card fill-ups). */
export async function lastOdometer(vehicleId, beforeDate) {
  const pick = (table) =>
    supabase
      .from(table)
      .select('odometer_km')
      .eq('vehicle_id', vehicleId)
      .lt('fill_date', beforeDate)
      .not('odometer_km', 'is', null)
      .order('fill_date', { ascending: false })
      .limit(1)
      .then((r) => r.data?.[0]?.odometer_km ?? null)
  const [a, b] = await Promise.all([pick(DIESEL.claims), pick(DIESEL.usage).catch(() => null)])
  return Math.max(a ?? -1, b ?? -1) < 0 ? null : Math.max(a ?? 0, b ?? 0)
}

export async function insertClaim(companyId, userId, row) {
  const { error } = await supabase.from(DIESEL.claims).insert({ company_id: companyId, claimant_id: userId, ...row })
  if (error) throw friendly(error)
}

export async function updateClaim(id, row) {
  const { error } = await supabase.from(DIESEL.claims).update(row).eq('id', id)
  if (error) throw friendly(error)
}

export async function deleteClaim(id) {
  const { error } = await supabase.from(DIESEL.claims).delete().eq('id', id)
  if (error) throw friendly(error)
}

/** Admin review: pending → approved / rejected, approved → paid, back to pending. */
export async function reviewClaim(id, status, note) {
  const { data, error } = await supabase
    .from(DIESEL.claims)
    .update({ status, review_note: note || null })
    .eq('id', id)
    .select()
    .single()
  if (error) throw friendly(error)
  notifyClaim(id)
  return data
}

/**
 * The accountant moves a submitted claim on from the signed paper form: Pending → Pending for
 * reimbursement, with the day the hard copy was received (no digital approval needed).
 */
export async function approveOnPaper(id, receivedOn) {
  const { data, error } = await supabase.from(DIESEL.claims).update({ status: 'approved', paper_approved_on: receivedOn }).eq('id', id).select().single()
  if (error) throw /paper_approved_on|schema cache/.test(error.message || '') ? new Error('Run the SQL 20270318120000_claim_paper_approval.sql in Supabase first.') : friendly(error)
  return data
}

/**
 * Email about a claim (Edge Function claim-notify): new claim → its approvers;
 * approved / rejected / paid → the claimant (approved also → accountants).
 * Never blocks or fails the save: before the function is set up it does nothing.
 */
export function notifyClaim(id) {
  if (!id) return
  supabase.functions.invoke('claim-notify', { body: { claim_id: id } }).catch(() => {})
}

/** The claimant's bell: remind the approvers of a pending claim (once a day). Returns 'sent' / 'already' / 'none' / 'off'. */
export async function remindApprovers(id) {
  const { data, error } = await supabase.functions.invoke('claim-notify', { body: { claim_id: id, remind: true } })
  if (error) throw new Error('Could not send the reminder. Please try again.')
  if (data?.skipped === 'already sent') return 'already'
  if (String(data?.skipped || '').startsWith('email not set up')) return 'off'
  if (data?.error) throw new Error(data.error)
  return data?.sent > 0 ? 'sent' : 'none'
}

// ---- claim lines (one per receipt) ----------------------------------------------

const round = (v, dp) => Math.round(Number(v) * 10 ** dp) / 10 ** dp

export const PAYMENTS = [
  ['cash', 'Cash'],
  ['fleet_card', 'Fleet card']
]
export const PAYMENT_NOTE = { cash: 'Non-subsidised', fleet_card: 'KPDN subsidy' }

// A line is a fill-up (receipt for fuel) or a fleet card reload: the person
// paid cash to top up a fleet card and claims it back (payable, no litres).
export const isReload = (l) => l?.line_kind === 'reload'
/** Every receipt file of a claim row: the first one, then the more files (e.g. a top-up reloaded in two goes; migration 20270213). */
export const linePaths = (l) => [l?.receipt_path, ...(l?.more_receipts || [])].filter(Boolean)
export const MAX_ROW_FILES = 5
/** A fleet card fill-up (KPDN subsidised diesel): its RM/L is amount ÷ litres, not the printed pump price. */
export const isSubsidisedFill = (l) => !isReload(l) && l?.payment === 'fleet_card'
/** The RM/L to show for a claim row ('' when there is none). */
export const linePrice = (l) =>
  isSubsidisedFill(l)
    ? Number(l.litres) > 0 ? (Number(l.amount || 0) / Number(l.litres)).toFixed(3) : ''
    : l?.unit_price != null && l.unit_price !== '' ? Number(l.unit_price).toFixed(3) : ''
export const cardLabel = (c) => (c ? [c.card_no, c.provider].filter(Boolean).join(' · ') : '—')
export const reloadLabel = (c) => `Fleet card reload · ${c?.card_no || '—'}`

/** Fleet cards a claimant may record a reload for (card no. + provider only). */
export async function listClaimCards(companyId) {
  const { data, error } = await supabase.rpc('machinery_claim_cards', { p_company: companyId })
  if (error) throw friendly(error)
  return data || []
}

/** Per card and month: reloads in and fuel taken out → [{ card_id, month, kind: 'reload' | 'usage', amount, litres, entries }]. */
export async function cardLedger(companyId) {
  const { data, error } = await supabase.rpc('machinery_card_ledger', { p_company: companyId })
  if (error) throw friendly(error)
  return data || []
}

/** Reloads − fuel taken, per card, from the ledger rows (all months, or up to and including `month`). */
/** Fill-up receipts on fuel claims (fleet card and cash) that belong to one card, for a year; null before migration 20261128. */
export async function cardClaimLines(companyId, cardId, year) {
  const { data, error } = await supabase.rpc('machinery_card_claim_lines', {
    p_company: companyId,
    p_card: cardId,
    p_from: `${year}-01-01`,
    p_to: `${year}-12-31`
  })
  if (error) return null
  return data || []
}

export function cardBalances(ledger, month) {
  const bal = {}
  for (const r of ledger || []) {
    if (month && r.month > month) continue
    bal[r.card_id] = (bal[r.card_id] || 0) + (r.kind === 'reload' ? 1 : -1) * Number(r.amount || 0)
  }
  return bal
}

export const LINES = 'machinery_diesel_claim_lines'

export async function listClaimLines(companyId, { claimIds } = {}) {
  let q = supabase.from(LINES).select('*').eq('company_id', companyId).order('fill_date', { ascending: false }).order('line_no')
  if (claimIds) q = q.in('claim_id', claimIds)
  const { data, error } = await q.limit(5000)
  if (error) throw friendly(error)
  return data || []
}

export async function getClaimLines(claimId) {
  const { data, error } = await supabase.from(LINES).select('*').eq('claim_id', claimId).order('line_no')
  if (error) throw friendly(error)
  return data || []
}

/** Fleet card fill-up receipts of a claim and the Fuel Records fill-up each was checked with:
 * Map line id → { usage_id, usage_amount, usage_litres, usage_source } (usage_id null: not in Fuel Records yet);
 * null before migration 20270123. */
export async function claimLineChecks(claimId) {
  const { data, error } = await supabase.rpc('machinery_claim_line_checks', { p_claim: claimId })
  if (error) return null
  return new Map((data || []).map((r) => [r.line_id, r]))
}

// ── Fuel Manage admin / super admin: correct someone else's fleet card rows, match them with Fuel Records (migrations 20270215130000, 20270216120000) ──
const rpc = async (fn, args) => {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return data
}
/** Change date / litres / RM / receipt no. / remark of a fleet card fill-up row (any status); reason required. */
export const adminUpdateClaimLine = (lineId, { fill_date, litres, amount, receipt_no, remark }, reason) =>
  rpc('machinery_admin_update_claim_line', {
    p_line: lineId,
    p_fill_date: fill_date,
    p_litres: Number(litres),
    p_amount: Number(amount),
    p_receipt_no: receipt_no || null,
    p_remark: remark || null,
    p_reason: reason
  })
/** Fuel Records fill-ups that could be this row: not matched yet, its card or another card the claimant drives, ±3 days. */
export const adminLineCandidates = (lineId) => rpc('machinery_admin_line_candidates', { p_line: lineId }).then((d) => d || [])
export const adminMatchLine = (lineId, usageId, copyAmount, reason) =>
  rpc('machinery_admin_match_line', { p_line: lineId, p_usage: usageId, p_copy_amount: !!copyAmount, p_reason: reason || null })
export const adminUnmatchLine = (lineId, reason) => rpc('machinery_admin_unmatch_line', { p_line: lineId, p_reason: reason })
/** Fuel Records → Fix unmatched claims: the card's unmatched rows of the month, each with the likely fill-up (or usage null). */
export const adminUnmatchedSuggestions = (cardId, month) => rpc('machinery_admin_unmatched_suggestions', { p_card: cardId, p_month: month }).then((d) => d || [])
/** Match several rows in one go, taking the Fuel Records RM: pairs = [{ line_id, usage_id }]. */
export const adminMatchLines = (pairs) => rpc('machinery_admin_match_lines', { p_pairs: pairs, p_copy_amount: true })
/** What admins changed on a claim's rows (Fuel Manage admin of the company / super admin; [] for others or before the migration). */
export async function claimLineAudit(claimId) {
  const { data, error } = await supabase.from('machinery_claim_line_audit').select('*').eq('claim_id', claimId).order('changed_at')
  if (error) return []
  return data || []
}

/** Receipt numbers already on another claim of the company (duplicate check); [] before migration 20270130. */
export async function receiptDupes(companyId, receipts, claimId = null) {
  const list = [...new Set(receipts.map((r) => String(r || '').trim()).filter((r) => r.replace(/[^a-z0-9]/gi, '').length >= 4))]
  if (!list.length) return []
  const { data, error } = await supabase.rpc('machinery_claim_receipt_dupes', { p_company: companyId, p_receipts: list, p_claim: claimId })
  if (error) return []
  return data || []
}
/** A receipt number as compared for duplicates: no spaces, dashes or case. */
export const receiptKey = (r) => String(r || '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** Create a claim with its lines. Returns the new claim id. */
export async function createClaimWithLines(companyId, userId, header, lines) {
  const { data, error } = await supabase
    .from(DIESEL.claims)
    .insert({
      company_id: companyId,
      claimant_id: userId,
      submitted_on: header.submitted_on,
      fill_date: header.submitted_on,
      notes: header.notes || null,
      // saved as a draft first; submitted after its receipts are in (a claim with
      // nothing to pay back then becomes Recorded instead of Pending)
      status: 'draft',
      amount: 0
    })
    .select('id')
    .single()
  if (error) throw friendly(error)
  try {
    await replaceLines(data.id, lines)
    if (header.status !== 'draft') await setClaimStatus(data.id, 'pending')
  } catch (e) {
    await supabase.from(DIESEL.claims).delete().eq('id', data.id)
    throw e
  }
  return data.id
}

/** Update a pending / draft claim's header and replace its lines; header.status ('draft' / 'pending') changes it after. */
export async function updateClaimWithLines(claimId, header, lines) {
  // a Recorded claim (fleet card only) goes back to Draft to be edited; submitted again it needs approval
  if (header.from === 'recorded') await setClaimStatus(claimId, 'draft')
  const { error } = await supabase
    .from(DIESEL.claims)
    .update({ submitted_on: header.submitted_on, fill_date: header.submitted_on, notes: header.notes || null })
    .eq('id', claimId)
  if (error) throw friendly(error)
  // back to Draft first, then the rows (a submitted top-up claim's rows can only change as a draft)
  if (header.status === 'draft') await setClaimStatus(claimId, 'draft')
  await replaceLines(claimId, lines)
  if (header.status && header.status !== 'draft') await setClaimStatus(claimId, header.status)
  // a pending claim whose receipts changed: checked again (nothing to pay back → Recorded)
  else await supabase.from(DIESEL.claims).update({ status: 'pending' }).eq('id', claimId).eq('status', 'pending')
}

/** The payable part of a claim: cash receipts and fleet card reloads (what an approver looks at). */
export const payableLine = (l) => l.payment !== 'fleet_card' || l.line_kind === 'reload'

/** The claimant: submit a draft (→ Pending) or keep it as Draft. */
export async function setClaimStatus(claimId, status) {
  const { error } = await supabase.from(DIESEL.claims).update({ status }).eq('id', claimId)
  if (error && /status_check/.test(error.message || '')) throw new Error('Run the SQL 20261221 (repair claim drafts) to save drafts.')
  if (error) throw friendly(error)
}

/** The top-up request a claim was made from ({ id, request_no, card_id, amount }); null if it cannot be read. */
export async function getTopup(id) {
  if (!id) return null
  const { data } = await supabase.from('machinery_fleet_topup_requests').select('id, request_no, card_id, amount, status').eq('id', id).maybeSingle()
  return data || null
}

async function replaceLines(claimId, lines) {
  const { data: existing } = await supabase.from(LINES).select('id').eq('claim_id', claimId)
  const keep = new Set(lines.filter((l) => l.id).map((l) => l.id))
  const gone = (existing || []).filter((l) => !keep.has(l.id)).map((l) => l.id)
  if (gone.length) {
    const { error } = await supabase.from(LINES).delete().in('id', gone)
    if (error) throw friendly(error)
  }
  // Every row carries its own id: in one bulk upsert, rows without an id would be sent
  // as id: null (the columns are shared by all rows), so new rows get a uuid here.
  const rows = lines.map((l, i) => ({
    id: l.id || crypto.randomUUID(),
    claim_id: claimId,
    company_id: l.company_id,
    line_no: i + 1,
    fill_date: l.fill_date,
    // A reload has a card, no vehicle, no litres, and is always paid back (cash).
    line_kind: isReload(l) ? 'reload' : 'fill',
    card_id: isReload(l) ? l.card_id || null : null,
    vehicle_id: isReload(l) ? null : l.vehicle_id || null,
    litres: isReload(l) || l.litres === '' || l.litres == null ? null : round(l.litres, 3),
    // Fleet card (KPDN subsidised) fill: RM/L = amount ÷ litres (the database works it out the same way);
    // the printed pump price is kept apart, for reference only.
    unit_price: isReload(l)
      ? null
      : (l.payment || 'cash') === 'fleet_card'
        ? Number(l.litres) > 0 ? round(Number(l.amount || 0) / Number(l.litres), 3) : null
        : l.unit_price === '' || l.unit_price == null ? null : round(l.unit_price, 3),
    pump_price: !isReload(l) && (l.payment || 'cash') === 'fleet_card' && Number(l.pump_price) > 0 ? round(l.pump_price, 3) : null,
    amount: round(l.amount || 0, 2),
    payment: isReload(l) ? 'cash' : l.payment || 'cash',
    subsidised: !isReload(l) && (l.payment || 'cash') === 'fleet_card',
    receipt_no: l.receipt_no || null,
    station: l.station || null,
    odometer_km: l.odometer_km === '' || l.odometer_km == null ? null : Number(l.odometer_km),
    description: l.description || null,
    remark: l.remark || null,
    receipt_path: l.receipt_path || null,
    // more receipt files on the row (migration 20270213); only sent when the row has some, so older databases still save
    ...((l.more_receipts || []).length ? { more_receipts: l.more_receipts } : 'more_receipts' in l ? { more_receipts: [] } : {}),
    // Bill to company (migration 20261229); only sent when one is chosen, so older databases still save
    ...(l.bill_to_company_id ? { bill_to_company_id: l.bill_to_company_id } : 'bill_to_company_id' in l ? { bill_to_company_id: null } : {})
  }))
  if (!rows.length) return
  // Columns an older database may not have yet: saved without them (pump price = reference only)
  let send = rows
  let { error } = await supabase.from(LINES).upsert(send, { onConflict: 'id' })
  for (let i = 0; i < 3 && error && ['PGRST204', '42703'].includes(error.code); i++) {
    const msg = error.message || ''
    if (/bill_to/.test(msg)) {
      if (send.some((r) => r.bill_to_company_id)) throw new Error('Bill to company needs the SQL migration 20261229 in the database first.')
      send = send.map(({ bill_to_company_id, ...r }) => r) // eslint-disable-line no-unused-vars
    } else if (/pump_price/.test(msg)) send = send.map(({ pump_price, ...r }) => r) // eslint-disable-line no-unused-vars
    else if (/more_receipts/.test(msg)) {
      if (send.some((r) => r.more_receipts?.length)) throw new Error('More than one file on a row needs the SQL migration 20270213 in the database first.')
      send = send.map(({ more_receipts, ...r }) => r) // eslint-disable-line no-unused-vars
    } else break
    ;({ error } = await supabase.from(LINES).upsert(send, { onConflict: 'id' }))
  }
  if (error) throw friendly(error)
}

// ---- receipts (private bucket: <company>/<user>/<uuid>.<ext>) --------------------

/** Phone photos are shrunk to 1600px JPEG before upload; PDFs go as they are. */
export async function compressReceipt(file) {
  if (!file.type.startsWith('image/')) return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.82))
    return blob ? new File([blob], 'receipt.jpg', { type: 'image/jpeg' }) : file
  } catch {
    return file
  }
}

export async function uploadReceipt(companyId, userId, file) {
  const upload = await compressReceipt(file)
  if (upload.size > 10 * 1024 * 1024) throw new Error('The receipt file is too big (max 10 MB).')
  const ext =
    upload.type === 'application/pdf' ? 'pdf' : upload.type === 'image/png' ? 'png' : upload.type === 'image/webp' ? 'webp' : 'jpg'
  const path = `${companyId}/${userId}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from(DIESEL.bucket).upload(path, upload, { contentType: upload.type })
  if (error) throw new Error('Could not upload the receipt. Please try again.')
  return path
}

export function removeReceipt(path) {
  if (path) supabase.storage.from(DIESEL.bucket).remove([path]).catch(() => {})
}

/** Opens a receipt in a new tab with a 60-second signed link. */
/** Show a receipt in a floating window over the page (not a new tab). */
export async function openReceipt(path) {
  const { data, error } = await supabase.storage.from(DIESEL.bucket).createSignedUrl(path, 600)
  if (error || !data) throw new Error('Could not open the receipt.')
  viewFile({ url: data.signedUrl, name: 'Receipt', pdf: /\.pdf$/i.test(path) })
}
/** Show a payment document (payment slip, bank slip) in a floating window over the page. */
export async function openPaymentDoc(doc) {
  viewFile({ url: await paymentDocUrl(doc.path), name: doc.file_name || 'Payment document', pdf: /\.pdf$/i.test(doc.path || '') })
}

// ---- payment documents of a paid claim (bank slip etc.; migration 20261217) ----
const PAY_DOCS = 'machinery_claim_payment_docs'

/** Payment documents of these claims: { claimId: [{ id, path, file_name }] }; {} before the migration. */
export async function listPaymentDocs(claimIds) {
  if (!claimIds?.length) return {}
  const out = {}
  for (let i = 0; i < claimIds.length; i += 200) {
    const { data, error } = await supabase.from(PAY_DOCS).select('id, claim_id, path, file_name, created_at').in('claim_id', claimIds.slice(i, i + 200)).order('created_at')
    if (error) return out
    for (const d of data || []) (out[d.claim_id] ||= []).push(d)
  }
  return out
}

/** Accountant: attach one payment document to an approved / paid claim. */
export async function addPaymentDoc(claim, file) {
  const upload = file.type.startsWith('image/') ? await compressReceipt(file) : file
  if (upload.size > 10 * 1024 * 1024) throw new Error(`${file.name} is too big (max 10 MB).`)
  const ext = upload.type === 'application/pdf' ? 'pdf' : upload.type === 'image/png' ? 'png' : upload.type === 'image/webp' ? 'webp' : 'jpg'
  const path = `${claim.company_id}/${claim.id}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from(PAY_DOCS).upload(path, upload, { contentType: upload.type })
  if (error) throw new Error(/bucket|not found/i.test(error.message) ? 'Run the SQL migration 20261217 (payment documents) first.' : `Could not upload ${file.name}.`)
  const { data: me } = await supabase.auth.getUser()
  const { error: e2 } = await supabase.from(PAY_DOCS).insert({ claim_id: claim.id, company_id: claim.company_id, path, file_name: file.name.slice(0, 200), uploaded_by: me?.user?.id })
  if (e2) {
    supabase.storage.from(PAY_DOCS).remove([path]).catch(() => {})
    throw friendly(e2)
  }
}

/** Signed link (10 min) to a payment document. */
export async function paymentDocUrl(path) {
  const { data, error } = await supabase.storage.from(PAY_DOCS).createSignedUrl(path, 600)
  if (error || !data) throw new Error('Could not open the document.')
  return data.signedUrl
}

// ---- fuel usage records (fuel issued to machines from the company tank) --------
// ---- diesel tanks (Fuel Manage → System setting; migration 20270219) ----
// A company's tanks, each with the locations it gives diesel to. A diesel
// usage record says which tank it was issued from (tank_id).
const TANKS = 'machinery_diesel_tanks'
const TANKS_SQL = { '42P01': 'Diesel tanks are not set up yet. Run supabase/migrations/20270219120000_diesel_tanks.sql in Supabase.', PGRST205: 'Diesel tanks are not set up yet. Run supabase/migrations/20270219120000_diesel_tanks.sql in Supabase.' }

/** Every tank of a company (active and not), in their order; [] before the migration. */
export async function listTanks(companyId) {
  const { data, error } = await supabase.from(TANKS).select('*').eq('company_id', companyId).order('sort_order').order('name')
  if (error) {
    if (['42P01', 'PGRST205'].includes(error.code)) return []
    throw friendly(error)
  }
  return data || []
}

export async function saveTank(companyId, { id, ...fields }) {
  const row = {
    name: String(fields.name || '').trim(),
    capacity_l: fields.capacity_l === '' || fields.capacity_l == null ? null : Number(fields.capacity_l),
    location_ids: fields.location_ids || [],
    notes: String(fields.notes || '').trim() || null,
    is_active: fields.is_active !== false,
    sort_order: Number(fields.sort_order) || 0
  }
  // Size and tank chart (migration 20270220): only sent when the form has them.
  if ('chart' in fields) {
    const n = (v) => (v === '' || v == null || !(Number(v) > 0) ? null : Number(v))
    row.length_cm = n(fields.length_cm)
    row.diameter_cm = n(fields.diameter_cm)
    row.chart = (fields.chart || [])
      .filter((r) => r.h !== '' && r.h != null && Number.isFinite(Number(r.h)))
      .map((r) => ({ h: Number(r.h), v: r.v === '' || r.v == null || !Number.isFinite(Number(r.v)) ? null : Number(r.v) }))
      .sort((a, b) => a.h - b.h)
    const seen = new Set()
    for (const r of row.chart) {
      if (seen.has(r.h)) throw new Error(`The tank chart has the height ${r.h} cm twice.`)
      seen.add(r.h)
    }
  }
  if (!row.name) throw new Error('Give the tank a name.')
  const q = id ? supabase.from(TANKS).update(row).eq('id', id) : supabase.from(TANKS).insert({ company_id: companyId, ...row })
  const { error } = await q
  if (error) {
    if (/length_cm|diameter_cm|chart/.test(error.message || '') && ['PGRST204', '42703'].includes(error.code)) throw new Error('The tank chart is not set up yet. Run supabase/migrations/20270220120000_diesel_tank_chart.sql in Supabase.')
    throw friendly(error, { ...TANKS_SQL, 23505: 'There is already a tank with this name.' })
  }
}

export async function deleteTank(id) {
  const { error } = await supabase.from(TANKS).delete().eq('id', id)
  if (error) throw friendly(error, TANKS_SQL)
}

/**
 * Litres in a lying cylinder tank (length and diameter in cm) with diesel
 * `h` cm deep:  V = L · ( r² · acos((r − h) / r) − (r − h) · √(2rh − h²) ),
 * cm³ → litres. Null when a size is missing or h is not 0 … diameter.
 */
export function tankLitres(lengthCm, diameterCm, h) {
  const L = Number(lengthCm)
  const r = Number(diameterCm) / 2
  h = Number(h)
  if (!(L > 0) || !(r > 0) || !Number.isFinite(h) || h < 0 || h > 2 * r) return null
  const cm3 = L * (r * r * Math.acos((r - h) / r) - (r - h) * Math.sqrt(Math.max(0, 2 * r * h - h * h)))
  return cm3 / 1000
}

/**
 * The active tanks that give diesel to a location (all active tanks when no
 * location is given). A tank with no location ticked gives diesel to the
 * whole company (companies with no locations).
 */
export const tanksFor = (tanks, locationId) =>
  tanks.filter((t) => t.is_active !== false && (!locationId || !(t.location_ids || []).length || t.location_ids.includes(locationId)))

const FUEL_RECORDS = 'machinery_fuel_records'
const RECORDS_SQL = { '42P01': 'Database not up to date. Run the SQL migration …fuel_usage_records.sql in Supabase.', PGRST205: 'Database not up to date. Run the SQL migration …fuel_usage_records.sql in Supabase.' }

export async function listFuelRecords(companyId) {
  const { data, error } = await supabase
    .from(FUEL_RECORDS)
    .select('*')
    .eq('company_id', companyId)
    .order('record_date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(10000)
  if (error) throw friendly(error, RECORDS_SQL)
  return data || []
}

export async function saveFuelRecord(companyId, { id, ...fields }) {
  const q = id ? supabase.from(FUEL_RECORDS).update(fields).eq('id', id) : supabase.from(FUEL_RECORDS).insert({ company_id: companyId, ...fields })
  const { error } = await q
  if (error) throw friendly(error, RECORDS_SQL)
}

export async function deleteFuelRecord(id) {
  const { error } = await supabase.from(FUEL_RECORDS).delete().eq('id', id)
  if (error) throw friendly(error, RECORDS_SQL)
}

// Diesel price per litre by date (company tank): RM of a record = litres x the price in force on its date.
// ---- fuel limit (Litre / month) of each person, with its history (migration 20270110) ----
/** Every limit change of a company: [{ user_id, from_month 'YYYY-MM-01', litres | null }]; [] before the migration. */
export async function listFuelLimits(companyId) {
  const { data, error } = await supabase.from('machinery_fuel_limits').select('user_id, from_month, litres').eq('company_id', companyId).order('from_month')
  if (error) return []
  return data || []
}
/** The limit in force in a month ('YYYY-MM'): the newest change dated on or before it (null = no limit). rows: oldest first. */
export function fuelLimitOn(rows, userId, month) {
  let out = null
  for (const r of rows) if (r.user_id === userId && String(r.from_month).slice(0, 7) <= month) out = r.litres == null ? null : Number(r.litres)
  return out
}

// ---- Reports → Fleet Card Vehicle: saved driver combinations of the signed-in person (migration 20270316) ----
// Before the migration is run they are kept in this browser instead.
const REPORT_SETS = 'machinery_fuel_report_sets'
const REPORT_SETS_LOCAL = 'fuel.report.sets'
const noTable = (e) => ['42P01', 'PGRST205', 'PGRST202'].includes(e?.code) || /does not exist|schema cache/i.test(e?.message || '')
const localSets = () => {
  try {
    return JSON.parse(localStorage.getItem(REPORT_SETS_LOCAL) || '[]')
  } catch {
    return []
  }
}
const keepLocal = (list) => {
  try {
    localStorage.setItem(REPORT_SETS_LOCAL, JSON.stringify(list))
  } catch {
    /* ignore */
  }
}
/** { sets: [{ id, name, drivers, sort }], local: true when kept in this browser (migration not run) } */
export async function listReportSets() {
  if (!supabase) return { sets: localSets(), local: true }
  const { data, error } = await supabase.from(REPORT_SETS).select('id, name, drivers, sort, created_at').order('sort').order('created_at')
  if (error) {
    if (noTable(error)) return { sets: localSets(), local: true }
    throw error
  }
  return { sets: data || [], local: false }
}
/** Save a combination (new when it has no id); returns it. */
export async function saveReportSet(set, local) {
  const row = { name: String(set.name || '').trim() || 'Combination', drivers: set.drivers || [], sort: set.sort ?? 0 }
  if (local) {
    const list = localSets()
    const out = { ...row, id: set.id || `local-${Date.now()}` }
    keepLocal(set.id ? list.map((x) => (x.id === set.id ? out : x)) : [...list, out])
    return out
  }
  const q = set.id
    ? supabase.from(REPORT_SETS).update({ ...row, updated_at: new Date().toISOString() }).eq('id', set.id)
    : supabase.from(REPORT_SETS).insert(row)
  const { data, error } = await q.select('id, name, drivers, sort').single()
  if (error) throw error
  return data
}
export async function deleteReportSet(id, local) {
  if (local) return keepLocal(localSets().filter((x) => x.id !== id))
  const { error } = await supabase.from(REPORT_SETS).delete().eq('id', id)
  if (error) throw error
}

const DIESEL_PRICES = 'machinery_diesel_prices'
/** Prices of a company, newest first ([] before the fuel_usage_merge migration). */
export async function listDieselPrices(companyId) {
  const { data, error } = await supabase.from(DIESEL_PRICES).select('*').eq('company_id', companyId).order('effective_from', { ascending: false })
  if (error) {
    if (['42P01', 'PGRST205'].includes(error.code)) return []
    throw friendly(error)
  }
  return data || []
}
export async function saveDieselPrice(companyId, { effective_from, price }) {
  const { error } = await supabase.from(DIESEL_PRICES).upsert({ company_id: companyId, effective_from, price }, { onConflict: 'company_id,effective_from' })
  if (error) throw friendly(error, { '42P01': 'Database not up to date. Run the SQL migration …fuel_usage_merge.sql in Supabase.', PGRST205: 'Database not up to date. Run the SQL migration …fuel_usage_merge.sql in Supabase.' })
}
export async function deleteDieselPrice(id) {
  const { error } = await supabase.from(DIESEL_PRICES).delete().eq('id', id)
  if (error) throw friendly(error)
}
/** The price in force on a date: the newest one dated on or before it (prices newest first), else null. */
export const dieselPriceOn = (prices, date) => {
  const p = prices.find((x) => x.effective_from <= date)
  return p ? Number(p.price) : null
}

// Meter photos taken in the mobile view: private bucket, <company>/<user>/<uuid>.jpg
const RECORD_PHOTOS = 'machinery_fuel_record_photos'
export async function uploadRecordPhoto(companyId, userId, file) {
  const upload = await compressReceipt(file)
  if (!upload.type.startsWith('image/')) throw new Error('Please take a photo.')
  if (upload.size > 10 * 1024 * 1024) throw new Error('The photo is too big (max 10 MB).')
  const ext = upload.type === 'image/png' ? 'png' : upload.type === 'image/webp' ? 'webp' : 'jpg'
  const path = `${companyId}/${userId}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from(RECORD_PHOTOS).upload(path, upload, { contentType: upload.type })
  if (error) throw new Error('Could not upload the photo. Please try again.')
  return path
}
export function removeRecordPhoto(path) {
  if (path) supabase.storage.from(RECORD_PHOTOS).remove([path]).catch(() => {})
}
/** The photos of a fuel record, in order: QR label, Before (meter at 0000), After (the litres). */
export const recordPhotos = (r) =>
  [
    [r.qr_photo_path, 'Machine (plate / label)'],
    [r.zero_photo_path, 'Before (meter at 0000)'],
    [r.photo_path, 'After (litres)']
  ]
    .filter(([path]) => path)
    .map(([path, label]) => ({ path, label }))
/** Map of path → short-lived link for record photos. */
export async function signRecordPhotos(paths, seconds = 600) {
  const unique = [...new Set(paths.filter(Boolean))]
  if (!unique.length) return {}
  const { data, error } = await supabase.storage.from(RECORD_PHOTOS).createSignedUrls(unique, seconds)
  if (error) throw new Error('Could not open the photos.')
  const map = {}
  for (const row of data || []) if (row.signedUrl) map[row.path] = row.signedUrl
  return map
}
export async function openRecordPhoto(path) {
  const { data, error } = await supabase.storage.from(RECORD_PHOTOS).createSignedUrl(path, 600)
  if (error || !data) throw new Error('Could not open the photo.')
  viewFile({ url: data.signedUrl, name: 'Photo', pdf: /\.pdf$/i.test(path) })
}

/** Meter unit of a machine: hours for machines served per hour, else km. */
export const meterUnit = (m) => (/hour/i.test(m?.service_unit || '') ? 'h' : 'km')

// ---- fleet cards ---------------------------------------------------------------

export async function listCardData(companyId, from) {
  const usageQ = supabase.from(DIESEL.usage).select('*').eq('company_id', companyId).order('fill_date', { ascending: false })
  const reloadQ = supabase.from(DIESEL.reloads).select('*').eq('company_id', companyId).order('reload_date', { ascending: false })
  const [cards, usage, reloads] = await Promise.all([
    supabase.from(DIESEL.cards).select('*').eq('company_id', companyId).order('card_no').then(check),
    (from ? usageQ.gte('fill_date', from) : usageQ).limit(5000).then(check),
    (from ? reloadQ.gte('reload_date', from) : reloadQ).limit(5000).then(check)
  ])
  return { cards, usage, reloads }
}

// Fleet card application check list. Each item is kept in the card's
// `checklist` json as { done, date, note } under its key.
export const CARD_CHECKLIST = [
  { group: 'Company', key: 'vehicle_sticker', label: 'Vehicle sticker' },
  { group: 'Company', key: 'puspakom', label: 'Puspakom test' },
  { group: 'Company', key: 'insurance', label: 'Convert of insurance' },
  { group: 'Company', key: 'road_tax', label: 'Renew road tax' },
  { group: 'Company', key: 'subsidy_apply', label: 'Subsidy application' },
  { group: 'Company', key: 'subsidy_awarded', label: 'Awarded subsidy' },
  { group: 'Company', key: 'card_apply', label: 'Apply fleet card (subsidy linked to fleet card)' },
  { group: 'Company', key: 'card_tested', label: 'Tested fleet card' },
  { group: 'Driver', key: 'medical', label: 'Medical check' },
  { group: 'Driver', key: 'gdl', label: 'GDL course' }
]
export const checklistDone = (card) => CARD_CHECKLIST.filter((i) => card?.checklist?.[i.key]?.done).length
// Diesel subsidy application (KPDN): a card being applied for, and whether every step is done
export const isSubsidyApp = (card) => Boolean(card?.kpdn_apply) || card?.status === 'application'
export const subsidyComplete = (card) => checklistDone(card) === CARD_CHECKLIST.length && Boolean(card?.licence_expiry)
/** The first step not done yet (null when all are done). */
export const subsidyNextStep = (card) => CARD_CHECKLIST.find((i) => !card?.checklist?.[i.key]?.done) || (card?.licence_expiry ? null : { key: 'licence', label: 'Licence expiry date' })

export async function getCard(id) {
  const { data, error } = await supabase.from(DIESEL.cards).select('*').eq('id', id).maybeSingle()
  if (error) throw friendly(error)
  return data
}

export async function saveCard(companyId, { id, ...fields }) {
  const run = (f) =>
    (id ? supabase.from(DIESEL.cards).update(f).eq('id', id) : supabase.from(DIESEL.cards).insert({ company_id: companyId, ...f }))
      .select('id')
      .single()
  let { data, error } = await run(fields)
  // Before migration 20261127 (shared drivers, Inactive) the card has one driver only.
  if (error && 'driver_ids' in fields && /driver_ids/.test(error.message || '')) {
    const { driver_ids, ...rest } = fields
    ;({ data, error } = await run(rest))
  }
  if (error && fields.status === 'inactive' && /status_check/.test(error.message || ''))
    throw new Error('Run the Fuel SQL migration 20261127 (fleet card drivers) to use Inactive.')
  if (error) throw friendly(error, { '23505': 'A card with this number already exists.' })
  return data?.id || id
}
export async function deleteCard(id) {
  const { error } = await supabase.from(DIESEL.cards).delete().eq('id', id)
  if (error) throw friendly(error, { '23503': 'This card has fill-ups or reloads recorded, so it cannot be deleted. Set it to Inactive instead (Edit in Fleet card details).' })
}

// ---- automatic top-up requests (migration 20261220) ------------------------------
/** Procurement: switch a card's automatic top-up request on / off with its amounts and the
 * requestor (the Procurement person the requests are sent as; migration 20261228). */
export async function setAutoTopup(cardId, on, min, max, requester, amount) {
  const num = (v) => (v === '' || v == null ? null : round(v, 2))
  const args = { p_card: cardId, p_on: on, p_min: num(min), p_max: num(max), p_requester: requester || null, p_amount: num(amount) }
  const { error } = await supabase.rpc('machinery_set_auto_topup', args)
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) throw new Error('Run the SQL migrations 20261229 (card min / max balance) and 20261230 (top-up amount) first.')
    throw friendly(error)
  }
}
/** The Procurement people of a company (user ids); null before migration 20261228. */
export async function procurementPeople(companyId) {
  const { data, error } = await supabase.rpc('machinery_procurement_people', { p_company: companyId })
  return error ? null : (data || []).map((r) => r.user_id)
}
/** Why a card's automatic top-up request was / was not sent: { balance, card_status, waiting }; null before migration 20261226. */
export async function autoTopupStatus(cardId) {
  const { data, error } = await supabase.rpc('machinery_auto_topup_status', { p_card: cardId })
  return error ? null : data
}
/** Check the cards of a company and send the automatic top-up requests that are due (quietly). */
export function autoTopupCheck(companyId) {
  return supabase.rpc('machinery_auto_topup_check', { p_company: companyId }).then(({ data }) => data || 0, () => 0)
}

// ---- fleet card top-up requests ----------------------------------------------
// Request (Pending) → an approver of the requester approves / rejects → the
// approved request is printed for the office → Topped up → the reload is
// claimed on a fuel claim. See migration 20261206120000_fleet_card_topup_requests.sql.
export const TOPUPS = 'machinery_fleet_topup_requests'
export const TOPUP_STATUS = {
  pending: { label: 'Pending for approval', color: 'amber' },
  approved: { label: 'Pending for reimbursement', color: 'green' },
  rejected: { label: 'Rejected', color: 'red' },
  cancelled: { label: 'Cancelled', color: 'slate' },
  topped_up: { label: 'Topped up', color: 'blue' }
}
export const topupNo = (r) => `TU-${String(r.request_no ?? '').padStart(4, '0')}`

/** One fleet card's usage in a month ('YYYY-MM'), claimed or not; null before migration 20261211 or without access. */
export async function cardMonthUsage(companyId, cardId, month) {
  const { data, error } = await supabase.rpc('machinery_card_month_usage', { p_company: companyId, p_card: cardId, p_month: month })
  if (error) return null
  return data
}

/** Fuel Manage main page: the fleet cards the signed-in person drives, with this month's quota / use and the latest purchases; null before migration 20261210. */
/** My fleet cards of every company (with company_id / company_name); null before migration 20270126. */
export async function myFleetCardsAll() {
  const { data, error } = await supabase.rpc('machinery_my_fleet_cards_all')
  if (error) return null
  return data || []
}
/** My fleet card fill-ups (Fuel Records, me as the driver) by month, of every company:
 * [{ month 'YYYY-MM', card_id, card_no, company_id, company_name, fills }]; null before migration 20270131. */
export async function myCardFillMonths() {
  const { data, error } = await supabase.rpc('machinery_my_card_fill_months')
  if (error) return null
  return data || []
}
export async function myFleetCards(companyId) {
  const { data, error } = await supabase.rpc('machinery_my_fleet_cards', { p_company: companyId })
  if (error) return null
  return data || []
}

/** Fuel Manage main page, for a Fuel Manage admin / super admin: every fleet card of the company with this
 * month's quota, use and latest purchases; null for everybody else, or before migration 20270115. */
export async function fleetCardsOverview(companyId) {
  const { data, error } = await supabase.rpc('machinery_fleet_cards_overview', { p_company: companyId })
  if (error) return null
  return data || null
}

/** Fuel Manage task bar: reminders worked out in the database ({ unclaimed_fills }); {} before migration 20261216. */
export async function myFuelTasks(companyId) {
  const { data, error } = await supabase.rpc('machinery_my_fuel_tasks', { p_company: companyId })
  if (error) return {}
  return data || {}
}

/** The top-up requests the signed-in user may see (own, as approver, card managers); null before the migration. */
export async function listTopups(companyId) {
  const { data, error } = await supabase.from(TOPUPS).select('*').eq('company_id', companyId).order('requested_at', { ascending: false }).limit(500)
  if (error) {
    if (['42P01', 'PGRST205'].includes(error.code)) return null
    throw friendly(error)
  }
  return data || []
}
export async function requestTopup(companyId, { card_id, amount, needed_by, reason }) {
  const { error } = await supabase
    .from(TOPUPS)
    .insert({ company_id: companyId, card_id, amount: round(amount, 2), needed_by: needed_by || null, reason: reason?.trim() || null })
  if (error) throw friendly(error)
}
export async function decideTopup(id, approve, note) {
  const { error } = await supabase.rpc('machinery_topup_decide', { p_id: id, p_approve: approve, p_note: note || null })
  if (error && /status_check/.test(error.message || '')) throw new Error('The database does not accept Draft claims yet: run the SQL 20261221 (repair claim drafts), then approve again.')
  if (error) throw friendly(error)
}
/** Undo an approve / reject of a top-up request (back to Pending; an unsubmitted top-up claim is removed). */
export async function undoTopup(id) {
  const { error } = await supabase.rpc('machinery_topup_undo', { p_id: id })
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) throw new Error('Run the SQL migration 20261225 (top-up undo) first.')
    throw friendly(error)
  }
}
export async function cancelTopup(id) {
  const { error } = await supabase.rpc('machinery_topup_cancel', { p_id: id })
  if (error) throw friendly(error)
}
export async function topupDone(id, date) {
  const { error } = await supabase.rpc('machinery_topup_done', { p_id: id, p_date: date || null })
  if (error) throw friendly(error)
}

/** Everything the printed top-up request shows (the request + names, card no., vehicle); null before migration 20270113 or without access. */
export async function topupPrintInfo(id) {
  const { data, error } = await supabase.rpc('machinery_topup_print', { p_id: id })
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) throw new Error('Run the SQL migration 20270113 (top-up payment slip) first.')
    throw friendly(error)
  }
  return data || null
}
/** Accounts: the reload receipt of a top-up claim is not right → back to the requester (Draft) with the reason. */
export async function sendBackTopupClaim(claimId, note) {
  const { error } = await supabase.rpc('machinery_topup_claim_send_back', { p_claim: claimId, p_note: note })
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) throw new Error('Run the SQL migration 20270113 (top-up payment slip) first.')
    throw friendly(error)
  }
  notifyClaim(claimId)
}
/** A super admin approving their own claim before the database allows it: say which SQL is missing. */
export const ownClaimHint = (message, isSuperAdmin) =>
  isSuperAdmin && /your own claim/i.test(message || '') ? `${message} Run the SQL migration 20270123 (a super admin may approve their own claim) first.` : message

/** The steps of a claim with who did each and when (the status bar on View claim); null before migration 20270120. */
export async function claimTimeline(claimId) {
  const { data, error } = await supabase.rpc('machinery_claim_timeline', { p_claim: claimId })
  if (error) return null
  return data || null
}
/** The requester: cancel a top-up that is still waiting for its reload receipt (it stays in the lists as Cancelled). */
export async function cancelTopupClaim(claimId, reason) {
  const { error } = await supabase.rpc('machinery_topup_claim_cancel', { p_claim: claimId, p_reason: reason || null })
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) throw new Error('Run the SQL migration 20270118 (cancel a top-up claim) first.')
    throw friendly(error)
  }
}
/**
 * Cancel a claim, with a reason: it stays in the lists as Cancelled and counts nowhere
 * (migration 20270201). A Recorded / Approved / Paid claim is never deleted.
 */
export async function cancelClaim(claimId, reason) {
  const { error } = await supabase.rpc('machinery_claim_cancel', { p_claim: claimId, p_reason: reason })
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) throw new Error('Run the SQL migration 20270201 (cancel a claim with a reason) first.')
    throw friendly(error)
  }
}
/**
 * May this person delete the claim? Only a draft / pending claim that was never recorded
 * (the claimant, with the Delete right); a super admin also a recorded or rejected one.
 * Approved, paid, cancelled and top-up claims are deleted by nobody.
 */
export function claimDeletable(c, { userId, isSuperAdmin, canDelete, hasDocs }) {
  if (!c || c.topup_request_id || c.cancelled_at || ['approved', 'paid'].includes(c.status)) return false
  if (isSuperAdmin) return true
  return !hasDocs && ['pending', 'draft'].includes(c.status) && !c.resubmitted && c.claimant_id === userId && Boolean(canDelete)
}
/**
 * May this person cancel the claim? { can, off: why not (for the greyed button) }.
 * The claimant: their own claim until Accounts paid it. Accounts (pay): an approved / paid
 * claim of somebody else. A super admin: any. A top-up claim: while it waits for its receipt.
 */
export function claimCancellable(c, { userId, isSuperAdmin, pay, hasDocs }) {
  const no = (off) => ({ can: false, off })
  if (!c) return no('')
  if (c.cancelled_at) return no('Already cancelled')
  const own = c.claimant_id === userId
  if (c.topup_request_id) {
    if (c.status === 'paid') return no('Completed: it can no longer be cancelled')
    if (c.status === 'approved') return no('Receipt submitted: Accounts are checking it')
    if (hasDocs) return no('Accounts attached the payment slip: it can no longer be cancelled')
    return c.status === 'draft' && (own || isSuperAdmin) ? { can: true, off: '' } : no('Only the requester can cancel this top-up')
  }
  if (c.status === 'rejected') return no('Rejected: nothing to cancel')
  if (c.status === 'draft' && !c.resubmitted) return no('A draft is deleted, not cancelled')
  if (isSuperAdmin) return { can: true, off: '' }
  const paid = c.status === 'paid' || hasDocs
  if (own) return paid ? no('Already paid: ask Accounts to cancel it') : { can: true, off: '' }
  if (pay && ['approved', 'paid'].includes(c.status)) return { can: true, off: '' }
  return no('Only the claimant can cancel this claim')
}
/**
 * Where a fleet card top-up claim stands, for its status badge (null for an ordinary claim):
 *   Top-up approved              the request is approved; Accounts have not paid yet
 *   Paid, pending receipt        Accounts attached the payment slip (hasVoucher)
 *   Receipt pending verification the requester attached the reload receipt and submitted
 *   Completed                    Accounts checked the receipt and marked it paid
 */
export function topupStage(c, hasVoucher) {
  if (!c?.topup_request_id) return null
  if (c.cancelled_at) return { key: 'cancelled', label: 'Cancelled', color: 'slate' }
  if (c.status === 'draft') return hasVoucher ? { key: 'paid_out', label: 'Paid, pending receipt', color: 'amber' } : { key: 'approved', label: 'Top-up approved', color: 'blue' }
  if (c.status === 'approved') return { key: 'verify', label: 'Receipt pending verification', color: 'violet' }
  if (c.status === 'paid') return { key: 'done', label: 'Completed', color: 'green' }
  return null
}
/** A cancelled top-up claim (kept in the lists; it counts nowhere, like a rejected claim). */
export const isCancelled = (c) => Boolean(c?.cancelled_at)
/** A top-up claim still waiting for its reload receipt (a draft made when the top-up request was approved). */
export const isTopupDraft = (c) => Boolean(c?.topup_request_id) && c.status === 'draft'

export async function addReload(companyId, row) {
  const { error } = await supabase.from(DIESEL.reloads).insert({ company_id: companyId, ...row })
  if (error) throw friendly(error)
}

/** Change a fill-up added by hand (litres, RM). */
export async function updateUsage(id, patch) {
  const { error } = await supabase.from(DIESEL.usage).update(patch).eq('id', id)
  if (error) throw friendly(error)
}

export async function addUsage(companyId, row) {
  const { error } = await supabase.from(DIESEL.usage).insert({ company_id: companyId, ...row })
  if (error) throw friendly(error)
}

export async function deleteCardRecord(kind, id) {
  const { error } = await supabase.from(kind === 'reload' ? DIESEL.reloads : DIESEL.usage).delete().eq('id', id)
  if (error) throw friendly(error)
}

// ---- name-only fleet card drivers (no account yet; migration 20270107) ----------

const NAMED = 'machinery_card_named_drivers'
const needNamed = (error) => (['42P01', 'PGRST205'].includes(error?.code) ? new Error('Run the Fuel SQL migration 20270107 (name-only drivers) first.') : friendly(error))

/** The card's name-only drivers [{ id, name, phone }]; [] before migration 20270107. */
export async function listNamedDrivers(cardId) {
  const { data, error } = await supabase.from(NAMED).select('id, name, phone, created_at').eq('card_id', cardId).order('created_at')
  if (error) return []
  return data || []
}
/** The name-only drivers of every card of a company (Fleet Card Manage: the driver list under each card). */
export async function listCompanyNamedDrivers(companyId) {
  const { data, error } = await supabase.from(NAMED).select('id, card_id, name').eq('company_id', companyId).order('created_at')
  if (error) return []
  return data || []
}
/**
 * Consolidate (Fleet Card Manage, Diesel subsidy application): the OTHER companies of this company's
 * business (active, with Fuel Manage) where the signed-in person may see fleet cards (or, for the
 * report's Fleet Card Vehicle tab, the sections passed). A company the person has no such access
 * in is left out. [] while it is being checked.
 */
export function useCardSisters(company, companies, sections = ['cards']) {
  const all = (companies || []).filter(
    (c) => c.id !== company.id && c.is_active !== false && c.diesel_enabled && (c.business_ids || []).some((b) => (company.business_ids || []).includes(b))
  )
  const key = `${all.map((c) => c.id).join(',')}|${sections.join(',')}`
  const [allowed, setAllowed] = useState(null) // ids the person has access to; null while checking
  useEffect(() => {
    let live = true
    setAllowed(null)
    if (!all.length) return undefined
    const can = (c, section) =>
      supabase
        .rpc('machinery_can', { p_company: c.id, p_section: section, p_action: 'view' })
        // the check itself cannot be made: keep the company (its data is still protected in the database)
        .then(({ data, error }) => (error ? true : Boolean(data)), () => true)
    // a company counts when the person may view any one of the sections there
    Promise.all(all.map((c) => Promise.all(sections.map((sec) => can(c, sec))).then((r) => r.some(Boolean)))).then(
      (ok) => live && setAllowed(new Set(all.filter((_, i) => ok[i]).map((c) => c.id)))
    )
    return () => {
      live = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return allowed ? all.filter((c) => allowed.has(c.id)) : []
}

// ---- estimated monthly usage of each driver (Fleet Card Manage; migration 20270127) ----
// A planning figure: litres a month, kept per driver of the company (key = the user's id, or
// 'named:<id>' for a name-only driver), so it goes with the driver when they change card.
const ESTIMATES = 'machinery_fuel_estimates'
/** { driver key: litres } of a company; null before the migration (the boxes are then not shown). */
export async function listFuelEstimates(companyId) {
  const { data, error } = await supabase.from(ESTIMATES).select('driver_key, litres').eq('company_id', companyId)
  if (error) return ['42P01', 'PGRST205'].includes(error.code) ? null : {}
  return Object.fromEntries((data || []).map((r) => [r.driver_key, Number(r.litres)]))
}
/** Litres each driver really used on this company's fleet cards in a month ('YYYY-MM'): { driver key: litres };
 * null before migration 20270128 or without access. */
export async function driverMonthLitres(companyId, month) {
  const { data, error } = await supabase.rpc('machinery_driver_month_litres', { p_company: companyId, p_month: month })
  if (error) return null
  return data || null
}
/** Save a driver's estimate (litres a month); null / '' takes it away. */
export async function saveFuelEstimate(companyId, driverKey, litres) {
  const n = litres === '' || litres == null ? null : Number(litres)
  const q =
    n == null || !(n >= 0)
      ? supabase.from(ESTIMATES).delete().eq('company_id', companyId).eq('driver_key', driverKey)
      : supabase.from(ESTIMATES).upsert({ company_id: companyId, driver_key: driverKey, litres: round(n, 3) }, { onConflict: 'company_id,driver_key' })
  const { error } = await q
  if (error) throw friendly(error)
}

/** Move a driver from one fleet card to another (drag and drop in Fleet Card Manage). */
export async function moveCardDriver(companyId, from, to, userId) {
  const fromIds = (from.driver_ids || []).filter((x) => x !== userId)
  const toIds = (to.driver_ids || []).includes(userId) ? to.driver_ids : [...(to.driver_ids || []), userId]
  // the main driver (optional) stays; a main driver who moves away leaves the card with none
  await saveCard(companyId, { id: to.id, driver_ids: toIds, driver_id: to.driver_id || null })
  await saveCard(companyId, { id: from.id, driver_ids: fromIds, driver_id: from.driver_id && from.driver_id !== userId ? from.driver_id : null })
}
export async function addNamedDriver(companyId, cardId, { name, phone }) {
  const { error } = await supabase.from(NAMED).insert({ company_id: companyId, card_id: cardId, name: name.trim(), phone: phone?.trim() || null })
  if (error) throw needNamed(error)
}
export async function deleteNamedDriver(id) {
  const { error } = await supabase.from(NAMED).delete().eq('id', id)
  if (error) throw needNamed(error)
}
/** Move a name-only driver's fill-ups to a user (and match them with the user's claims); returns how many moved. */
export async function linkNamedDriver(id, userId) {
  const { data, error } = await supabase.rpc('machinery_link_named_driver', { p_named: id, p_user: userId })
  if (error) throw needNamed(error)
  return data || 0
}

// ---- helpers -------------------------------------------------------------------

function check({ data, error }) {
  if (error) throw friendly(error)
  return data || []
}

function friendly(error, custom = {}) {
  if (custom[error?.code]) return new Error(custom[error.code])
  if (error?.code === '23505') return new Error('That value is already used.')
  if (error?.code === '42501' || error?.code === '23514') return new Error(error.message || 'You do not have access to do this.')
  if (['42P01', 'PGRST205', '42703', 'PGRST204', 'PGRST202', '42883'].includes(error?.code)) {
    return new Error('Database not up to date. Run the Fuel SQL migrations (…diesel.sql, …vehicles_into_machines.sql, …fuel_claims_intranet_sync.sql) in Supabase.')
  }
  return error instanceof Error ? error : new Error(error?.message || 'Could not save. Please try again.')
}

// ---- fleet card statement (Setel) import ----------------------------------

/** Statement rows (normalized, see supabase/functions/_shared/statement.js) → saved on the cards of this company. */
export async function importStatement(companyId, rows) {
  const { data, error } = await supabase.rpc('machinery_import_card_transactions', { p_rows: rows, p_source: 'setel', p_company: companyId })
  if (error) throw friendly(error)
  return data
}

/** The latest statement imports that touched this company (AI agent or upload); null before migration 20261212. */
export async function lastImports(companyId, limit = 5) {
  const { data, error } = await supabase
    .from('machinery_card_imports')
    .select('*')
    .contains('company_ids', [companyId])
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) return null
  return data
}

// ---- fleet card web login password (locked table, migration 20261213) ------

/** The password, for the Procurement role only (the database refuses anyone else). */
export async function cardPassword(cardId) {
  const { data, error } = await supabase.rpc('machinery_card_password', { p_card: cardId })
  if (error) throw friendly(error)
  return data || ''
}

/** Set ('' clears) the password; whoever may edit the card. */
export async function setCardPassword(cardId, password) {
  const { error } = await supabase.rpc('machinery_set_card_password', { p_card: cardId, p_password: password })
  if (error) throw friendly(error)
}

/**
 * Fleet card station records (Fuel Records, from the card statement) of a company between two
 * days, to check a claim row against. [] when the person may not read them or none are in yet.
 */
export async function fleetRecordsBetween(companyId, from, to) {
  if (!companyId || !from || !to) return []
  const { data, error } = await supabase.from(DIESEL.usage).select('id, card_id, fill_date, litres, amount, receipt_no, driver_id, named_driver_id, claim_line_id').eq('company_id', companyId).gte('fill_date', from).lte('fill_date', to).limit(2000)
  return error ? [] : data || []
}

// ---- a claim for another person (User Access → Fuel Claims → Submit claims for another person) ------------------------------
/** A new claim the admin made becomes `userId`'s claim; submitted when `submit`, else their draft. */
export async function handOverClaim(claimId, userId, submit) {
  const { error } = await supabase.rpc('machinery_claim_hand_over', { p_claim: claimId, p_user: userId, p_submit: submit })
  if (error) throw ['PGRST202', '42883'].includes(error.code) ? new Error('Database not up to date. Run 20270314120000_claim_for_others_user_access.sql in Supabase.') : friendly(error)
}

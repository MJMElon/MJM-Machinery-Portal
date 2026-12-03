// Supabase Edge Function: the door MANTAP (the worker mobile app,
// github.com/MJMElon/Mantap) uses to record into CMMS 2.
//
// MANTAP shows the phone screens (Diesel Usage Record, Machine Service &
// Maintenance); the records are kept here. A MANTAP worker has no login in
// this project, so the browser never talks to the database: it calls this
// function with the worker's MANTAP sign-in token. The function
//   1. asks MANTAP who that is (its mantap-identity function): the person,
//      their companies / estates and what they may use;
//   2. works out which CMMS 2 companies that means;
//   3. does one of a short list of things with the service role.
// Nothing else of CMMS 2 is reachable this way.
//
// Body: { action, token, ... }
//   home          → { me, companies[], canFuel, canService }
//   fuel_open     { company_id }                    → { machines[], today[] }
//   fuel_save     { company_id, record }            → { ok }
//   service_open  { company_id }                    → { machines[], suppliers[], cases[] }
//   last_smu      { company_id, machine_id }        → { last: { smu, date } | null }
//   case_submit   { company_id, type, data }        → { case }
//   upload        { company_id, kind, content_type } → { bucket, path, token }  (a one-time upload link)
//   discard       { company_id, kind, paths[] }     → { ok }                   (files of a record that was not sent)
//
// Secrets (all optional; the defaults are MANTAP's public values):
//   MANTAP_SUPABASE_URL   MANTAP's Supabase project
//   MANTAP_ANON_KEY       its public (anon) key
//   MANTAP_ALLOWED_ORIGINS  sites whose pages may call this, comma separated
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
// Needs migration 20270131120000_mantap_worker.sql.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const env = (k: string) => (Deno.env.get(k) ?? '').trim()
const MANTAP_URL = env('MANTAP_SUPABASE_URL') || 'https://pxzvayptwpvuvlenmdwp.supabase.co'
const MANTAP_ANON = env('MANTAP_ANON_KEY') || 'sb_publishable_tKap42sXnzGzmVUoLAw4xQ__bkXq8l_'
const ORIGINS = (env('MANTAP_ALLOWED_ORIGINS') || 'https://mjmelon.github.io,http://localhost:5173,http://localhost:4173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)

const BUCKETS = {
  fuel: { id: 'machinery_fuel_record_photos', types: ['image/jpeg', 'image/png', 'image/webp'] },
  case: {
    id: 'machinery_case_files',
    types: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp'],
  },
} as const
type Kind = keyof typeof BUCKETS
const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/3gpp': '3gp',
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** An answer the phone shows to the worker as it is. */
class Refuse extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message)
  }
}

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? ''
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-application-name, x-region, x-supabase-api-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

// ---- who is calling (asked from MANTAP) ----------------------------------------

interface Who {
  /** 'worker' = a MANTAP worker account; 'staff' = an office person looking at the mobile app */
  kind: 'worker' | 'staff'
  /** the MANTAP account, e.g. ali@psms.app */
  user: string
  name: string
  estates: string[]
  /** companies by their MJM Intranet id */
  companies: { id: string; name: string }[]
  access: Record<string, unknown>
}

const seen = new Map<string, { at: number; who: Who }>()
const SEEN_MS = 60_000

async function identify(token: string): Promise<Who> {
  const hit = seen.get(token)
  if (hit && Date.now() - hit.at < SEEN_MS) return hit.who
  let res: Response
  try {
    res = await fetch(`${MANTAP_URL}/functions/v1/mantap-identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: MANTAP_ANON, Authorization: `Bearer ${token}` },
      body: '{}',
    })
  } catch {
    throw new Refuse('mantap_unreachable', 'Could not reach MANTAP to check your sign-in. Please try again.', 502)
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok || typeof body?.user !== 'string' || !body.user) {
    if (res.status === 404) throw new Refuse('mantap_not_ready', 'MANTAP is not set up for this yet (its mantap-identity function is missing).', 502)
    throw new Refuse('sign_in_again', 'Your sign-in has ended. Please sign in to MANTAP again.', 401)
  }
  const who: Who = {
    kind: body.kind === 'staff' ? 'staff' : 'worker',
    user: String(body.user).toLowerCase().slice(0, 200),
    name: String(body.name || body.user).slice(0, 120),
    estates: Array.isArray(body.estates) ? body.estates.map(String) : [],
    companies: Array.isArray(body.companies)
      ? body.companies.filter((c: unknown) => c && typeof c === 'object').map((c: { id?: unknown; name?: unknown }) => ({ id: String(c.id ?? ''), name: String(c.name ?? '') }))
      : [],
    access: body.access && typeof body.access === 'object' ? body.access : {},
  }
  if (seen.size > 500) seen.clear()
  seen.set(token, { at: Date.now(), who })
  return who
}

// Office people looking at the mobile app may use every module; a worker needs it ticked in MANTAP.
const canFuel = (w: Who) => w.kind === 'staff' || w.access.cmms_fuel === 'edit'
const canService = (w: Who) => w.kind === 'staff' || w.access.cmms_service === 'edit'

// ---- which CMMS 2 companies that person works in ---------------------------------

interface Company {
  id: string
  name: string
  short_name: string | null
  intranet_id: string | null
  cmms_enabled: boolean
  diesel_enabled: boolean
  locations: { id: string; name: string }[]
}

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * The person's companies here: by MJM Intranet id (MANTAP and CMMS 2 both get
 * their companies from the Intranet), or because one of their estates carries
 * the name of the company or of one of its locations.
 */
async function companiesOf(db: SupabaseClient, who: Who): Promise<Company[]> {
  const [{ data: companies, error }, { data: locations }] = await Promise.all([
    db.from('machinery_companies').select('*').order('name'),
    db.from('machinery_company_locations').select('*'),
  ])
  if (error) throw new Error(`companies: ${error.message}`)
  const ids = new Set(who.companies.map((c) => c.id.toLowerCase()).filter(Boolean))
  const names = new Set([...who.companies.map((c) => norm(c.name)), ...who.estates.map(norm)].filter(Boolean))
  // deno-lint-ignore no-explicit-any
  const locs = ((locations ?? []) as any[]).filter((l) => l.is_active !== false)
  const out: Company[] = []
  // deno-lint-ignore no-explicit-any
  for (const c of (companies ?? []) as any[]) {
    if (c.is_active === false) continue
    const own = locs.filter((l) => l.company_id === c.id)
    const mine =
      (c.intranet_id && ids.has(String(c.intranet_id).toLowerCase())) ||
      names.has(norm(c.name)) ||
      (c.short_name && names.has(norm(c.short_name))) ||
      own.some((l) => names.has(norm(l.name)))
    if (!mine) continue
    out.push({
      id: c.id,
      name: c.name,
      short_name: c.short_name ?? null,
      intranet_id: c.intranet_id ?? null,
      cmms_enabled: Boolean(c.cmms_enabled),
      diesel_enabled: Boolean(c.diesel_enabled),
      locations: own
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.name).localeCompare(String(b.name)))
        .map((l) => ({ id: l.id, name: l.name })),
    })
  }
  return out
}

/** The company of a request, checked against the person's companies and what they may use. */
async function companyFor(db: SupabaseClient, who: Who, companyId: unknown, need: 'fuel' | 'service' | 'any'): Promise<Company> {
  const id = String(companyId ?? '')
  if (!UUID.test(id)) throw new Refuse('bad_company', 'Choose the company.')
  const company = (await companiesOf(db, who)).find((c) => c.id === id)
  if (!company) throw new Refuse('not_your_company', 'You are not set up for this company. Ask the office.', 403)
  const fuelOk = company.diesel_enabled && canFuel(who)
  const serviceOk = company.cmms_enabled && canService(who)
  if (need === 'fuel' && !fuelOk) throw new Refuse('no_access', `You cannot add fuel records for ${company.name}. Ask your admin.`, 403)
  if (need === 'service' && !serviceOk) throw new Refuse('no_access', `You cannot send requests for ${company.name}. Ask your admin.`, 403)
  if (need === 'any' && !fuelOk && !serviceOk) throw new Refuse('no_access', `You have no access for ${company.name}. Ask your admin.`, 403)
  return company
}

// ---- small helpers -----------------------------------------------------------------

/** Files of a record sit under <company id>/mantap-<account>/ , so each worker only ever touches their own. */
const folderOf = (companyId: string, who: Who) => `${companyId}/mantap-${who.user.replace(/[^a-z0-9._-]/g, '_')}/`

const MACHINE_FIELDS = [
  'id', 'name', 'reg_no', 'short_code', 'machine_no', 'machine_type', 'brand', 'model', 'fuel_type', 'tank_capacity_l',
  'status', 'is_active', 'location_id', 'service_unit', 'service_interval', 'last_service_smu', 'last_service_date',
] as const
// deno-lint-ignore no-explicit-any
const pick = (row: any, fields: readonly string[]) => Object.fromEntries(fields.filter((f) => f in row).map((f) => [f, row[f]]))

async function machinesOf(db: SupabaseClient, companyId: string) {
  const { data, error } = await db.from('machinery_machines').select('*').eq('company_id', companyId).order('name')
  if (error) throw new Error(`machines: ${error.message}`)
  return (data ?? []).map((m) => ({ ...pick(m, MACHINE_FIELDS), is_active: m.is_active !== false }))
}

/** Today in Malaysia, YYYY-MM-DD. */
const todayKL = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)

const text = (v: unknown, max: number) => {
  const s = String(v ?? '').trim()
  return s ? s.slice(0, max) : null
}

/** A photo path sent back by the phone: only one this person was given a link for. */
function ownPath(v: unknown, folder: string): string | null {
  if (v == null || v === '') return null
  const s = String(v)
  if (!s.startsWith(folder) || s.includes('..') || s.length > 300 || !/^[A-Za-z0-9._/-]+$/.test(s)) {
    throw new Refuse('bad_file', 'A photo could not be attached. Please take it again.')
  }
  return s
}

/** Database messages meant for the person (raise exception … 22023 / 42501) are passed on; anything else is ours. */
// deno-lint-ignore no-explicit-any
function dbRefusal(error: any, fallback: string): Error {
  if (error?.code === '22023' || error?.code === '42501' || error?.code === '23514') return new Refuse('refused', error.message || fallback)
  if (['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error?.code)) {
    return new Refuse('not_set_up', 'CMMS 2 is not ready for MANTAP yet (run the SQL migration …mantap_worker.sql).', 500)
  }
  return new Error(`${fallback}: ${error?.message ?? error}`)
}

// ---- the actions -------------------------------------------------------------------

// deno-lint-ignore no-explicit-any
type Body = Record<string, any>

async function run(db: SupabaseClient, who: Who, body: Body): Promise<unknown> {
  switch (body.action) {
    case 'home': {
      const companies = await companiesOf(db, who)
      return { me: { name: who.name, user: who.user, kind: who.kind }, companies, canFuel: canFuel(who), canService: canService(who) }
    }

    // ---- Diesel Usage Record
    case 'fuel_open': {
      const company = await companyFor(db, who, body.company_id, 'fuel')
      const [machines, mine] = await Promise.all([
        machinesOf(db, company.id),
        db
          .from('machinery_fuel_records')
          .select('id, record_date, machine_id, litres, created_at')
          .eq('company_id', company.id)
          .eq('mantap_user', who.user)
          .eq('record_date', todayKL())
          .order('created_at', { ascending: false }),
      ])
      if (mine.error) throw dbRefusal(mine.error, 'fuel records')
      return { machines, today: mine.data ?? [] }
    }

    case 'fuel_save': {
      const company = await companyFor(db, who, body.company_id, 'fuel')
      const r = (body.record && typeof body.record === 'object' ? body.record : {}) as Body
      const litres = Number(r.litres)
      if (!UUID.test(String(r.machine_id ?? ''))) throw new Refuse('bad_machine', 'Choose the machine or vehicle.')
      if (!(litres > 0) || litres > 99999) throw new Refuse('bad_litres', 'Enter the litres taken.')
      const folder = folderOf(company.id, who)
      const { error } = await db.from('machinery_fuel_records').insert({
        company_id: company.id,
        record_date: todayKL(),
        machine_id: r.machine_id,
        litres: Math.round(litres * 100) / 100,
        issued_by: who.name,
        photo_path: ownPath(r.photo_path, folder),
        qr_photo_path: ownPath(r.qr_photo_path, folder),
        zero_photo_path: ownPath(r.zero_photo_path, folder),
        remark: text(r.remark, 400),
        mantap_user: who.user,
      })
      if (error) throw dbRefusal(error, 'save fuel record')
      return { ok: true, record_date: todayKL() }
    }

    // ---- Machine Service & Maintenance
    case 'service_open': {
      const company = await companyFor(db, who, body.company_id, 'service')
      const [machines, suppliers, cases] = await Promise.all([
        machinesOf(db, company.id),
        db.from('machinery_suppliers').select('id, name, machine_ids').eq('company_id', company.id).order('name'),
        db
          .from('machinery_cases')
          .select('*')
          .eq('wa_from', `app:${company.id}`)
          .eq('mantap_user', who.user)
          .order('opened_at', { ascending: false })
          .limit(20),
      ])
      if (cases.error) throw dbRefusal(cases.error, 'cases')
      return {
        machines,
        suppliers: suppliers.data ?? [],
        cases: (cases.data ?? []).map((c) => pick(c, CASE_FIELDS)),
      }
    }

    case 'last_smu': {
      const company = await companyFor(db, who, body.company_id, 'service')
      const machineId = String(body.machine_id ?? '')
      if (!UUID.test(machineId)) throw new Refuse('bad_machine', 'Choose the machine.')
      const { data: m } = await db.from('machinery_machines').select('id').eq('id', machineId).eq('company_id', company.id).maybeSingle()
      if (!m) throw new Refuse('bad_machine', 'Choose a machine of this company.')
      const { data } = await db
        .from('machinery_cases')
        .select('smu, opened_at')
        .eq('machine_id', machineId)
        .not('smu', 'is', null)
        .order('opened_at', { ascending: false })
        .limit(1)
      return { last: data?.length ? { smu: Number(data[0].smu), date: String(data[0].opened_at).slice(0, 10) } : null }
    }

    case 'case_submit': {
      const company = await companyFor(db, who, body.company_id, 'service')
      const type = String(body.type ?? '')
      const d = (body.data && typeof body.data === 'object' ? body.data : {}) as Body
      const folder = folderOf(company.id, who)
      const attachments = (Array.isArray(d.attachments) ? d.attachments : []).slice(0, 8).map((a: Body) => ({
        path: ownPath(a?.path, folder),
        kind: ['photo', 'before', 'after', 'meter'].includes(a?.kind) ? a.kind : 'photo',
      }))
      const parts = (Array.isArray(d.parts) ? d.parts : [])
        .slice(0, 5)
        .map((p: Body) => ({ name: String(p?.name ?? '').trim().slice(0, 80), qty: Number(p?.qty) > 0 ? Number(p.qty) : 1 }))
        .filter((p: { name: string }) => p.name)
      const data = {
        machine_id: String(d.machine_id ?? ''),
        smu: d.smu === '' || d.smu == null ? '' : String(d.smu),
        category: text(d.category, 60) ?? '',
        problem: text(d.problem, 300) ?? '',
        action_done: text(d.action_done, 60) ?? '',
        machine_stopped: d.machine_stopped === true,
        stopped_from: /^\d{4}-\d{2}-\d{2}$/.test(String(d.stopped_from ?? '')) ? d.stopped_from : '',
        fixed_on: /^\d{4}-\d{2}-\d{2}$/.test(String(d.fixed_on ?? '')) ? d.fixed_on : '',
        preferred_date: /^\d{4}-\d{2}-\d{2}$/.test(String(d.preferred_date ?? '')) ? d.preferred_date : '',
        parts,
        attachments: attachments.filter((a: { path: string | null }) => a.path),
      }
      if (!UUID.test(data.machine_id)) throw new Refuse('bad_machine', 'Choose the machine.')
      if (data.smu !== '' && Number.isNaN(Number(data.smu))) throw new Refuse('bad_smu', 'Check the meter reading.')
      const { data: row, error } = await db.rpc('machinery_submit_case_mantap', {
        p_company: company.id,
        p_type: type,
        p_data: data,
        p_name: who.name,
        p_mantap_user: who.user,
      })
      if (error) throw dbRefusal(error, 'send case')
      return { case: pick(row, CASE_FIELDS) }
    }

    // ---- photos and videos: a one-time upload link into the person's own folder
    case 'upload': {
      const kind = String(body.kind ?? '') as Kind
      if (!(kind in BUCKETS)) throw new Refuse('bad_kind', 'Unknown kind of file.')
      const company = await companyFor(db, who, body.company_id, kind === 'fuel' ? 'fuel' : 'service')
      const type = String(body.content_type ?? '').toLowerCase()
      if (!(BUCKETS[kind].types as readonly string[]).includes(type)) {
        throw new Refuse('bad_type', kind === 'fuel' ? 'Please take a photo.' : 'This kind of file cannot be sent. Use a photo or an MP4 video.')
      }
      const path = `${folderOf(company.id, who)}${crypto.randomUUID()}.${EXT[type]}`
      const { data, error } = await db.storage.from(BUCKETS[kind].id).createSignedUploadUrl(path)
      if (error || !data) throw new Error(`upload link: ${error?.message}`)
      return { bucket: BUCKETS[kind].id, path, token: data.token }
    }

    case 'discard': {
      const kind = String(body.kind ?? '') as Kind
      if (!(kind in BUCKETS)) throw new Refuse('bad_kind', 'Unknown kind of file.')
      const company = await companyFor(db, who, body.company_id, 'any')
      const folder = folderOf(company.id, who)
      const paths = (Array.isArray(body.paths) ? body.paths : []).slice(0, 12).map((p: unknown) => ownPath(p, folder)).filter(Boolean) as string[]
      if (paths.length) await db.storage.from(BUCKETS[kind].id).remove(paths)
      return { ok: true }
    }

    default:
      throw new Refuse('unknown_action', 'Unknown request.')
  }
}

// What the phone needs of a case (the worker's own requests and the "Sent" screen).
const CASE_FIELDS = [
  'id', 'case_no', 'status', 'case_type', 'machine_id', 'machine_name', 'problem', 'category', 'action_done', 'parts', 'smu',
  'service_interval', 'service_due', 'opened_at', 'approved_at', 'sent_at', 'machine_stopped', 'fixed_on',
] as const

Deno.serve(async (req) => {
  const headers = { ...cors(req), 'content-type': 'application/json' }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers })
  if (req.method === 'OPTIONS') return new Response('ok', { headers })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed', message: 'Use POST.' }, 405)
  try {
    const body = (await req.json().catch(() => ({}))) as Body
    const token = typeof body?.token === 'string' ? body.token.trim() : ''
    if (!token || token.length > 4000) throw new Refuse('sign_in_again', 'Please sign in to MANTAP again.', 401)
    const who = await identify(token)
    const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    return json(await run(db, who, body))
  } catch (e) {
    if (e instanceof Refuse) return json({ error: e.code, message: e.message }, e.status)
    console.error('mantap-worker failed', e)
    return json({ error: 'failed', message: 'Something went wrong. Please try again.' }, 500)
  }
})

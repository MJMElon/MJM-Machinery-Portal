// Supabase Edge Function: sign a MANTAP worker (User ID + password login of
// Plantation Operation / Mantap) in to Machinery.
//
// Called by the Mantap app with { token } = the worker's Plantation Operation
// session (access token). The worker is checked by Plantation Operation itself
// (mantap-worker-auth 'me'), so nothing here trusts what the browser says.
// The Machinery switches come from MANTAP User Setting:
//   mach_daily  -> Daily status update (see the company's machines)
//   mach_diesel -> Diesel record      (Edit: fuel_record add; View: fuel_record view)
//   mach_repair -> Maintenance request (Edit: work add; View: work view)
//   mach_trek / mach_trek_admin -> MachTrek as operator / as site admin (site admin wins)
//                  Needs migration 20270304120000_machtrek_in_cmms.sql.
// Each call writes the worker's rights again (a switch turned off is taken
// back) and, unless { session: false }, returns a one-time magic-link token
// hash the browser turns into a session (verifyOtp), like gw-login.
// Needs migration 20270210120000_mantap_worker_logins.sql.
//
// Also a person who opens Mantap as themselves (from MJM Intranet, Plantation
// Operation or OPIS PRO; not a worker login): { token, company_id } with their
// Mantap portal session. Plantation Operation answers who they are
// (mantap-worker-admin 'whoami': companies, locations, the Machinery items
// ticked for them in User Access).
//   * They already have their own Machinery login (MJM Intranet, an OPIS PRO account):
//     signed in to it only if CMMS 2 User Access gives them Worker CMMS; which modules
//     they see inside (Diesel, Service) is MANTAP User Setting, kept here in
//     machinery_worker_rights (system 'mantap'). Needs 20270226120000_worker_cmms_access.sql.
//   * Otherwise: a phone login like a worker's, kept to the company chosen on the
//     phone and the Machinery items ticked for them.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { serveWithOrigins } from '../_shared/cors.ts'

const env = (k: string) => (Deno.env.get(k) ?? '').trim()
const PORT_URL = env('PORT_SUPABASE_URL') || 'https://pxzvayptwpvuvlenmdwp.supabase.co'
const PORT_KEY = env('PORT_PUBLISHABLE_KEY') || 'sb_publishable_tKap42sXnzGzmVUoLAw4xQ__bkXq8l_'

const CORS = {
  'Access-Control-Allow-Origin': env('ALLOWED_ORIGIN') || 'https://mjmelon.github.io',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } })

interface PortWorker { id: number; name: string; email: string; estates: string[]; permissions: Record<string, unknown> }
interface PortPerson {
  email: string; name: string; isSuper?: boolean; mobileOnly?: boolean
  companies?: { id: string; name: string }[]; locations?: Record<string, string[]>
  mobile_permissions?: Record<string, unknown> | null
}

/** A stable number (below 0, so never a real Plantation Operation id) for a person's phone login. */
async function personNo(email: string): Promise<number> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('mantap-person:' + email)))
  let n = 0
  for (let i = 0; i < 6; i++) n = n * 256 + h[i]
  return -(n + 1)
}

serveWithOrigins(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  const body = (await req.json().catch(() => ({}))) as { token?: string; session?: boolean; company_id?: string }
  const token = String(body.token ?? '')
  if (!token) return reply({ error: 'no_token' }, 400)

  // 1. Who is this? Plantation Operation answers for its own worker login.
  const res = await fetch(`${PORT_URL}/functions/v1/mantap-worker-auth`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: PORT_KEY, authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: 'me' }),
  })
  const me = (await res.json().catch(() => ({}))) as { worker?: PortWorker; company_id?: string | null; error?: string }
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } })
  if (!res.ok || !me.worker?.id) return person(db, token, body)
  const w = me.worker
  const p = w.permissions ?? {}
  const on = (k: string) => p[k] === 'edit' || p[k] === 'view'
  const daily = on('mach_daily'), diesel = on('mach_diesel'), repair = on('mach_repair')
  const trek = on('mach_trek_admin') ? 'siteadmin' : on('mach_trek') ? 'operator' : ''

  // 2. No Machinery switch on: take any earlier access back
  const { data: was } = await db.from('machinery_mantap_workers').select('user_id').eq('port_worker_id', w.id).maybeSingle()
  const off = async (why: string) => {
    if (was?.user_id) await db.from('machinery_mantap_workers').update({ perms: {}, daily_status: false, company_id: null, updated_at: new Date().toISOString() }).eq('user_id', was.user_id)
    return reply({ access: false, reason: why })
  }
  if (!daily && !diesel && !repair && !trek) return off('no_switch')

  // 3. The worker's company here (matched by MJM Intranet company id)
  if (!me.company_id) return off('no_company')
  const { data: co } = await db.from('machinery_companies').select('id').eq('intranet_id', me.company_id).maybeSingle()
  if (!co) return off('no_company')

  // 4. The worker's own login here (no e-mail is ever sent to it)
  const userCode = String(w.email || '').split('@')[0].toUpperCase()
  const email = `mantap-${w.id}@workers.mantap.app`
  const fullName = `${w.name}${userCode ? ` (${userCode})` : ''}`
  let userId = was?.user_id as string | undefined
  if (!userId) {
    const created = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { full_name: fullName, source: 'mantap-worker' } })
    userId = created.data?.user?.id
    if (!userId) {
      const { data } = await db.auth.admin.generateLink({ type: 'magiclink', email })
      userId = data?.user?.id
    }
    if (!userId) return reply({ error: 'login_failed' }, 500)
  }
  // Edit: add records / send requests. View: only see the company's records / requests.
  const perms: Record<string, string[]> = {}
  if (diesel) perms.fuel_record = p.mach_diesel === 'view' ? ['view'] : ['add']
  if (repair) perms.work = p.mach_repair === 'view' ? ['view'] : ['add']
  if (trek) perms.machtrek = [trek]
  // The worker row first: from then on this login is never a full portal user
  const { error: wErr } = await db.from('machinery_mantap_workers').upsert({
    user_id: userId, port_worker_id: w.id, user_code: userCode, full_name: fullName, company_id: co.id,
    locations: w.estates ?? [], perms, daily_status: daily, updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' })
  if (wErr) return reply({ error: 'setup', detail: /machinery_mantap_workers/.test(wErr.message) ? 'Run migration 20270210120000_mantap_worker_logins.sql in CMMS 2' : wErr.message }, 500)
  // Name on requests and diesel records
  await db.from('machinery_portal_admins').upsert({ user_id: userId, email, full_name: fullName }, { onConflict: 'user_id' })

  if (body.session === false) return reply({ access: true, daily, diesel, repair })
  const { data: link, error } = await db.auth.admin.generateLink({ type: 'magiclink', email })
  if (error || !link?.properties?.hashed_token) return reply({ error: 'login_failed' }, 500)
  return reply({ access: true, daily, diesel, repair, token_hash: link.properties.hashed_token })
})

/** A person who opens Mantap as themselves (not a worker login): see the top of this file. */
// deno-lint-ignore no-explicit-any
async function person(db: any, token: string, body: { session?: boolean; company_id?: string }): Promise<Response> {
  const res = await fetch(`${PORT_URL}/functions/v1/mantap-worker-admin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: PORT_KEY, authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: 'whoami' }),
  })
  const p = (await res.json().catch(() => ({}))) as PortPerson & { error?: string }
  const email = String(p.email ?? '').trim().toLowerCase()
  if (!res.ok || !email || !email.includes('@') || email.endsWith('@workers.mantap.app')) return reply({ error: p.error || 'not_allowed' }, 401)
  const link = async (address: string) => {
    if (body.session === false) return null
    const { data, error } = await db.auth.admin.generateLink({ type: 'magiclink', email: address })
    return error ? null : data?.properties?.hashed_token ?? null
  }

  // The Machinery items ticked for them in MANTAP User Setting. None of the Machinery items set:
  // everything, as Mantap's own Machinery card reads it (lib/modules.ts, preview). Change one, change the other.
  const mp = p.mobile_permissions
  const anySet = !!mp && ['mach_daily', 'mach_diesel', 'mach_repair', 'mach_trek', 'mach_trek_admin'].some((k) => k in mp)
  const on = (k: string) => !anySet || mp![k] === 'edit' || mp![k] === 'view'
  const daily = on('mach_daily'), diesel = on('mach_diesel'), repair = on('mach_repair')
  // MachTrek is only on when ticked (pay is involved): nothing set does not mean everything here
  const ticked = (k: string) => !!mp && (mp[k] === 'edit' || mp[k] === 'view')
  const trek = ticked('mach_trek_admin') ? 'siteadmin' : ticked('mach_trek') ? 'operator' : ''

  // Their own Machinery login (made by MJM Intranet), not a phone login: sign in to it
  const { data: own } = await db.from('machinery_portal_admins').select('user_id, is_super_admin').eq('email', email).maybeSingle()
  if (own?.user_id) {
    const { data: isWorker } = await db.from('machinery_mantap_workers').select('user_id').eq('user_id', own.user_id).maybeSingle()
    if (!isWorker) {
      // CMMS 2 User Access → Worker CMMS (in any of their companies)
      let allowed = Boolean(own.is_super_admin)
      if (!allowed) {
        const { data: rows } = await db.from('machinery_user_perms').select('perms').eq('user_id', own.user_id)
        allowed = (rows ?? []).some((r: { perms?: Record<string, unknown> }) => Array.isArray(r.perms?.worker) && (r.perms!.worker as string[]).includes('view'))
      }
      if (!allowed) return reply({ access: false, reason: 'no_worker_cmms' })
      // Which modules inside: MANTAP User Setting
      let { error: rErr } = await db.from('machinery_worker_rights').upsert(
        { user_id: own.user_id, system: 'mantap', fuel: diesel, service: repair, machtrek: trek, updated_at: new Date().toISOString() },
        { onConflict: 'user_id,system' },
      )
      // Before migration 20270304120000 (no machtrek column yet): the two older rights, as before
      if (rErr && /machtrek/.test(rErr.message)) ({ error: rErr } = await db.from('machinery_worker_rights').upsert(
        { user_id: own.user_id, system: 'mantap', fuel: diesel, service: repair, updated_at: new Date().toISOString() },
        { onConflict: 'user_id,system' },
      ))
      if (rErr) return reply({ error: 'setup', detail: /machinery_worker_rights/.test(rErr.message) ? 'Run migration 20270226120000_worker_cmms_access.sql in CMMS 2' : rErr.message }, 500)
      const token_hash = await link(email)
      if (body.session !== false && !token_hash) return reply({ error: 'login_failed' }, 500)
      return reply({ access: true, own: true, daily, diesel, repair, machtrek: trek, ...(token_hash ? { token_hash } : {}) })
    }
  }

  // Otherwise a phone login: the company chosen on the phone (one of theirs), the ticked items
  const portNo = await personNo(email)
  const { data: was } = await db.from('machinery_mantap_workers').select('user_id').eq('port_worker_id', portNo).maybeSingle()
  const off = async (why: string) => {
    if (was?.user_id) await db.from('machinery_mantap_workers').update({ perms: {}, daily_status: false, company_id: null, updated_at: new Date().toISOString() }).eq('user_id', was.user_id)
    return reply({ access: false, reason: why })
  }
  if (!daily && !diesel && !repair && !trek) return off('no_switch')
  const companyId = String(body.company_id ?? '')
  if (!companyId || !(p.companies ?? []).some((c) => c.id === companyId)) return off('no_company')
  const { data: co } = await db.from('machinery_companies').select('id').eq('intranet_id', companyId).maybeSingle()
  if (!co) return off('no_company')

  const loginEmail = `mantap-p${-portNo}@workers.mantap.app`
  const fullName = p.name || email
  let userId = was?.user_id as string | undefined
  if (!userId) {
    const created = await db.auth.admin.createUser({ email: loginEmail, email_confirm: true, user_metadata: { full_name: fullName, source: 'mantap-person', person: email } })
    userId = created.data?.user?.id
    if (!userId) {
      const { data } = await db.auth.admin.generateLink({ type: 'magiclink', email: loginEmail })
      userId = data?.user?.id
    }
    if (!userId) return reply({ error: 'login_failed' }, 500)
  }
  // Edit: add records / send requests. View: only see the company's records / requests.
  const perms: Record<string, string[]> = {}
  if (diesel) perms.fuel_record = mp && mp.mach_diesel === 'view' ? ['view'] : ['add']
  if (repair) perms.work = mp && mp.mach_repair === 'view' ? ['view'] : ['add']
  if (trek) perms.machtrek = [trek]
  const { error: wErr } = await db.from('machinery_mantap_workers').upsert({
    user_id: userId, port_worker_id: portNo, user_code: email, full_name: fullName, company_id: co.id,
    locations: (p.locations ?? {})[companyId] ?? [], perms, daily_status: daily, updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' })
  if (wErr) return reply({ error: 'setup', detail: wErr.message }, 500)
  await db.from('machinery_portal_admins').upsert({ user_id: userId, email: loginEmail, full_name: fullName }, { onConflict: 'user_id' })
  const token_hash = await link(loginEmail)
  if (body.session !== false && !token_hash) return reply({ error: 'login_failed' }, 500)
  return reply({ access: true, daily, diesel, repair, ...(token_hash ? { token_hash } : {}) })
}

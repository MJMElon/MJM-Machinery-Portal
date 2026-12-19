// Supabase Edge Function: may this person use Worker CMMS? Asked by a system that
// links to Worker CMMS (the nursery FC Portal) before it shows its Machinery tiles,
// and again when a tile is pressed (session: true).
//
// Called with { system: 'nursery', token, session? } where token is the person's
// sign-in of THAT system (an access token of its own Supabase project). The system
// itself answers who the person is (/auth/v1/user), so nothing here trusts what the
// browser says. The answer is the tick in CMMS 2 User Access → Worker CMMS
// ("Use Worker CMMS", in any company), or a CMMS 2 super admin.
//
// Which modules inside is the nursery's own say: System Setting → Portal View &
// Function, the FC Portal column of its Machinery row (shared_portal_settings,
// portal 'fc': modules.machinery, actions.machinery.fuel / .service). Read with the
// person's own token and kept in machinery_worker_rights (system 'nursery'), which
// Worker CMMS asks (machinery_worker_access) when the Nursery row of CMMS 2's
// Worker CMMS setting says "own user setting decides". Only an explicit OFF closes
// one, the nursery's own rule; a setting that cannot be read changes nothing.
//
// session: true also hands back a one-time CMMS 2 sign-in (token_hash) and a code
// for the person (mu), for the link: the person signed in at the nursery is then
// signed in to Worker CMMS too, as Mantap does (worker/src/lib/linkIn.js).
// The answer also names the modules CMMS 2's Worker CMMS setting opens for the
// system (modules), so the system shows no tile CMMS 2 has unticked for it.
//   { access: true | false, reason?, modules?, token_hash?, mu? }
// modules_only: true answers just { modules } to anyone signed in to the system:
// its setting page hides a module CMMS 2 has not opened for it.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { serveWithOrigins } from '../_shared/cors.ts'

const env = (k: string) => (Deno.env.get(k) ?? '').trim()

// The systems this can ask: their Supabase address and public key (both public).
const SYSTEMS: Record<string, { url: string; key: string }> = {
  nursery: {
    url: env('NURSERY_SUPABASE_URL') || 'https://kibqjztozokohqmhqqqf.supabase.co',
    key: env('NURSERY_PUBLISHABLE_KEY') || 'sb_publishable_Eqa20kX-1ZsH4BC9xRmSbg_7iFcjPWo',
  },
}

const CORS = {
  'Access-Control-Allow-Origin': 'https://scan.mjmnursery.com',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } })

serveWithOrigins(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  const body = (await req.json().catch(() => ({}))) as { system?: string; token?: string; session?: boolean; modules_only?: boolean }
  const sys = SYSTEMS[String(body.system ?? '')]
  const token = String(body.token ?? '')
  if (!sys || !token) return reply({ error: 'bad_request' }, 400)

  // 1. Who is this? The system answers for its own sign-in.
  const res = await fetch(`${sys.url}/auth/v1/user`, { headers: { apikey: sys.key, authorization: `Bearer ${token}` } })
  const u = (await res.json().catch(() => ({}))) as { email?: string }
  const email = String(u.email ?? '').trim().toLowerCase()
  if (!res.ok || !email.includes('@')) return reply({ error: 'not_signed_in' }, 401)

  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } })

  // The system's own setting page (the nursery's System Setting → Portal View &
  // Function) asks only which modules CMMS 2 opens for it, so a module CMMS 2 has
  // unticked is not offered there either. Anyone signed in to that system may ask.
  if (body.modules_only === true) return reply({ modules: await systemModules(db, String(body.system)) })

  // 2. Their CMMS 2 login (made by MJM Intranet) and its Worker CMMS tick
  const { data: own } = await db.from('machinery_portal_admins').select('user_id, is_super_admin').eq('email', email).maybeSingle()
  if (!own?.user_id) return reply({ access: false, reason: 'no_cmms_login' })
  let access = Boolean(own.is_super_admin)
  if (!access) {
    // In a company of the system's businesses (Nursery → Mega Jutamas): those are the
    // only companies Worker CMMS offers when opened from it. None set: any company.
    const companies = await systemCompanies(db, String(body.system))
    const { data: rows } = await db.from('machinery_user_perms').select('company_id, perms').eq('user_id', own.user_id)
    access = (rows ?? []).some(
      (r: { company_id?: string; perms?: Record<string, unknown> }) =>
        (!companies || companies.has(String(r.company_id))) && Array.isArray(r.perms?.worker) && (r.perms!.worker as string[]).includes('view'),
    )
  }
  if (!access) return reply({ access, reason: 'no_worker_cmms' })

  // The modules CMMS 2's Worker CMMS setting opens for this system (its row's ticks;
  // none when the row is off). The system shows only these tiles. null: not readable.
  const modules = await systemModules(db, String(body.system))

  // 3. Which modules inside: the system's own setting, kept for Worker CMMS
  const rights = await systemRights(sys, token)
  if (rights) {
    await db.from('machinery_worker_rights').upsert(
      { user_id: own.user_id, system: String(body.system), fuel: rights.fuel, service: rights.service, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,system' },
    )
  } else {
    // Unreadable: a person with no answer kept yet gets everything (nothing vetoed)
    await db.from('machinery_worker_rights').upsert(
      { user_id: own.user_id, system: String(body.system), fuel: true, service: true, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,system', ignoreDuplicates: true },
    )
  }

  // 4. A tile pressed: a one-time sign-in to CMMS 2 for the link
  if (body.session !== true) return reply({ access, modules })
  const { data: l, error: lErr } = await db.auth.admin.generateLink({ type: 'magiclink', email })
  const token_hash = lErr ? null : l?.properties?.hashed_token ?? null
  const mu = 'n' + (await sha(`${body.system}:${own.user_id}`)).slice(0, 16)
  return reply({ access, modules, mu, ...(token_hash ? { token_hash } : {}) })
})

// Companies of the businesses the system is for (CMMS 2 → Worker CMMS → System
// setting → Business). null: every company (none set, or not readable).
// deno-lint-ignore no-explicit-any
async function systemCompanies(db: any, system: string): Promise<Set<string> | null> {
  const { data: sys } = await db.from('machinery_worker_systems').select('businesses').eq('key', system).maybeSingle()
  const names = ((sys?.businesses ?? []) as string[]).map((n) => n.trim().toLowerCase()).filter(Boolean)
  if (!names.length) return null
  const { data: biz } = await db.from('machinery_businesses').select('id, name')
  const ids = (biz ?? []).filter((b: { name?: string }) => names.includes(String(b.name ?? '').trim().toLowerCase())).map((b: { id: string }) => b.id)
  if (!ids.length) return null
  const { data: links } = await db.from('machinery_business_companies').select('company_id').in('business_id', ids)
  return new Set((links ?? []).map((l: { company_id: string }) => String(l.company_id)))
}

// The modules CMMS 2's Worker CMMS setting ticks for the system (none when its row
// is off). null: not readable, or no such row, which hides nothing.
// deno-lint-ignore no-explicit-any
async function systemModules(db: any, system: string): Promise<string[] | null> {
  const { data: row, error } = await db.from('machinery_worker_systems').select('modules, is_active').eq('key', system).maybeSingle()
  if (error || !row) return null
  return row.is_active === false ? [] : ((row.modules ?? []) as string[])
}

async function sha(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// The nursery's Machinery switches (FC Portal column). null: could not be read.
async function systemRights(sys: { url: string; key: string }, token: string) {
  try {
    const r = await fetch(`${sys.url}/rest/v1/shared_portal_settings?select=modules,actions&portal=eq.fc&limit=1`, {
      headers: { apikey: sys.key, authorization: `Bearer ${token}` },
    })
    if (!r.ok) return null
    const rows = (await r.json()) as { modules?: Record<string, unknown>; actions?: Record<string, Record<string, unknown>> }[]
    const row = rows?.[0]
    if (!row) return { fuel: true, service: true } // nobody has saved the setting: nothing vetoed
    const off = row.modules?.machinery === false
    const acts = row.actions?.machinery ?? {}
    return { fuel: !off && acts.fuel !== false, service: !off && acts.service !== false }
  } catch {
    return null
  }
}

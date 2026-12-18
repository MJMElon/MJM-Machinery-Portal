// Supabase Edge Function: may this person use Worker CMMS? Asked by a system that
// links to Worker CMMS (the nursery FC Portal) before it shows its Machinery tiles.
//
// Called with { system: 'nursery', token } where token is the person's sign-in of
// THAT system (an access token of its own Supabase project). The system itself
// answers who the person is (/auth/v1/user), so nothing here trusts what the
// browser says. The answer is the tick in CMMS 2 User Access → Worker CMMS
// ("Use Worker CMMS", in any company), or a CMMS 2 super admin.
//   { access: true | false }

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
  const body = (await req.json().catch(() => ({}))) as { system?: string; token?: string }
  const sys = SYSTEMS[String(body.system ?? '')]
  const token = String(body.token ?? '')
  if (!sys || !token) return reply({ error: 'bad_request' }, 400)

  // 1. Who is this? The system answers for its own sign-in.
  const res = await fetch(`${sys.url}/auth/v1/user`, { headers: { apikey: sys.key, authorization: `Bearer ${token}` } })
  const u = (await res.json().catch(() => ({}))) as { email?: string }
  const email = String(u.email ?? '').trim().toLowerCase()
  if (!res.ok || !email.includes('@')) return reply({ error: 'not_signed_in' }, 401)

  // 2. Their CMMS 2 login (made by MJM Intranet) and its Worker CMMS tick
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: own } = await db.from('machinery_portal_admins').select('user_id, is_super_admin').eq('email', email).maybeSingle()
  if (!own?.user_id) return reply({ access: false, reason: 'no_cmms_login' })
  if (own.is_super_admin) return reply({ access: true })
  const { data: rows } = await db.from('machinery_user_perms').select('perms').eq('user_id', own.user_id)
  const access = (rows ?? []).some((r: { perms?: Record<string, unknown> }) => Array.isArray(r.perms?.worker) && (r.perms!.worker as string[]).includes('view'))
  return reply({ access, ...(access ? {} : { reason: 'no_worker_cmms' }) })
})

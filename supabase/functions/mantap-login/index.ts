// Supabase Edge Function: sign a MANTAP worker (User ID + password login of
// Plantation Operation / Mantap) in to Machinery.
//
// Called by the Mantap app with { token } = the worker's Plantation Operation
// session (access token). The worker is checked by Plantation Operation itself
// (mantap-worker-auth 'me'), so nothing here trusts what the browser says.
// The Machinery switches come from MANTAP User Setting:
//   mach_daily  -> Daily status update (see the company's machines)
//   mach_diesel -> Diesel record      (fuel_record: add)
//   mach_repair -> Maintenance request (work: add)
// Each call writes the worker's rights again (a switch turned off is taken
// back) and, unless { session: false }, returns a one-time magic-link token
// hash the browser turns into a session (verifyOtp), like gw-login.
// Needs migration 20270210120000_mantap_worker_logins.sql.

import { createClient } from 'npm:@supabase/supabase-js@2'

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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  const body = (await req.json().catch(() => ({}))) as { token?: string; session?: boolean }
  const token = String(body.token ?? '')
  if (!token) return reply({ error: 'no_token' }, 400)

  // 1. Who is this? Plantation Operation answers for its own worker login.
  const res = await fetch(`${PORT_URL}/functions/v1/mantap-worker-auth`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: PORT_KEY, authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: 'me' }),
  })
  const me = (await res.json().catch(() => ({}))) as { worker?: PortWorker; company_id?: string | null; error?: string }
  const w = me.worker
  if (!res.ok || !w || !w.id) return reply({ error: me.error || 'not_worker' }, 401)

  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } })
  const p = w.permissions ?? {}
  const on = (k: string) => p[k] === 'edit' || p[k] === 'view'
  const daily = on('mach_daily'), diesel = on('mach_diesel'), repair = on('mach_repair')

  // 2. No Machinery switch on: take any earlier access back
  const { data: was } = await db.from('machinery_mantap_workers').select('user_id').eq('port_worker_id', w.id).maybeSingle()
  const off = async (why: string) => {
    if (was?.user_id) await db.from('machinery_mantap_workers').update({ perms: {}, daily_status: false, company_id: null, updated_at: new Date().toISOString() }).eq('user_id', was.user_id)
    return reply({ access: false, reason: why })
  }
  if (!daily && !diesel && !repair) return off('no_switch')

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
  const perms: Record<string, string[]> = {}
  if (diesel) perms.fuel_record = ['add']
  if (repair) perms.work = ['add']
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

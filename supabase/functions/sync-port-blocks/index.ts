// Supabase Edge Function: the blocks of Plantation Operation (PORT) → Estate Info, copied into
// machinery_company_blocks (Company Settings → Blocks; MachTrek's area list).
// Called by the portal with the signed-in person's token (Company Settings → "Sync", and by
// itself when MachTrek opens). Reads PORT's port-estate-blocks with a shared key.
//   POST {}  → { ok, blocks, companies, skipped }
// Secrets:
//   ESTATE_BLOCKS_KEY     the same long random key as set in the PORT project
//   PORT_SUPABASE_URL     optional (default: the PORT project)
// Needs migration 20270307120000_blocks_from_port.sql.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { serveWithOrigins } from '../_shared/cors.ts'

const env = (k: string) => (Deno.env.get(k) ?? '').trim()
const CORS = {
  'Access-Control-Allow-Origin': env('ALLOWED_ORIGIN') || 'https://mjmelon.github.io',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-application-name, x-region, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } })
const PORT_URL = env('PORT_SUPABASE_URL') || 'https://pxzvayptwpvuvlenmdwp.supabase.co'
const low = (s: unknown) => String(s ?? '').trim().toLowerCase()

serveWithOrigins(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401)
  const key = env('ESTATE_BLOCKS_KEY')
  if (key.length < 32) return json({ error: 'not_configured', detail: 'Not set up yet: add the ESTATE_BLOCKS_KEY secret (the same value as in Plantation Operation).' }, 503)

  const url = env('SUPABASE_URL')
  const asUser = createClient(url, env('SUPABASE_ANON_KEY'), { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: auth } } })
  const { data: who } = await asUser.auth.getUser()
  if (!who?.user) return json({ error: 'unauthorized' }, 401)

  let feed: { estates?: Record<string, unknown>[]; blocks?: Record<string, unknown>[]; error?: string }
  try {
    const res = await fetch(`${PORT_URL}/functions/v1/port-estate-blocks`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key }, body: '{}' })
    feed = await res.json()
    if (!res.ok || !Array.isArray(feed.blocks)) {
      const why = feed?.error === 'err_not_set_up' ? 'Plantation Operation has no ESTATE_BLOCKS_KEY secret yet.' : feed?.error === 'err_forbidden' ? 'The ESTATE_BLOCKS_KEY here is not the same as in Plantation Operation.' : `Plantation Operation answered ${res.status}.`
      return json({ error: 'port_failed', detail: why }, 502)
    }
  } catch (e) {
    return json({ error: 'port_failed', detail: `Could not reach Plantation Operation: ${String((e as Error)?.message ?? e)}` }, 502)
  }

  const db = createClient(url, env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } })
  const [co, lo] = await Promise.all([
    db.from('machinery_companies').select('id, intranet_id'),
    db.from('machinery_company_locations').select('id, company_id, intranet_id, name, short_name'),
  ])
  if (co.error || lo.error) return json({ error: 'sync_failed', detail: (co.error || lo.error)!.message }, 500)
  const companyOf = new Map((co.data ?? []).filter((c) => c.intranet_id).map((c) => [c.intranet_id, c.id]))
  const locs = lo.data ?? []
  const locByIntranet = new Map(locs.filter((l) => l.intranet_id).map((l) => [l.intranet_id, l]))
  const estates = new Map((feed.estates ?? []).map((e) => [low(e.name), e]))

  const rows: Record<string, unknown>[] = []
  let skipped = 0
  for (const b of feed.blocks ?? []) {
    const est = estates.get(low(b.estate))
    // the estate is an Intranet location, or the company itself
    let loc = est?.intranet_id ? locByIntranet.get(est.intranet_id as string) : undefined
    const company = (b.company_id && companyOf.get(b.company_id as string)) || loc?.company_id || (est?.intranet_id && companyOf.get(est.intranet_id as string))
    if (!company) {
      skipped++
      continue
    }
    if (!loc || loc.company_id !== company) {
      const names = [low(b.estate), low(est?.short_name)].filter(Boolean)
      loc = locs.find((l) => l.company_id === company && (names.includes(low(l.name)) || names.includes(low(l.short_name))))
    }
    rows.push({
      company_id: company, location_id: loc?.id ?? null, estate: String(b.estate ?? ''), name: String(b.block ?? '').trim() || '—',
      division: String(b.division ?? ''), phase: String(b.phase ?? ''), area_ha: b.area_ha ?? null, palm_count: b.palm_count ?? null,
      year_planted: b.year_planted ?? null, sort_order: b.sort_order ?? 0, source: 'port', port_id: b.id,
    })
  }

  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from('machinery_company_blocks').upsert(rows.slice(i, i + 500), { onConflict: 'port_id' })
    if (error) return json({ error: 'sync_failed', detail: /port_id|source|location_id/.test(error.message) ? 'Run supabase/migrations/20270307120000_blocks_from_port.sql in the Supabase SQL Editor first.' : error.message }, 500)
  }
  // blocks removed (or archived) in Plantation Operation go from here too
  const keep = new Set(rows.map((r) => Number(r.port_id)))
  const { data: old } = await db.from('machinery_company_blocks').select('id, port_id').eq('source', 'port')
  const gone = (old ?? []).filter((r) => !keep.has(Number(r.port_id))).map((r) => r.id)
  for (let i = 0; i < gone.length; i += 200) await db.from('machinery_company_blocks').delete().in('id', gone.slice(i, i + 200))

  return json({ ok: true, blocks: rows.length, companies: new Set(rows.map((r) => r.company_id)).size, skipped, removed: gone.length })
})

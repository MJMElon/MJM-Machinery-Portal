// The web addresses (origins) that may call these Edge Functions from a browser.
// ALLOWED_ORIGIN (comma-separated) plus CMMS 2 / Mantap's own addresses: the CMMS 2
// portal (mjmelon.github.io), Mantap, also at its own domain (mantap.opispro.com), and the
// nursery FC Portal (scan.mjmnursery.com) and the nursery office (ai.mjmnursery.com).
// Each function still sends its usual Access-Control-Allow-Origin; serveWithOrigins
// swaps in the caller's address when it is one of these.
const ORIGINS = [...new Set([
  ...(Deno.env.get('ALLOWED_ORIGIN') ?? '').split(','),
  'https://mjmelon.github.io',
  'https://mantap.opispro.com',
  'https://scan.mjmnursery.com', // the nursery FC Portal (worker-cmms-check)
  'https://ai.mjmnursery.com', // the nursery office: System Setting asks worker-cmms-check (modules_only)
].map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean))]

export function serveWithOrigins(handler: (req: Request) => Response | Promise<Response>) {
  Deno.serve(async (req) => {
    const res = await handler(req)
    const origin = (req.headers.get('Origin') ?? '').replace(/\/+$/, '')
    if (!ORIGINS.includes(origin)) return res
    try {
      res.headers.set('Access-Control-Allow-Origin', origin)
      res.headers.append('Vary', 'Origin')
      return res
    } catch { // headers that cannot be changed: copy the response
      const copy = new Response(res.body, res)
      copy.headers.set('Access-Control-Allow-Origin', origin)
      copy.headers.append('Vary', 'Origin')
      return copy
    }
  })
}

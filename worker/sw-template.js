/* Worker CMMS service worker: lets the phone screens open and show their last data with no signal.
 * Built by vite.config.js into worker/sw.js; its scope is worker/ only, so the office
 * pages of CMMS 2 are never served from a kept copy. The app files it keeps are in
 * assets/, beside worker/: paths in PRECACHE are from the site's top folder.
 *
 * - Pages: network first (a short wait), else the copy kept here.
 * - App files (JS/CSS/icons): kept at install, served from here.
 * - Library/font CDNs: kept the first time they load, served from here after.
 * - Supabase data reads (GET /rest/v1/, and a few read-only RPCs): network first;
 *   with no signal the last answer for the same request and the same signed-in
 *   person is given. Writes, sign-in and Edge Functions are never kept.
 */
const BUILD = '__BUILD__';
const PRECACHE = __ASSETS__;
const SHELL = 'wcmms-shell-' + BUILD;
const RUNTIME = 'wcmms-cdn';
const DATA = 'wcmms-data';
const DATA_MAX = 400;
const PAGE_WAIT = 5000;
const DATA_WAIT = 7000;
const CDN = ['cdn.jsdelivr.net', 'cdn.tailwindcss.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'tessdata.projectnaptha.com', 'unpkg.com'];
// RPCs that only read (their answer can be shown again with no signal)
const READ_RPC = /^(machinery_(my_perms|can|worker_access|my_fuel_tasks|my_fleet_cards|my_fleet_cards_all|driver_month_litres|diesel_people|card_month_usage|portal_people|claim_timeline))$/;

// The site's top folder (the folder above worker/)
const ROOT = new URL('../', self.registration.scope);
const scopeUrl = (p) => new URL(p, ROOT).href;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(SHELL).then(async (c) => {
      // One by one, so one missing file does not stop the rest
      await Promise.all(PRECACHE.map((p) => c.add(new Request(scopeUrl(p), { cache: 'reload' })).catch(() => {})));
    }).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('wcmms-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'wcmms-clear-data') e.waitUntil(caches.delete(DATA));
});

const timeout = (ms) => new Promise((r) => setTimeout(() => r(null), ms));

/** The signed-in person of a Supabase request (from its token), so one person never sees another's copy. */
function userOf(req) {
  const auth = req.headers.get('authorization') || '';
  try {
    const part = auth.replace(/^Bearer\s+/i, '').split('.')[1];
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    return json.sub || json.role || 'anon';
  } catch {
    return 'anon';
  }
}

async function hash(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Cache key: the request URL + what changes the answer (who, which shape, which schema, the body). */
async function dataKey(req, body) {
  const u = new URL(req.url);
  u.searchParams.set('__u', userOf(req));
  const extra = [req.headers.get('accept') || '', req.headers.get('accept-profile') || '', req.headers.get('range') || '', req.headers.get('prefer') || ''].join('|');
  u.searchParams.set('__h', await hash(extra + '|' + (body || '')));
  return u.href;
}

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > DATA_MAX) await Promise.all(keys.slice(0, keys.length - DATA_MAX).map((k) => cache.delete(k)));
}

async function data(req, event) {
  const body = req.method === 'POST' ? await req.clone().text() : '';
  const key = await dataKey(req, body);
  const cache = await caches.open(DATA);
  const net = fetch(req).then(async (res) => {
    if (res.ok) {
      await cache.delete(key); // re-add so the newest are kept when trimming
      await cache.put(key, res.clone());
      trim(cache);
    }
    return res;
  });
  event.waitUntil(net.catch(() => {}));
  const quick = await Promise.race([net.catch(() => 'down'), timeout(DATA_WAIT)]);
  if (quick && quick !== 'down') return quick;
  const hit = await cache.match(key);
  if (hit) {
    const h = new Headers(hit.headers);
    h.set('x-wcmms-offline', '1');
    return new Response(await hit.blob(), { status: hit.status, statusText: hit.statusText, headers: h });
  }
  if (quick === 'down') return Response.error();
  return net.catch(() => Response.error()); // slow and nothing kept: keep waiting
}

// One page: worker/index.html (asked for as worker/, worker/index.html, with or without ?from=…)
const shellFor = () => scopeUrl('worker/index.html');

async function page(req, event) {
  const url = new URL(req.url);
  const shell = await caches.open(SHELL);
  const net = fetch(req).then(async (res) => {
    if (res.ok && res.type === 'basic') await shell.put(shellFor(url), res.clone()).catch(() => {});
    return res;
  });
  event.waitUntil(net.catch(() => {}));
  const quick = await Promise.race([net.catch(() => 'down'), timeout(PAGE_WAIT)]);
  if (quick && quick !== 'down') return quick;
  const hit = (await shell.match(shellFor(url))) || (await caches.match(req));
  if (hit) return hit;
  return net.catch(() => new Response('<h1>No signal</h1><p>Open Worker CMMS once with signal so it can work offline.</p>', { status: 503, headers: { 'content-type': 'text/html' } }));
}

async function ownFile(req) {
  const hit = await caches.match(req, { ignoreSearch: false });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') {
    const c = await caches.open(SHELL);
    c.put(req, res.clone()).catch(() => {});
  }
  return res;
}

async function cdn(req, event) {
  const cache = await caches.open(RUNTIME);
  const hit = await cache.match(req);
  const net = fetch(req).then((res) => {
    if (res.ok || res.type === 'opaque') cache.put(req, res.clone()).catch(() => {});
    return res;
  });
  if (hit) {
    event.waitUntil(net.catch(() => {})); // refresh it for next time
    return hit;
  }
  return net;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (url.hostname.endsWith('.supabase.co')) {
    if (req.method === 'GET' && url.pathname.startsWith('/rest/v1/') && !url.pathname.startsWith('/rest/v1/rpc/')) return event.respondWith(data(req, event));
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z0-9_]+)$/);
    if (req.method === 'POST' && rpc && READ_RPC.test(rpc[1])) return event.respondWith(data(req, event));
    return; // sign-in, functions, storage, writes: straight to the network
  }
  if (req.method !== 'GET') return;
  if (CDN.includes(url.hostname)) return event.respondWith(cdn(req, event));
  if (url.origin !== self.location.origin || !url.pathname.startsWith(ROOT.pathname)) return;
  if (req.mode === 'navigate') return event.respondWith(page(req, event));
  if (url.pathname.endsWith('/sw.js')) return;
  event.respondWith(ownFile(req));
});

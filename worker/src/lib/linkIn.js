import { supabase } from './supabase.js'

// What a system hands over when it links to Worker CMMS, after the route:
//   …/worker/?from=mantap#/app?mt=<one-time sign-in>&mu=<who>&co=<company>&loc=<location>&lang=ms
//   mt    a one-time sign-in token of CMMS 2 (mantap-login), so a worker who signed in
//         at the other system is signed in here too (the two are on different sites)
//   mu    a code for the person at the other system (never a name or an e-mail)
//   co    the CMMS 2 company chosen there;  loc  the CMMS 2 location ('' = none)
//   lang  en / ms
// All of it is read once, when the page loads, and taken off the address.
const WHO_KEY = 'wk_who'
const COMPANY_KEY = 'portal.company' // CompanyContext
const LOCATION_KEY = 'mjm-fuel-record-location' // RepairMobile SITE_LOCATION_KEY
const LANG_KEY = 'opp_lang' // prefs.jsx

const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  },
  set: (k, v) => {
    try {
      if (v == null || v === '') localStorage.removeItem(k)
      else localStorage.setItem(k, v)
    } catch {
      // private mode: just not remembered
    }
  }
}

function take() {
  const hash = window.location.hash
  const i = hash.indexOf('?')
  if (i < 0) return {}
  const params = new URLSearchParams(hash.slice(i + 1))
  const out = {}
  for (const k of ['mt', 'mu', 'co', 'loc', 'lang']) {
    if (params.has(k)) out[k] = params.get(k) || ''
    params.delete(k)
  }
  if (Object.keys(out).length) {
    try {
      const rest = params.toString()
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + hash.slice(0, i) + (rest ? '?' + rest : ''))
    } catch {
      // the address keeps them; they are single-use anyway
    }
  }
  return out
}

const given = take()
// The company, location and language chosen at the other system: before the app reads them.
if (/^[0-9a-f-]{36}$/i.test(given.co || '')) store.set(COMPANY_KEY, given.co)
if ('loc' in given && 'co' in given) store.set(LOCATION_KEY, /^[0-9a-f-]{36}$/i.test(given.loc) ? given.loc : '')
if (given.lang === 'en' || given.lang === 'ms') {
  store.set(LANG_KEY, given.lang)
  store.set('opp_lang_bm1', '1')
}

/** The link came from a system that signs its own people in (it named the person). */
export const LINKED_SIGN_IN = Boolean(given.mu)

const wait = (ms) => new Promise((r) => setTimeout(() => r({ error: { message: 'timeout' } }), ms))

let once = null
/**
 * Signs in with the one-time token of the link, once per page load.
 * Resolves to null (nothing to do), { ok: true } or { ok: false }.
 * - Already signed in here as the same person: nothing is asked (opens at once, also with no signal).
 * - Another person's sign-in is on this phone: it is never used; without a token (no signal) nobody is signed in.
 */
export function linkSignIn() {
  if (!once)
    once = (async () => {
      if (!given.mu || !supabase) return null
      const { data } = await supabase.auth.getSession()
      const same = store.get(WHO_KEY) === given.mu
      if (data?.session && same) return null
      if (data?.session) await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
      store.set(WHO_KEY, '')
      if (!given.mt) return { ok: false }
      const { error } = await Promise.race([supabase.auth.verifyOtp({ token_hash: given.mt, type: 'magiclink' }), wait(12000)])
      if (error) return { ok: false }
      store.set(WHO_KEY, given.mu)
      return { ok: true }
    })()
  return once
}

/** Logging out here: the next person on this phone starts clean. */
export const forgetLinkedPerson = () => store.set(WHO_KEY, '')

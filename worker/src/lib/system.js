import { useSyncExternalStore } from 'react'
import { supabase } from './supabase.js'

// Worker CMMS lives in CMMS 2; other systems (Mantap, Nursery, …) only link to
// it, as  …/worker/?from=<system key>#/app . Which modules a system may open,
// the name on the bar and where "Home" goes are set by a super admin in
// CMMS 2 → Worker CMMS setting (table machinery_worker_systems).
// A phone remembers the system it was last opened from, and the last setting
// it saw, so it also works with no signal.
export const WORKER_MODULES = ['fuel', 'service', 'breakdown', 'machtrek']
export const SYSTEM_TABLE = 'machinery_worker_systems'

const KEY = 'wk_system'
const CACHE = 'wk_systems'
const PORTAL_HOME = new URL(import.meta.env.BASE_URL, window.location.origin).href

// MachTrek is opened per system in the setting; a phone that has never loaded it does not show it.
const OLD_MODULES = ['fuel', 'service', 'breakdown']

// Used before the table exists (SQL not run yet), and for a phone that has never loaded the setting.
const DEFAULTS = [
  { key: 'cmms', name: 'CMMS 2', title: 'CMMS', home_url: '', modules: OLD_MODULES, is_active: true },
  { key: 'mantap', name: 'Mantap', title: 'MANTAP', home_url: 'https://mantap.opispro.com/#/m/home', modules: OLD_MODULES, is_active: true }
]

const norm = (v) => String(v || '').trim().toLowerCase()

const read = (k) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const write = (k, v) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    // private mode: just not remembered
  }
}

/** ?from=<key> of this page load (before or after the #), else the system last used on this phone. */
function currentKey() {
  const hash = window.location.hash
  const q = hash.includes('?') ? hash.slice(hash.indexOf('?')) : ''
  const from = new URLSearchParams(window.location.search).get('from') || new URLSearchParams(q).get('from')
  const key = String(from || '').trim().toLowerCase()
  if (/^[a-z0-9_-]{1,30}$/.test(key)) {
    write(KEY, key)
    return key
  }
  return read(KEY) || 'cmms'
}

function cached() {
  try {
    const rows = JSON.parse(read(CACHE) || 'null')
    return Array.isArray(rows) ? rows : null
  } catch {
    return null
  }
}

function pick(rows, key, known) {
  const row = rows.find((r) => r.key === key)
  // A key the setting does not have: treated as CMMS 2 itself.
  const s = row || rows.find((r) => r.key === 'cmms') || DEFAULTS[0]
  const home = /^https?:\/\//i.test(s.home_url || '') ? s.home_url : PORTAL_HOME
  const active = s.is_active !== false
  const modules = active ? (s.modules || []).filter((m) => WORKER_MODULES.includes(m)) : []
  // Businesses this system is for (Mantap → Plantation, Nursery → Nursery); none = every business.
  const businesses = (s.businesses || []).map(norm).filter(Boolean)
  return {
    key: s.key,
    name: s.name || s.key,
    title: s.title || s.name || 'CMMS',
    homeUrl: home,
    modules,
    active,
    loaded: known,
    allowed: (m) => modules.includes(m),
    businesses,
    /** A company / location of this business is for this system. */
    inBusiness: (name) => !businesses.length || businesses.includes(norm(name)),
    /** Any of these business names. */
    inAnyBusiness: (names) => !businesses.length || (names || []).some((n) => businesses.includes(norm(n)))
  }
}

const KEY_NOW = currentKey()
const kept = cached()
let state = pick(kept || DEFAULTS, KEY_NOW, Boolean(kept))
const listeners = new Set()
let started = false

async function load() {
  if (!supabase) return
  let { data, error } = await supabase.from(SYSTEM_TABLE).select('key,name,title,home_url,modules,is_active,businesses').order('sort_order')
  // Before the businesses column (SQL not run yet): every business, as before.
  if (error && ['42703', 'PGRST204'].includes(error.code)) ({ data, error } = await supabase.from(SYSTEM_TABLE).select('key,name,title,home_url,modules,is_active').order('sort_order'))
  if (error) {
    // No table yet (SQL not run): every module is open, as before. No signal: the last setting seen is kept.
    if (!state.loaded && /does not exist|schema cache|PGRST205|42P01/i.test(`${error.code} ${error.message}`)) set(pick(DEFAULTS, KEY_NOW, true))
    else if (!state.loaded) set({ ...state, loaded: true })
    return
  }
  const rows = data && data.length ? data : DEFAULTS
  write(CACHE, JSON.stringify(rows))
  set(pick(rows, KEY_NOW, true))
}

function set(next) {
  state = next
  listeners.forEach((l) => l())
}

function subscribe(l) {
  listeners.add(l)
  if (!started) {
    started = true
    load()
  }
  return () => listeners.delete(l)
}

/** The system this phone opened Worker CMMS from: { key, name, title, homeUrl, modules, active, loaded, allowed(module) }. */
export const useSystem = () => useSyncExternalStore(subscribe, () => state)
/** The same, outside React (after logging out). */
export const getSystem = () => state

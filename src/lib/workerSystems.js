import { supabase } from './supabase.js'

// Worker CMMS setting: which system (Mantap, Nursery, …) may open which module
// of Worker CMMS (the phone screens at worker/). See the migration
// 20270223120000_worker_systems.sql and worker/src/lib/system.js.
export const SYSTEM_TABLE = 'machinery_worker_systems'

export const WORKER_MODULES = [
  { key: 'fuel', label: 'Diesel Usage Record' },
  { key: 'service', label: 'Machine Service & Maintenance' },
  { key: 'breakdown', label: 'Machinery breakdown' },
  { key: 'machtrek', label: 'MachTrek' }
]

/** The address a system links to: …/worker/?from=<key>#/app (path: '/app', '/app/fuel', '/app/service', '/app/breakdown'). */
export function workerUrl(key, path = '/app') {
  const base = new URL(import.meta.env.BASE_URL, window.location.origin).href
  return `${base}worker/?from=${encodeURIComponent(key)}#${path}`
}

const tableMissing = (e) => /does not exist|schema cache|PGRST205|42P01/i.test(`${e?.code} ${e?.message}`)

/** All systems, in order. `null` when the table is not there yet (SQL not run). */
export async function listWorkerSystems() {
  const { data, error } = await supabase.from(SYSTEM_TABLE).select('*').order('sort_order').order('name')
  if (error) {
    if (tableMissing(error)) return null
    throw new Error(error.message)
  }
  return data || []
}

export async function saveWorkerSystem(row, isNew) {
  const key = String(row.key || '').trim().toLowerCase()
  if (!/^[a-z0-9_-]{1,30}$/.test(key)) throw new Error('The key is small letters and numbers only, no spaces (for example: nursery).')
  const name = String(row.name || '').trim()
  if (!name) throw new Error('Give the system a name.')
  const home = String(row.home_url || '').trim()
  if (home && !/^https?:\/\//i.test(home)) throw new Error('The home address starts with https://')
  const values = {
    name,
    title: String(row.title || '').trim().slice(0, 20),
    home_url: home,
    modules: WORKER_MODULES.map((m) => m.key).filter((m) => (row.modules || []).includes(m)),
    is_active: row.is_active !== false,
    user_setting: row.user_setting === true,
    sort_order: Number(row.sort_order) || 0,
    // Businesses the system is for (Mantap → Plantation, Nursery → Nursery); [] = every business.
    // Only sent once the column is there (migration 20270227120000).
    ...(Array.isArray(row.businesses) ? { businesses: row.businesses } : {}),
    updated_at: new Date().toISOString()
  }
  const q = isNew ? supabase.from(SYSTEM_TABLE).insert({ key, ...values }) : supabase.from(SYSTEM_TABLE).update(values).eq('key', key)
  const { data, error } = await q.select().maybeSingle()
  if (error) throw new Error(error.code === '23505' ? `There is already a system with the key "${key}".` : error.message)
  if (!data) throw new Error('Not saved: you have no access to change this setting.')
  return data
}

export async function deleteWorkerSystem(key) {
  const { data, error } = await supabase.from(SYSTEM_TABLE).delete().eq('key', key).select()
  if (error) throw new Error(error.message)
  if (!data?.length) throw new Error('Not deleted: you have no access to change this setting.')
}

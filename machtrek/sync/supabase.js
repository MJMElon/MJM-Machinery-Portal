// MachTrek inside CMMS 2: the Supabase client (and so the sign-in) is the host
// page's own, the office portal's or Worker CMMS's. start.js hands it over
// before anything is synced. Same database project as the old MachTrek app, so
// the tables (workrecords_*) and the photo bucket are unchanged.
export const SCHEMA = 'public'
export const TABLE_PREFIX = 'workrecords_'
// Prefix a base table name to its real Supabase name, e.g. tbl('tasks').
export const tbl = (name) => `${TABLE_PREFIX}${name}`
export const PHOTO_BUCKET = 'workrecords_photos'

// Live bindings: every importer sees the client once the host has set it.
export let supabase = null
export let supabaseEnabled = false

/** Called once by the host page (start.js) with its own Supabase client. */
export function setHostSupabase(client) {
  supabase = client || null
  supabaseEnabled = Boolean(client)
}

/** Public URL for a photo stored in the bucket (bucket must be public). */
export function publicPhotoUrl(storagePath) {
  if (!supabase || !storagePath) return null
  return supabase.storage.from(PHOTO_BUCKET).getPublicUrl(storagePath).data.publicUrl
}

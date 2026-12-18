import { createClient } from '@supabase/supabase-js'

// Browser client: PUBLIC url + anon key only. Everything sensitive (Meta
// tokens, app secret, service_role key) lives in Edge Function secrets.
// Worker CMMS (worker/) is its own page of CMMS 2: the same project and the
// same storageKey as the office pages, so a sign-in in one is a sign-in in the
// other. The anon key is public.
export const SUPABASE_URL = 'https://qcvbzzdbbqmnrljfnxjp.supabase.co'
const url = SUPABASE_URL
const anonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFjdmJ6emRiYnFtbnJsamZueGpwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg1NDM0ODQsImV4cCI6MjA5NDExOTQ4NH0.PyNPxA_KR9LZ-QzYa5OuGTSYHTjvtG9Fm9ErxXtv-jM'

export const supabaseEnabled = Boolean(url && anonKey)

export const supabase = supabaseEnabled
  ? createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'mjm-portal-auth' },
      global: { headers: { 'x-application-name': 'mjm-machinery-portal' } }
    })
  : null

// Names shared with the SQL migration + Edge Function. `machinery_` prefix keeps
// them apart from MachTrek's `workrecords_` tables in the same project.
export const WA_TABLE = 'machinery_whatsapp_messages'
export const WA_BUCKET = 'machinery_whatsapp_photos'
export const ADMIN_TABLE = 'machinery_portal_admins'
export const COMPANY_TABLE = 'machinery_companies'
export const BUSINESS_TABLE = 'machinery_businesses'
export const BUSINESS_COMPANY_TABLE = 'machinery_business_companies'
export const CASE_TABLE = 'machinery_cases'
export const BLOCK_TABLE = 'machinery_company_blocks'
export const LOCATION_TABLE = 'machinery_company_locations'

// Diesel Manage (ported from the Intranet's Diesel Claims; per company here)
export const DIESEL = {
  members: 'machinery_diesel_members',
  claims: 'machinery_diesel_claims',
  cards: 'machinery_diesel_cards',
  reloads: 'machinery_diesel_card_reloads',
  usage: 'machinery_diesel_card_usage',
  bucket: 'machinery_diesel_receipts'
}

// Where MJM Intranet lives; the portal is one of its icons.
export const INTRANET_URL = 'https://mjmelon.github.io/MJM-Intranet/'

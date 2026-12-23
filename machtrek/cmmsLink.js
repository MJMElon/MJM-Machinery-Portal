// Reads CMMS 2's own data (companies, Machinery Profile machines with their
// drivers, people) through the host's Supabase client and hands it to
// linkFromCmms (db/repo.js). Needs signal; with none the last copy is used.
import { linkFromCmms } from './db/repo.js'
import { supabase } from './sync/supabase.js'
import { requestSync } from './sync/syncEngine.js'

const machineNo = (m) => (m?.machine_no != null ? 'M' + String(m.machine_no).padStart(4, '0') : '')
/** How a machine reads in MachTrek: "M0012 · PC200". */
export const machineLabel = (m) => [machineNo(m), (m.name || '').trim()].filter(Boolean).join(' · ')

const toMachine = (m) => ({
  id: m.id,
  companyId: m.company_id,
  name: machineLabel(m),
  active: m.is_active !== false,
  driverIds: m.driver_ids?.length ? m.driver_ids : m.driver_id ? [m.driver_id] : []
})

/** People MachTrek may meet in a company: Mantap worker logins and the drivers of its machines. */
async function companyPeople(companyId) {
  const { data, error } = await supabase.rpc('machinery_machtrek_people', { p_company: companyId })
  if (error) return [] // SQL not run yet, or no signal: names come at a later visit
  return (data || []).map((p) => ({ id: p.user_id, name: p.full_name || p.email || '' }))
}

/**
 * The blocks of Plantation Operation → Estate Info (Company Settings → Blocks), as MachTrek's
 * areas: "UNE · A1" (location · division · phase · block). null = no answer (keep what is there).
 */
async function companyAreas(companyIds) {
  const [b, l] = await Promise.all([
    supabase.from('machinery_company_blocks').select('id, company_id, location_id, estate, division, phase, name, sort_order').in('company_id', companyIds).eq('source', 'port'),
    supabase.from('machinery_company_locations').select('id, name, short_name').in('company_id', companyIds)
  ])
  if (b.error) return null // SQL not run yet, or no signal
  const loc = new Map((l.data || []).map((x) => [x.id, x.short_name || x.name]))
  const n = (x, y) => String(x || '').localeCompare(String(y || ''), undefined, { numeric: true })
  return (b.data || [])
    .sort((x, y) => n(x.estate, y.estate) || n(x.division, y.division) || n(x.phase, y.phase) || (x.sort_order || 0) - (y.sort_order || 0) || n(x.name, y.name))
    .map((x) => ({ id: x.id, companyId: x.company_id, name: [loc.get(x.location_id) || x.estate, x.division, x.phase, x.name].filter(Boolean).join(' · ') }))
}

/**
 * Office portal: every company the person can see.
 * @param {{id:string,name:string}[]} companies
 */
export async function linkOffice(companies) {
  if (!supabase || !companies?.length) return
  const ids = companies.map((c) => c.id)
  const { data, error } = await supabase.from('machinery_machines').select('*').in('company_id', ids)
  if (error) throw new Error(error.message)
  // the newest blocks from Plantation Operation first (quietly: not set up yet is fine)
  await supabase.functions.invoke('sync-port-blocks', { body: {} }).catch(() => {})
  const people = (await Promise.all(ids.map(companyPeople))).flat()
  await linkFromCmms({ companies: companies.map((c) => ({ id: c.id, name: c.name })), machines: (data || []).map(toMachine), people, areas: await companyAreas(ids) })
  requestSync()
}

/**
 * Worker CMMS: the company picked on the phone, and the person themselves.
 * @param {{id:string,name:string}} company
 * @param {{id:string,name:string}} me
 */
export async function linkWorker(company, me) {
  if (!supabase || !company?.id || !me?.id) return
  const { data, error } = await supabase.from('machinery_machines').select('*').eq('company_id', company.id)
  if (error) throw new Error(error.message)
  const people = (await companyPeople(company.id)).filter((p) => p.id !== me.id)
  people.push({ id: me.id, name: me.name, companyId: company.id, ensure: true })
  await linkFromCmms({ companies: [{ id: company.id, name: company.name }], machines: (data || []).map(toMachine), people, areas: await companyAreas([company.id]) })
  requestSync()
}

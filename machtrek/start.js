// Starts MachTrek's local data + background sync inside a host page (the CMMS 2
// office portal or Worker CMMS). Safe to call more than once.
import { setHostSupabase } from './sync/supabase.js'
import { startSync } from './sync/syncEngine.js'
import { purgeOldData, cleanupMachineHourlyRates, repairKerjaJamTasks } from './db/repo.js'
import { getMeta, setMeta } from './db/database.js'

let started = null

export function startMachTrek(supabase) {
  if (started) return started
  setHostSupabase(supabase)
  // Same start-up order as the old app, minus the demo seeding: tidy local
  // data, drop months past the 3-year window, then sync.
  started = (async () => {
    if ((await getMeta('currency')) == null) await setMeta('currency', 'RM')
  })()
    .catch((e) => console.error('MachTrek start failed', e))
    .then(() => cleanupMachineHourlyRates())
    .catch((e) => console.error('Hourly-rate cleanup failed', e))
    .then(() => repairKerjaJamTasks())
    .catch((e) => console.error('Kerja jam repair failed', e))
    .then(() => purgeOldData())
    .catch((e) => console.error('Purge failed', e))
    .finally(() => startSync())
  return started
}

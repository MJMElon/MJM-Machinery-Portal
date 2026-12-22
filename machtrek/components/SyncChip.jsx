import { useSync } from '../sync/useSync.js'
import { requestSync } from '../sync/syncEngine.js'
import { IconCloud, IconCloudOff } from './icons.jsx'

/** One chip for the sync state; tap it to sync now. */
export function SyncChip({ language = 'en' }) {
  const { enabled, online, syncing, pending, pendingTasks, lastError } = useSync()
  const ms = language === 'ms'
  const tasksLabel = ms ? `${pendingTasks} kerja belum segerak` : `${pendingTasks} ${pendingTasks === 1 ? 'task' : 'tasks'} to sync`

  let tone = 'bg-green-100 text-green-700'
  let icon = <IconCloud width={14} height={14} />
  let text = ms ? 'Sudah sync' : 'Synced'
  if (!enabled) {
    tone = 'bg-slate-100 text-slate-500'
    icon = null
    text = ms ? 'Mod luar talian' : 'Offline mode'
  } else if (!online) {
    tone = 'bg-amber-100 text-amber-700'
    icon = <IconCloudOff width={14} height={14} />
    text = pendingTasks > 0 ? tasksLabel : ms ? 'Luar talian' : 'Offline'
  } else if (syncing) {
    tone = 'bg-brand-light text-brand-dark'
    icon = <IconCloud width={14} height={14} className="animate-pulse" />
    text = ms ? 'Sedang sync…' : 'Syncing…'
  } else if (lastError) {
    tone = 'bg-red-100 text-red-700'
    icon = null
    text = ms ? 'Ralat segerak' : 'Sync error'
  } else if (pendingTasks > 0) {
    tone = 'bg-amber-100 text-amber-700'
    icon = null
    text = tasksLabel
  } else if (pending > 0) {
    tone = 'bg-amber-100 text-amber-700'
    icon = null
    text = ms ? 'Menyimpan…' : 'Saving changes…'
  }

  return (
    <button
      type="button"
      onClick={() => requestSync()}
      disabled={syncing || !enabled}
      title={lastError || (ms ? 'Tekan untuk segerak sekarang' : 'Tap to sync now')}
      aria-label={ms ? 'Segerak sekarang' : 'Sync now'}
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs active:opacity-70 disabled:opacity-100 ${tone}`}
    >
      {icon}
      {text}
    </button>
  )
}

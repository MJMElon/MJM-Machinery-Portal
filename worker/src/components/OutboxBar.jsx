import { useState } from 'react'
import { APP, removeJob, sendWaiting, useOutbox } from '../lib/offline.js'
import { useT } from '../pages/worker/prefs.jsx'

/** Under the top bar: "no signal" and the forms kept on this phone, waiting to be sent. */
export default function OutboxBar() {
  const t = useT()
  const { online, waiting, refused } = useOutbox(APP)
  const [busy, setBusy] = useState(false)
  if (online && !waiting.length && !refused.length) return null
  const sendNow = async (retryRefused = false) => {
    setBusy(true)
    try {
      await sendWaiting(APP, { retryRefused })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-1 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
      {!online && <p className="font-semibold">📴 {t('No signal — showing the last saved data.')}</p>}
      {waiting.length > 0 && (
        <div className="flex items-center justify-between gap-3">
          <p>
            ⏳ {t('{n} waiting to send. Sent by itself when the signal is back.', { n: waiting.length })}
          </p>
          {online && (
            <button type="button" disabled={busy} onClick={() => sendNow()} className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white disabled:opacity-60">
              {busy ? '…' : t('Send now')}
            </button>
          )}
        </div>
      )}
      {refused.map((j) => (
        <div key={j.id} className="rounded-lg bg-red-50 p-2 text-red-800">
          <p className="font-semibold">{t('Not sent')}: {j.label}</p>
          <p className="text-xs">{j.error}</p>
          <div className="mt-1 flex gap-2">
            <button type="button" disabled={busy} onClick={() => sendNow(true)} className="rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white">
              {t('Try again')}
            </button>
            <button type="button" onClick={() => window.confirm(t('Remove this from the phone? It will not be sent.')) && removeJob(j.id)} className="rounded-lg border border-red-300 bg-white px-3 py-1 text-xs font-semibold">
              {t('Remove')}
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

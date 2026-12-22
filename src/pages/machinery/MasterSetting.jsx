import { useEffect, useState } from 'react'
import { Button, Card, Spinner } from '../../components/ui.jsx'
import { IconTrash } from '../../components/icons.jsx'
import { canEditBenchmarks, listBenchmarks, saveBenchmarks } from '../../lib/cmms.js'

// Machinery Manage → Master setting.
//   Benchmark  the standard time for each kind of work (Service Request, Minor repair, Major
//              repair, …): add, rename, change the hours, remove, and move up / down. "Default
//              for" makes it the benchmark of every case of that type that has none chosen
//              (the first one in the list wins). One list for all companies.
// Changes stay on the page until Save.
const TYPES = [
  ['', '—'],
  ['repair_request', 'Repair requests'],
  ['service_request', 'Service requests']
]
const blank = () => ({ key: Math.random().toString(36).slice(2), id: null, name: '', target: '', unit: 'h', applies_to: '' })
// shown in days when it is whole days of 24 h or more
const toRow = (b) => {
  const h = Number(b.target_hours)
  const days = h >= 24 && h % 24 === 0
  return { key: b.id, id: b.id, name: b.name, target: String(days ? h / 24 : h), unit: days ? 'd' : 'h', applies_to: b.applies_to || '' }
}

export default function MasterSetting() {
  const [rows, setRows] = useState(null)
  const [saved, setSaved] = useState('[]')
  const [admin, setAdmin] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const load = () =>
    listBenchmarks()
      .then((list) => {
        const r = list.map(toRow)
        setRows(r)
        setSaved(JSON.stringify(r))
      })
      .catch((e) => (setError(e.message), setRows([])))
  useEffect(() => {
    load()
    canEditBenchmarks().then(setAdmin)
  }, [])

  const set = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const move = (i, d) =>
    setRows((rs) => {
      const n = [...rs]
      const [x] = n.splice(i, 1)
      n.splice(i + d, 0, x)
      return n
    })
  const changed = rows && JSON.stringify(rows) !== saved
  const bad = (rows || []).find((r) => !r.name.trim() || !(Number(r.target) > 0))
  const dupe = (rows || []).find((r, i) => rows.findIndex((x) => x.name.trim().toLowerCase() === r.name.trim().toLowerCase()) !== i)

  async function save() {
    setBusy(true)
    setError('')
    setNote('')
    try {
      await saveBenchmarks(rows.map((r) => ({ id: r.id, name: r.name.trim(), target_hours: Number(r.target) * (r.unit === 'd' ? 24 : 1), applies_to: r.applies_to || null })))
      await load()
      setNote('Saved.')
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  const input = 'h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-50'
  return (
    <div className="mx-auto max-w-3xl">
      <Card className="p-5 sm:p-6">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">Benchmark</h2>
          {admin && changed && (
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => setRows(JSON.parse(saved))} disabled={busy}>
                Cancel
              </Button>
              <Button size="sm" onClick={save} disabled={busy || Boolean(bad) || Boolean(dupe)}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          )}
        </div>
        <p className="mb-4 text-sm text-slate-500">
          The standard time for each kind of work. Every repair and service request is measured against one: the one chosen on the case, or else the default for its type. The status dashboard shows the jobs that take longer.
        </p>
        {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {note && !changed && <p className="mb-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{note}</p>}
        {rows == null ? (
          <div className="flex justify-center py-8 text-brand">
            <Spinner className="h-6 w-6" />
          </div>
        ) : (
          <>
            <div className="hidden grid-cols-[2rem_1fr_9rem_10rem_4.5rem] gap-2 px-1 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400 sm:grid">
              <span />
              <span>Work</span>
              <span>Standard time</span>
              <span>Default for</span>
              <span />
            </div>
            <ul className="space-y-2">
              {rows.map((r, i) => (
                <li key={r.key} className="grid grid-cols-[2rem_1fr] gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-2 sm:grid-cols-[2rem_1fr_9rem_10rem_4.5rem] sm:items-center sm:border-0 sm:bg-transparent sm:p-1">
                  <span className="text-center text-sm font-semibold tabular-nums text-slate-400">{i + 1}</span>
                  <input value={r.name} disabled={!admin} onChange={(e) => set(r.key, { name: e.target.value })} placeholder="e.g. Minor repair" maxLength={60} className={input} />
                  <div className="col-start-2 flex sm:col-start-auto">
                    <input value={r.target} disabled={!admin} onChange={(e) => set(r.key, { target: e.target.value.replace(/[^\d.]/g, '') })} inputMode="decimal" placeholder="72" className={`${input} w-full min-w-0 rounded-r-none text-right tabular-nums`} />
                    <select value={r.unit} disabled={!admin} onChange={(e) => set(r.key, { unit: e.target.value })} className={`${input} -ml-px rounded-l-none px-2`}>
                      <option value="h">hours</option>
                      <option value="d">days</option>
                    </select>
                  </div>
                  <select value={r.applies_to} disabled={!admin} onChange={(e) => set(r.key, { applies_to: e.target.value })} className={`${input} col-start-2 sm:col-start-auto`} title="Cases of this type with no benchmark chosen use the first one set as their default">
                    {TYPES.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                  {admin && (
                    <div className="col-start-2 flex justify-end gap-0.5 sm:col-start-auto">
                      <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="rounded-md px-1.5 py-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30" aria-label="Move up">
                        ↑
                      </button>
                      <button type="button" disabled={i === rows.length - 1} onClick={() => move(i, 1)} className="rounded-md px-1.5 py-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30" aria-label="Move down">
                        ↓
                      </button>
                      <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${r.name || 'row'}`}>
                        <IconTrash width={15} height={15} />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {rows.length === 0 && <p className="py-4 text-center text-sm text-slate-500">No benchmark yet.</p>}
            {admin && (
              <button type="button" onClick={() => setRows((rs) => [...rs, blank()])} className="mt-3 text-sm font-semibold text-brand hover:underline">
                + Add work
              </button>
            )}
            {admin && changed && dupe && <p className="mt-2 text-xs text-red-600">“{dupe.name.trim()}” is in the list twice.</p>}
            {!admin && <p className="mt-3 text-xs text-slate-400">Only a super admin or a Machinery Manage admin can change the benchmarks.</p>}
          </>
        )}
      </Card>
    </div>
  )
}

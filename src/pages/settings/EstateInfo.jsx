import { useEffect, useMemo, useState } from 'react'
import { Card } from '../../components/ui.jsx'

// Company Setting → Estate Info: the block names of this company, from Plantation Operation
// (PORT) → Estate Info. Always the latest estate info; one location at a time (a drop-down
// when the company has several). The names come from the blocks CMMS 2 copies with the Edge
// Function sync-port-blocks; they are changed in Plantation Operation only.

/**
 * estates: the names this company's estates have in Plantation Operation; blocks: the company's blocks (machinery_company_blocks).
 */
export default function EstateInfo({ estates, blocks, onSync, syncing, syncNote }) {
  const [estate, setEstate] = useState('')
  useEffect(() => {
    if (!estates.includes(estate)) setEstate(estates[0] || '')
  }, [estates, estate])

  // this location's blocks, in Plantation Operation's own order
  const names = useMemo(
    () =>
      blocks
        .filter((b) => b.source === 'port' && String(b.estate || '').trim() === estate)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.port_id ?? 0) - (b.port_id ?? 0))
        .map((b) => ({ id: b.id, name: b.name })),
    [blocks, estate]
  )

  if (!estates.length) return null
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-5 py-3">
        <h2 className="font-display text-lg font-bold text-slate-900">Estate Info</h2>
        <span className="text-sm text-slate-500">
          {names.length} block{names.length === 1 ? '' : 's'}
        </span>
        <span className="flex-1" />
        {estates.length > 1 ? (
          <select value={estate} onChange={(e) => setEstate(e.target.value)} aria-label="Location" className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-semibold text-slate-800">
            {estates.map((e) => (
              <option key={e}>{e}</option>
            ))}
          </select>
        ) : (
          <span className="text-sm font-semibold text-slate-700">{estate}</span>
        )}
        {onSync && (
          <button type="button" onClick={onSync} disabled={syncing} title="Bring the latest blocks from Plantation Operation → Estate Info" className="h-9 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:border-brand hover:text-brand disabled:opacity-50">
            {syncing ? 'Syncing…' : 'Sync'}
          </button>
        )}
      </div>
      {syncNote && <p className="border-b border-slate-100 bg-slate-50 px-5 py-2 text-sm text-slate-600">{syncNote}</p>}
      {names.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-slate-500">No blocks for {estate} yet. They are keyed in at Plantation Operation → Estate Info; press Sync to bring them here.</p>
      ) : (
        <div className="p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Block</p>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
            {names.map((b) => (
              <li key={b.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-center text-sm font-semibold text-slate-800">
                {b.name}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}

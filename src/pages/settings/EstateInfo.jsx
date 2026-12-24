import { useEffect, useMemo, useState } from 'react'
import { Card, Spinner } from '../../components/ui.jsx'

// Company Setting → Estate Info: the same table as Plantation Operation (PORT) → Estate Info,
// to look at only. Division | Phase | Block | Year planted | Area (before, after) |
// Palm count (before, after, ±) | Density (before, after, ±), with a subtotal per phase and
// a total. The figures are the blocks CMMS 2 copies from Plantation Operation (Edge Function
// sync-port-blocks); they are changed there only.
// Plantation Operation sends only the CURRENT figures: the "before" columns, the map dates and
// History stay empty until its feed (port-estate-blocks) also sends them. Its database cannot
// be read from a browser with its public key.

const num = (v, d) => (v == null || v === '' || isNaN(+v) ? '—' : (+v).toLocaleString('en-MY', { minimumFractionDigits: d, maximumFractionDigits: d }))
const sum = (list, k) => list.reduce((a, r) => a + (r[k] == null || r[k] === '' ? 0 : +r[k]), 0)
const densOf = (area, palms) => (area > 0 && palms != null && palms !== '' ? palms / area : null)
const avgDens = (list, ak, pk) => {
  const a = sum(list, ak)
  const p = sum(list, pk)
  return a > 0 && p ? p / a : null
}
const diff = (a, b, d) => {
  if (a == null || b == null) return ''
  const x = +(b - a).toFixed(d)
  return x < 0 ? '−' + num(-x, d) : x > 0 ? '+' + num(x, d) : '0'
}
const monthLabel = (d) => {
  if (!d) return ''
  const x = new Date(d + (d.length === 7 ? '-01' : ''))
  return isNaN(x) ? d : x.toLocaleDateString('en-MY', { month: 'short', year: 'numeric' })
}
const dayLabel = (d) => {
  if (!d) return ''
  const x = new Date(d)
  return isNaN(x) ? d : x.toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })
}
const YEARS_RE = /^\s*\d{4}(\s*[/,&;+-]\s*\d{4})+\s*$/
const yearText = (r) => {
  if (r.year_planted_text != null && String(r.year_planted_text).trim() !== '') return String(r.year_planted_text).trim()
  if (r.year_planted != null && r.year_planted !== '') return String(r.year_planted)
  return YEARS_RE.test(r.remark || '') ? r.remark.trim() : ''
}
const bkey = (r) => [r.division || '', r.phase || '', r.block || ''].map((s) => String(s).trim().toLowerCase()).join('|')
const hasData = (list, k) => list.some((r) => r[k] != null && String(r[k]).trim() !== '')

/**
 * estates: the names this company's estates have in Plantation Operation; blocks: the company's blocks (machinery_company_blocks).
 */
export default function EstateInfo({ estates, blocks, onSync, syncing, syncNote }) {
  const [estate, setEstate] = useState('')
  const [lvl, setLvl] = useState(null) // Division / Phase shown: null = when they have data

  useEffect(() => {
    if (!estates.includes(estate)) setEstate(estates[0] || '')
  }, [estates, estate])

  // this estate's blocks, in Plantation Operation's own order
  const rows = useMemo(
    () =>
      blocks
        .filter((b) => b.source === 'port' && String(b.estate || '').trim() === estate)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.port_id ?? 0) - (b.port_id ?? 0))
        .map((b) => ({ id: b.id, division: b.division, phase: b.phase, block: b.name, year_planted: b.year_planted, area_ha: b.area_ha, palm_count: b.palm_count, area_ha_prev: null, palm_count_prev: null })),
    [blocks, estate]
  )
  const state = { loading: false, error: '', linked: false, prevDate: '' }
  const project = null
  const meta = project || {}
  const archived = project?.status === 'archived'
  const showLvl = lvl != null ? lvl : hasData(rows, 'division') || hasData(rows, 'phase')
  const before = monthLabel(state.linked ? state.prevDate : meta.prev_map_date) || 'Before'
  const after = monthLabel(meta.map_date) || 'After'

  // rows in runs of the same division, each run in groups of the same phase (merged cells, a subtotal per phase)
  const runs = useMemo(() => {
    const groups = []
    for (const r of rows) {
      const key = (r.division || '') + '\u0001' + (r.phase || '')
      const g = groups[groups.length - 1]
      if (g && g.key === key) g.rows.push(r)
      else groups.push({ key, rows: [r] })
    }
    const out = []
    for (const g of groups) {
      const d = g.rows[0].division || ''
      const run = out[out.length - 1]
      if (run && run.d === d) run.groups.push(g)
      else out.push({ d, groups: [g] })
    }
    return out
  }, [rows])

  const lead = (showLvl ? 2 : 0) + 2
  const widths = [...(showLvl ? [110, 85] : []), 90, 90, 100, 100, 100, 100, 55, 100, 100, 55]
  const total = widths.reduce((a, b) => a + b, 0)
  const td = 'px-1 py-[7px] text-center align-middle tabular-nums'
  const th = 'bg-emerald-50 px-1.5 py-2 text-center align-middle text-[11px] font-bold uppercase tracking-wide text-green-900'
  const small = (t) => <small className="text-[11px] font-medium text-slate-500"> {t}</small>
  const totalRow = (key, label, list, cls, underDivision) => {
    const d0 = avgDens(list, 'area_ha_prev', 'palm_count_prev')
    const d1 = avgDens(list, 'area_ha', 'palm_count')
    const c = `px-1 py-1.5 text-center tabular-nums ${cls}`
    return (
      <tr key={key}>
        <td colSpan={lead - (underDivision ? 1 : 0)} className={`${c} !text-right !pr-3.5`}>
          {label}
        </td>
        <td className={c}>{num(sum(list, 'area_ha_prev'), 2)}{small('ha')}</td>
        <td className={c}>{num(sum(list, 'area_ha'), 2)}{small('ha')}</td>
        <td className={c}>{num(sum(list, 'palm_count_prev'), 0)}</td>
        <td className={c}>{num(sum(list, 'palm_count'), 0)}</td>
        <td className={c}>{diff(sum(list, 'palm_count_prev'), sum(list, 'palm_count'), 0)}</td>
        <td className={c}>{d0 == null ? '—' : <>{num(d0, 0)}{small('palms/ha')}</>}</td>
        <td className={c}>{d1 == null ? '—' : <>{num(d1, 0)}{small('palms/ha')}</>}</td>
        <td className={c}>{diff(d0, d1, 0)}</td>
      </tr>
    )
  }
  const SUB = 'bg-green-50 font-semibold text-green-900'
  const TOTAL = 'border-t-2 border-emerald-200 bg-emerald-50 font-bold text-slate-900'

  if (!estates.length) return null
  return (
    <Card className="overflow-hidden">
      {/* title row: location, "Latest estate info : <map date>", History */}
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-5 py-3">
        <h2 className="font-display text-lg font-bold text-slate-900">
          {archived ? 'Estate info' : 'Latest estate info'}
          {meta.map_date ? ` : ${monthLabel(meta.map_date)}` : ''}
        </h2>
        <span className="flex-1" />
        {estates.length > 1 && (
          <select
            value={estate}
            onChange={(e) => setEstate(e.target.value)}
            aria-label="Location"
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-semibold text-slate-800"
          >
            {estates.map((e) => (
              <option key={e}>{e}</option>
            ))}
          </select>
        )}
        {onSync && (
          <button type="button" onClick={onSync} disabled={syncing} title="Bring the latest figures from Plantation Operation → Estate Info" className="h-9 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:border-brand hover:text-brand disabled:opacity-50">
            {syncing ? 'Syncing…' : 'Sync'}
          </button>
        )}
      </div>
      {syncNote && <p className="border-b border-slate-100 bg-slate-50 px-5 py-2 text-sm text-slate-600">{syncNote}</p>}
      {archived && (
        <p className="flex flex-wrap items-center gap-3 border-b border-sky-100 bg-sky-50 px-5 py-2.5 text-sm text-sky-900">
          <span>
            Viewing the estate info of <b>{monthLabel(project.map_date) || 'an earlier date'}</b> (archived {dayLabel(project.archived_at)}).
          </span>
          <span className="flex-1" />
          <button type="button" className="h-8 rounded-lg border border-sky-300 bg-white px-3 text-sm font-semibold text-sky-900 hover:border-sky-500">
            Back to current
          </button>
        </p>
      )}
      {state.loading ? (
        <div className="flex justify-center py-12 text-brand">
          <Spinner className="h-7 w-7" />
        </div>
      ) : state.error ? (
        <p className="m-5 rounded-lg bg-red-50 p-3 text-sm text-red-700">Could not read Estate Info from Plantation Operation: {state.error}</p>
      ) : rows.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-slate-500">No blocks for {estate} yet. They are keyed in at Plantation Operation → Estate Info; press Sync to bring them here.</p>
      ) : (
        <div className="overflow-x-auto p-3">
          <table className="mx-auto table-fixed border-collapse text-[13px] text-slate-900 [&_td]:border [&_td]:border-slate-200 [&_th]:border [&_th]:border-emerald-100" style={{ width: total }}>
            <colgroup>
              {widths.map((w, i) => (
                <col key={i} style={{ width: `${((w / total) * 100).toFixed(2)}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {showLvl && (
                  <th rowSpan={2} className={th}>
                    <button type="button" onClick={() => setLvl(false)} title="Hide division and phase" className="mr-1 text-base leading-none text-green-800">
                      ›
                    </button>
                    Division
                  </th>
                )}
                {showLvl && (
                  <th rowSpan={2} className={th}>
                    Phase
                  </th>
                )}
                <th rowSpan={2} className={th}>
                  {!showLvl && (
                    <button type="button" onClick={() => setLvl(true)} title="Show division and phase" className="mr-1 text-base leading-none text-green-800">
                      ‹
                    </button>
                  )}
                  Block
                </th>
                <th rowSpan={2} className={th}>
                  Year planted
                </th>
                <th colSpan={2} className={th}>
                  Area (ha)
                </th>
                <th colSpan={3} className={th}>
                  Palm count
                </th>
                <th colSpan={3} className={th}>
                  Density (palms/ha)
                </th>
              </tr>
              <tr>
                <th className={th}>{before}</th>
                <th className={th}>{after}</th>
                <th className={th}>{before}</th>
                <th className={th}>{after}</th>
                <th className={`${th} !text-xl leading-none`}>±</th>
                <th className={th}>{before}</th>
                <th className={th}>{after}</th>
                <th className={`${th} !text-xl leading-none`}>±</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run, ri) => {
                const span = run.groups.reduce((n, g) => n + g.rows.length + (g.rows.length > 1 ? 1 : 0), 0)
                let first = true
                return run.groups.flatMap((g, gi) => {
                  const out = g.rows.map((r, i) => {
                    const d0 = densOf(r.area_ha_prev, r.palm_count_prev)
                    const d1 = densOf(r.area_ha, r.palm_count)
                    const divCell = showLvl && first
                    first = false
                    return (
                      <tr key={r.id}>
                        {divCell && (
                          <td rowSpan={span} className={`${td} bg-stone-50 font-semibold`}>
                            {r.division || '-'}
                          </td>
                        )}
                        {showLvl && i === 0 && (
                          <td rowSpan={g.rows.length} className={`${td} bg-stone-50 font-semibold`}>
                            {r.phase || '-'}
                          </td>
                        )}
                        <td className={td}>{r.block || '—'}</td>
                        <td className={td}>{yearText(r) || '—'}</td>
                        <td className={td}>{num(r.area_ha_prev, 2)}</td>
                        <td className={td}>{num(r.area_ha, 2)}</td>
                        <td className={td}>{r.palm_count_prev == null || r.palm_count_prev === '' ? '—' : num(r.palm_count_prev, 0)}</td>
                        <td className={td}>{r.palm_count == null || r.palm_count === '' ? '—' : num(r.palm_count, 0)}</td>
                        <td className={td}>{diff(r.palm_count_prev, r.palm_count, 0)}</td>
                        <td className={td}>{num(d0, 0)}</td>
                        <td className={td}>{num(d1, 0)}</td>
                        <td className={td}>{diff(d0, d1, 0)}</td>
                      </tr>
                    )
                  })
                  if (g.rows.length > 1) out.push(totalRow(`sub-${ri}-${gi}`, g.rows[0].phase ? `Phase ${g.rows[0].phase}` : 'Subtotal', g.rows, SUB, showLvl))
                  return out
                })
              })}
              {totalRow('total', 'Total', rows, TOTAL, false)}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

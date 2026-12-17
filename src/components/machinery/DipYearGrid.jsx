import { day } from '../../lib/format.js'
import { tankLitres } from '../../lib/diesel.js'
import { dipLitres } from '../../lib/machineryRecords.js'

// Machinery Record → Dipping, the year as a table: every diesel tank down the
// left, January to December across (tanks are dipped once a month); in each
// box the litres in the tank at the dipping and the dip height under it.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const n0 = (v) => Number(v || 0).toLocaleString('en-MY', { maximumFractionDigits: 0 })
const n1 = (v) => Number(v || 0).toLocaleString('en-MY', { maximumFractionDigits: 1 })

export default function DipYearGrid({ year, tanks, dips, onOpen }) {
  const nowMonth = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 7)
  // The month's dipping of a tank: the last one of the month.
  const at = new Map()
  for (const d of [...dips].sort((a, b) => String(a.dip_date + (a.at || '')).localeCompare(String(b.dip_date + (b.at || ''))))) {
    if (!String(d.dip_date).startsWith(String(year))) continue
    at.set(`${d.tank_id}|${Number(d.dip_date.slice(5, 7))}`, d)
  }
  const cell = (t, m) => {
    const d = at.get(`${t.id}|${m}`)
    return d ? { d, litres: dipLitres(d, t, tankLitres) } : null
  }
  const says = (t, c) =>
    `${t.name} · ${day(c.d.dip_date)}\n${c.d.height_cm != null ? `Dip ${n1(c.d.height_cm)} cm` : ''}${c.litres != null ? ` · ${n0(c.litres)} L` : ''}${c.d.by ? `\nBy ${c.d.by}` : ''}${c.d.note ? `\n${c.d.note}` : ''}`

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1000px] table-fixed border-collapse text-xs">
        <colgroup>
          <col style={{ width: '12rem' }} />
          <col style={{ width: '6rem' }} />
          {MONTHS.map((m) => (
            <col key={m} />
          ))}
        </colgroup>
        <thead className="bg-slate-100 text-slate-600">
          <tr className="font-semibold">
            <th className="sticky left-0 z-20 border border-slate-300 bg-slate-100 px-2 py-2 text-left">Tank</th>
            <th className="border border-slate-300 px-1 py-2 text-center">Capacity (L)</th>
            {MONTHS.map((m, i) => (
              <th key={m} className={`border border-slate-300 px-0 py-2 text-center ${`${year}-${String(i + 1).padStart(2, '0')}` > nowMonth ? 'text-slate-300' : ''}`}>
                {m}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {tanks.map((t) => (
            <tr key={t.id} className="hover:bg-slate-50/60">
              <th className="sticky left-0 z-10 border border-slate-300 bg-white px-2 py-1.5 text-left font-semibold text-slate-800">
                <span className="block truncate" title={t.name}>
                  {t.name}
                </span>
                {t.is_active === false && <span className="block text-[10px] font-normal text-slate-500">Not in use</span>}
              </th>
              <td className="border border-slate-300 bg-slate-50 px-1 py-1.5 text-center tabular-nums text-slate-700">{t.capacity_l ? n0(t.capacity_l) : '—'}</td>
              {MONTHS.map((m, i) => {
                const c = cell(t, i + 1)
                const open = onOpen ? () => onOpen(t, i + 1, c?.d || null) : undefined
                return (
                  <td
                    key={m}
                    onClick={open}
                    title={c ? says(t, c) : undefined}
                    className={`border border-slate-300 px-0.5 py-1 text-center tabular-nums ${c ? 'bg-emerald-50' : ''} ${open ? (c ? 'cursor-pointer hover:bg-emerald-100' : 'cursor-pointer hover:bg-sky-50') : ''}`}
                  >
                    {c && (
                      <>
                        <span className="block font-semibold text-slate-900">{c.litres != null ? `${n0(c.litres)} L` : '—'}</span>
                        {c.d.height_cm != null && <span className="block text-[10px] text-slate-500">{n1(c.d.height_cm)} cm</span>}
                      </>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-slate-100 font-semibold text-slate-700">
          <tr>
            <th className="sticky left-0 border border-slate-300 bg-slate-100 px-2 py-1.5 text-left uppercase tracking-wide text-slate-600">Total</th>
            <td className="border border-slate-300 px-1 py-1.5 text-center tabular-nums">{n0(tanks.reduce((s, t) => s + Number(t.capacity_l || 0), 0))}</td>
            {MONTHS.map((m, i) => {
              const cs = tanks.map((t) => cell(t, i + 1)).filter((c) => c && c.litres != null)
              return (
                <td key={m} className="border border-slate-300 px-0.5 py-1.5 text-center tabular-nums">
                  {cs.length ? `${n0(cs.reduce((s, c) => s + c.litres, 0))} L` : ''}
                </td>
              )
            })}
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

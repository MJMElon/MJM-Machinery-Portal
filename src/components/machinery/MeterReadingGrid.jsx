import { day } from '../../lib/format.js'
import { vehicleLabel } from '../../lib/diesel.js'
import { meterMonth } from '../../lib/machineryRecords.js'

// Machinery Record → Meter Reading, the month as a grid (like the Estate Fuel
// Record monthly table): every machine down the left, days 1–31 across, in
// each box the meter reading of that day; then the reading of the 1st day,
// the latest reading and the usage of the month (latest − 1st day).

const r1 = (v) => (v == null ? '' : String(Math.round(Number(v) * 10) / 10))
const n1 = (v) => Number(v || 0).toLocaleString('en-MY', { maximumFractionDigits: 1 })
const START_NOTE = {
  first: 'Reading on the 1st',
  before: 'No reading on the 1st: the last reading before the month',
  month: 'No reading on or before the 1st: the first reading of the month'
}

export default function MeterReadingGrid({ month, machines, readingsOf, onOpen }) {
  const [y, m] = month.split('-').map(Number)
  const days = new Date(y, m, 0).getDate()
  const dateOf = (d) => `${month}-${String(d).padStart(2, '0')}`
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
  const rows = machines.map((mc) => ({ mc, mm: meterMonth(readingsOf(mc.id), month) }))
  const total = rows.reduce((s, x) => s + (x.mm.usage || 0), 0)
  const says = (r) => `${day(r.reading_date)} · ${n1(r.reading)}${r.source ? ` · ${r.source}` : ''}${r.note ? ` · ${r.note}` : ''}`

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1700px] table-fixed border-collapse text-[11px]">
        <colgroup>
          <col style={{ width: '11rem' }} />
          <col style={{ width: '4.5rem' }} />
          {Array.from({ length: days }, (_, i) => (
            <col key={i} />
          ))}
          <col style={{ width: '4.5rem' }} />
          <col style={{ width: '4.5rem' }} />
        </colgroup>
        <thead className="bg-slate-100 text-slate-600">
          <tr className="font-semibold">
            <th className="sticky left-0 z-20 border border-slate-300 bg-slate-100 px-2 py-1.5 text-left">Machine</th>
            <th className="border border-slate-300 px-1 py-1.5 text-center">1st day</th>
            {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
              <th key={d} className={`border border-slate-300 px-0 py-1.5 text-center tabular-nums ${dateOf(d) > today ? 'text-slate-300' : ''}`}>
                {d}
              </th>
            ))}
            <th className="sticky right-[4.5rem] z-10 border border-slate-300 bg-slate-100 px-1 py-1.5 text-center">Latest</th>
            <th className="sticky right-0 z-10 border border-slate-300 bg-amber-50 px-1 py-1.5 text-center">Usage</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ mc, mm }) => (
            <tr key={mc.id} className="hover:bg-slate-50/60">
              <th className="sticky left-0 z-10 border border-slate-300 bg-white px-2 py-1 text-left font-semibold text-slate-800">
                <span className="block truncate" title={vehicleLabel(mc)}>
                  {vehicleLabel(mc)}
                </span>
                {mc.machine_type && <span className="block truncate text-[10px] font-normal text-slate-500">{mc.machine_type}</span>}
              </th>
              <td
                className={`border border-slate-300 bg-slate-50 px-0.5 py-1 text-center font-semibold tabular-nums ${mm.start && mm.start.from !== 'first' ? 'italic text-slate-500' : 'text-slate-800'}`}
                title={mm.start ? `${START_NOTE[mm.start.from]}\n${says(mm.start)}` : undefined}
              >
                {mm.start ? r1(mm.start.reading) : ''}
              </td>
              {Array.from({ length: days }, (_, i) => i + 1).map((d) => {
                const r = mm.days.get(d)
                const open = onOpen ? () => onOpen(mc, dateOf(d)) : undefined
                return (
                  <td
                    key={d}
                    onClick={open}
                    title={r ? says(r) : undefined}
                    className={`overflow-hidden border border-slate-300 px-0 py-1 text-center text-[10px] font-semibold tabular-nums tracking-tighter text-slate-900 ${r ? 'bg-emerald-50' : ''} ${open ? (r ? 'cursor-pointer hover:bg-emerald-100' : 'cursor-pointer hover:bg-sky-50') : ''}`}
                  >
                    {r ? r1(r.reading) : ''}
                  </td>
                )
              })}
              <td className="sticky right-[4.5rem] z-10 border border-slate-300 bg-slate-50 px-0.5 py-1 text-center font-semibold tabular-nums text-slate-800" title={mm.latest ? says(mm.latest) : undefined}>
                {mm.latest ? r1(mm.latest.reading) : ''}
              </td>
              <td className={`sticky right-0 z-10 border border-slate-300 bg-amber-50 px-0.5 py-1 text-center font-bold tabular-nums ${mm.usage < 0 ? 'text-red-600' : 'text-slate-900'}`} title={mm.usage < 0 ? 'The latest reading is lower than the 1st day: check the readings' : undefined}>
                {mm.usage == null ? '' : n1(mm.usage)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-slate-100 font-semibold text-slate-700">
          <tr>
            <th className="sticky left-0 border border-slate-300 bg-slate-100 px-2 py-1.5 text-left uppercase tracking-wide text-slate-600" colSpan={1}>
              Total
            </th>
            <td colSpan={days + 1} className="border border-slate-300" />
            <td className="sticky right-[4.5rem] z-10 border border-slate-300 bg-slate-100" />
            <td className="sticky right-0 z-10 border border-slate-300 bg-amber-50 px-0.5 py-1 text-center font-bold tabular-nums text-slate-900">{n1(total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

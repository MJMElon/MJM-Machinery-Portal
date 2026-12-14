import { day } from '../../lib/format.js'
import { vehicleLabel } from '../../lib/diesel.js'

// Estate Fuel Record, the month as a grid (the same format as the fleet card Usage table):
// every machine down the left, days 1–31 across, and in each box the litres filled that day
// (the records keyed in from Mantap, or added here). A box with records: hover to read them,
// click to open the record (one record) when the person may edit.

const n3 = (v) => Number(v || 0).toLocaleString('en-MY', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
// day boxes are narrow: up to 3 decimals without trailing zeros (86, 90.5, 76.335)
const nBox = (v) => String(Math.round(Number(v || 0) * 1000) / 1000)
const sumL = (rs) => rs.reduce((s, r) => s + Number(r.litres || 0), 0)

export default function FuelRecordGrid({ month, machines, records, onOpen }) {
  const [y, m] = month.split('-').map(Number)
  const days = new Date(y, m, 0).getDate()
  const dateOf = (d) => `${month}-${String(d).padStart(2, '0')}`
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
  const list = records.filter((r) => r.record_date?.startsWith(month))
  const at = new Map() // `${machine}|${date}` → records
  for (const r of list) {
    const k = `${r.machine_id}|${r.record_date}`
    at.set(k, [...(at.get(k) || []), r])
  }
  const says = (rs) =>
    rs.map((r) => `${day(r.record_date)} · ${n3(r.litres)} L${r.issued_by ? ` · by ${r.issued_by}` : ''}${r.remark ? ` · ${r.remark}` : ''}`).join('\n')

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] table-fixed border-collapse text-[11px]">
        <colgroup>
          <col style={{ width: '11rem' }} />
          {Array.from({ length: days }, (_, i) => (
            <col key={i} />
          ))}
          <col style={{ width: '5.5rem' }} />
        </colgroup>
        <thead className="bg-slate-100 text-slate-600">
          <tr className="font-semibold">
            <th className="sticky left-0 z-20 border border-slate-300 bg-slate-100 px-2 py-1.5 text-left">Machine</th>
            {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
              <th key={d} className={`border border-slate-300 px-0 py-1.5 text-center tabular-nums ${dateOf(d) > today ? 'text-slate-300' : ''}`}>
                {d}
              </th>
            ))}
            <th className="border border-slate-300 px-1 py-1.5 text-center">Total (L)</th>
          </tr>
        </thead>
        <tbody>
          {machines.map((mc) => {
            const mine = list.filter((r) => r.machine_id === mc.id)
            return (
              <tr key={mc.id} className="hover:bg-slate-50/60">
                <th className="sticky left-0 z-10 border border-slate-300 bg-white px-2 py-1 text-left font-semibold text-slate-800">
                  <span className="block truncate" title={vehicleLabel(mc)}>
                    {vehicleLabel(mc)}
                  </span>
                  {mc.machine_type && <span className="block truncate text-[10px] font-normal text-slate-500">{mc.machine_type}</span>}
                </th>
                {Array.from({ length: days }, (_, i) => i + 1).map((d) => {
                  const rs = at.get(`${mc.id}|${dateOf(d)}`) || []
                  const open = rs.length && onOpen ? () => onOpen(rs) : undefined
                  return (
                    <td
                      key={d}
                      onClick={open}
                      title={rs.length ? says(rs) : undefined}
                      className={`border border-slate-300 px-0 py-1 text-center font-semibold tabular-nums text-slate-900 ${rs.length ? 'bg-emerald-50' : ''} ${open ? 'cursor-pointer hover:bg-emerald-100' : ''}`}
                    >
                      {rs.length ? nBox(sumL(rs)) : ''}
                    </td>
                  )
                })}
                <td className="whitespace-nowrap border border-slate-300 bg-slate-50 px-1 py-1 text-center text-[10.5px] font-semibold tabular-nums text-slate-800">
                  {mine.length ? n3(sumL(mine)) : ''}
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot className="bg-slate-100 font-semibold text-slate-700">
          <tr>
            <th className="sticky left-0 border border-slate-300 bg-slate-100 px-2 py-1.5 text-left uppercase tracking-wide text-slate-600">Total</th>
            {Array.from({ length: days }, (_, i) => i + 1).map((d) => {
              const rs = list.filter((r) => r.record_date === dateOf(d) && machines.some((mc) => mc.id === r.machine_id))
              const v = sumL(rs)
              return (
                <td key={d} title={rs.length ? `${n3(v)} L` : undefined} className="overflow-hidden whitespace-nowrap border border-slate-300 px-0 py-1 text-center text-[10px] tabular-nums tracking-tighter">
                  {rs.length ? nBox(v) : ''}
                </td>
              )
            })}
            <td className="whitespace-nowrap border border-slate-300 px-1 py-1 text-center text-[10.5px] font-bold tabular-nums text-slate-900">
              {n3(sumL(list.filter((r) => machines.some((mc) => mc.id === r.machine_id))))}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { money, num } from '../../lib/format.js'
import { FUEL_COLORS } from './FuelDashboard.jsx'

// "All drivers" charts of the Light Vehicle Fuel Usage Dashboard (Fuel Usage
// Report, HQ Vehicle tab, Chart view): every driver in one chart, driver name
// along the bottom, one chart in litres and one in RM, for one whole year
// (January – December). Bars are split fleet card (blue) / cash (orange), as
// in the rest of the report; each chart carries its own legend.
// rows: receipts that pass the filters: { fill_date, litres, amount, source: 'card' | 'cash', driver, vehicle_id }

const PARTS = [
  { key: 'card', color: FUEL_COLORS.card, label: 'Fleet card (KPDN)' },
  { key: 'cash', color: FUEL_COLORS.cash, label: 'Cash' }
]
const METRICS = [
  { key: 'litres', title: 'Fuel usage (Litre)', unit: 'Litre', fmt: (v) => `${num(v, 1)} L` },
  { key: 'amount', title: 'Fuel expenses (RM)', unit: 'RM', fmt: money }
]
const PER_SHEET = 10 // drivers on one printed chart
const PRINT_W = 700 // about the width of A4 portrait inside the margins
const GRID = '#e2e8f0'
const AXIS = '#cbd5e1'
const INK = '#334155'
const MUTED = '#64748b'

const zero = () => ({ litres: { card: 0, cash: 0 }, amount: { card: 0, cash: 0 } })
const total = (m) => m.card + m.cash
const short = (v) => (v >= 10000 ? `${(v / 1000).toFixed(v >= 100000 ? 0 : 1)}k` : v >= 100 ? num(v, 0) : num(v, 1))

function niceTop(max) {
  if (!(max > 0)) return { top: 1, step: 1 }
  const raw = max / 4
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / p
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p
  return { top: Math.ceil(max / step) * step, step }
}

/** The real width of a box, so charts are drawn at their true size (text stays readable). */
function useWidth(initial = 600) {
  const ref = useRef(null)
  const [w, setW] = useState(initial)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

/** One stacked bar (bottom part first): 2px gap between the parts, rounded only at the top end. */
function StackBar({ x, w, parts, y }) {
  let acc = 0
  const live = parts.filter((p) => p.v > 0)
  return live.map((p, i) => {
    const y0 = y(acc)
    acc += p.v
    const isTop = i === live.length - 1
    const y1 = y(acc) + (isTop ? 0 : 2)
    const h = Math.max(0, y0 - y1)
    if (h <= 0) return null
    const r = isTop ? Math.min(4, w / 2, h) : 0
    return <path key={p.key} fill={p.color} d={`M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`} />
  })
}

// Width of a label in px (10px text in the page's font); about 6px a letter when it cannot be measured.
let pen = null
function textW(t) {
  try {
    if (!pen) {
      pen = document.createElement('canvas').getContext('2d')
      pen.font = `10px ${getComputedStyle(document.body).fontFamily}`
    }
    return pen.measureText(t).width
  } catch {
    return t.length * 6
  }
}
/** A driver name on up to two lines, each no wider than `max` px (cut with … when it is longer). */
function nameLines(name, max) {
  const words = String(name).split(/\s+/).filter(Boolean)
  const lines = ['']
  for (let i = 0; i < words.length; i++) {
    const cur = lines[lines.length - 1]
    if (!cur) lines[lines.length - 1] = words[i]
    else if (textW(`${cur} ${words[i]}`) <= max) lines[lines.length - 1] = `${cur} ${words[i]}`
    else if (lines.length < 2) lines.push(words[i])
    else {
      lines[1] = `${lines[1]} ${words[i]}`
      break
    }
  }
  return lines.map((l) => {
    if (textW(l) <= max) return l
    let cut = l
    while (cut.length > 1 && textW(`${cut}…`) > max) cut = cut.slice(0, -1)
    return `${cut.trimEnd()}…`
  })
}

function Tip({ title, sub, rows, style }) {
  return (
    <div data-noprint className="pointer-events-none absolute z-20 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] leading-4 shadow-lg" style={style}>
      <p className="font-semibold text-slate-800">{title}</p>
      {sub && <p className="text-slate-500">{sub}</p>}
      {rows.map((r, i) =>
        r.head ? (
          <p key={i} className="mt-1 font-semibold text-slate-800">
            <span className="tabular-nums">{r.value}</span> <span className="font-normal text-slate-500">{r.head}</span>
          </p>
        ) : (
          <p key={i} className="flex items-center gap-1.5 text-slate-600">
            <span className="inline-block h-0.5 w-2.5 rounded" style={{ background: r.color }} />
            <span className="font-medium tabular-nums text-slate-800">{r.value}</span> {r.label}
          </p>
        )
      )}
    </div>
  )
}

/** All drivers in one chart: driver name along the bottom, one bar each. */
// width: a fixed width (the printout); scaleMax / sumAll: the highest bar and the total of ALL
// drivers when this chart shows only some of them (the printout puts 10 drivers on a chart).
function DriversChart({ drivers, metric, year, width, scaleMax, sumAll, part, cardOnly }) {
  // cardOnly (Fleet Card Vehicle tab): there is no cash, so the legend and the tooltip leave it out
  const shown = cardOnly ? PARTS.filter((p) => p.key === 'card') : PARTS
  const [box, liveW] = useWidth(700)
  const boxW = width || liveW
  const [hover, setHover] = useState(null)
  const [seen, setSeen] = useState({ l: 0, w: 700 }) // the part of a wide chart on screen (it scrolls sideways)
  const point = (i) => {
    setSeen({ l: box.current?.scrollLeft || 0, w: box.current?.clientWidth || boxW })
    setHover(i)
  }
  const padL = 46
  const padR = 8
  const padT = 18
  const padB = 34
  const H = 250
  const slot = Math.max(58, Math.min(120, (boxW - padL - padR) / Math.max(1, drivers.length)))
  const W = Math.max(boxW, padL + padR + slot * drivers.length)
  const innerH = H - padT - padB
  const { top, step } = niceTop(scaleMax ?? Math.max(0, ...drivers.map((d) => total(d[metric.key]))))
  const y = (v) => padT + innerH - (v / top) * innerH
  const barW = Math.min(24, slot * 0.5)
  const ticks = []
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v)
  const sum = sumAll ?? drivers.reduce((s, d) => s + total(d[metric.key]), 0)
  const h = hover != null ? drivers[hover] : null
  const hx = hover != null ? padL + hover * slot + slot / 2 : 0
  return (
    <div className="print-keep min-w-0 rounded-xl border border-slate-200 bg-white p-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="text-sm font-bold text-slate-800">
          {metric.title}
          {part && <span className="ml-2 text-xs font-normal text-slate-500">{part}</span>}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
          {shown.map((p) => (
            <span key={p.key} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} /> {p.label}
            </span>
          ))}
          <span className="text-xs">
            Total <span className="font-semibold tabular-nums text-slate-800">{metric.fmt(sum)}</span>
          </span>
        </div>
      </div>
      <div ref={box} className="overflow-x-auto">
        <div className="dash-plot relative" style={{ width: W }}>
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${metric.title} by driver, ${year}`} onMouseLeave={() => setHover(null)}>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} stroke={v === 0 ? AXIS : GRID} strokeWidth="1" />
                <text x={padL - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill={MUTED} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {top >= 10000 ? `${num(v / 1000, 1)}K` : num(v, 1)}
                </text>
              </g>
            ))}
            {drivers.map((d, i) => {
              const m = d[metric.key]
              const t = total(m)
              const x0 = padL + i * slot
              return (
                <g key={d.id} tabIndex={0} onMouseEnter={() => point(i)} onTouchStart={() => point(i)} onFocus={() => point(i)} onBlur={() => setHover(null)} style={{ outline: 'none' }}>
                  <rect x={x0} y={0} width={slot} height={H} rx="4" fill={hover === i ? '#f1f5f9' : 'transparent'} />
                  <StackBar x={x0 + (slot - barW) / 2} w={barW} y={y} parts={PARTS.map((p) => ({ ...p, v: m[p.key] }))} />
                  {t > 0 && (
                    <text x={x0 + slot / 2} y={y(t) - 4} textAnchor="middle" fontSize="10" fontWeight="600" fill={INK}>
                      {short(t)}
                    </text>
                  )}
                  {nameLines(d.name, slot - 6).map((l, k) => (
                    <text key={k} x={x0 + slot / 2} y={H - padB + 13 + k * 11} textAnchor="middle" fontSize="10" fill={INK}>
                      {l}
                    </text>
                  ))}
                </g>
              )
            })}
          </svg>
          {h && (
            <Tip
              title={h.name}
              sub={h.cars.join(', ') || undefined}
              rows={[...shown.map((p) => ({ color: p.color, value: metric.fmt(h[metric.key][p.key]), label: p.label })), { head: 'total', value: metric.fmt(total(h[metric.key])) }]}
              // beside the bar; on a narrow screen in the far corner of what is on screen, so it is never cut off
              style={
                hx - seen.l < seen.w / 2
                  ? seen.w >= 520
                    ? { left: hx + barW / 2 + 8, top: 4 }
                    : { right: W - (seen.l + seen.w) + 4, top: 4 }
                  : seen.w >= 520
                    ? { right: W - hx + barW / 2 + 8, top: 4 }
                    : { left: seen.l + 4, top: 4 }
              }
            />
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * rows: receipts that pass the report's filters; year: the year shown.
 * nameOf(driverId | 'none') → name; regOf(vehicleId) → reg no. ('' when unknown);
 * always: driver ids to show even with no fuel in the year (the ticked drivers).
 */
export default function DriverCharts({ rows, year, nameOf, regOf, always = [], cardOnly = false }) {
  const drivers = useMemo(() => {
    const by = new Map()
    const get = (id) => {
      if (!by.has(id)) by.set(id, { id, name: nameOf(id), ...zero(), carL: new Map() })
      return by.get(id)
    }
    for (const id of always) get(id)
    for (const r of rows) {
      if (Number(String(r.fill_date || '').slice(0, 4)) !== year) continue
      const g = get(r.driver || 'none')
      const part = r.source === 'cash' ? 'cash' : 'card'
      const l = Number(r.litres) || 0
      g.litres[part] += l
      g.amount[part] += Number(r.amount) || 0
      const reg = regOf(r.vehicle_id)
      if (reg) g.carL.set(reg, (g.carL.get(reg) || 0) + l)
    }
    return [...by.values()]
      .map((g) => ({ ...g, cars: [...g.carL.entries()].sort((a, b) => b[1] - a[1]).map(([reg]) => reg) }))
      .sort((a, b) => total(b.litres) - total(a.litres) || total(b.amount) - total(a.amount) || a.name.localeCompare(b.name))
  }, [rows, year, always.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps

  if (drivers.length === 0) return <p className="m-4 rounded-xl border border-dashed border-slate-300 bg-white py-8 text-center text-sm text-slate-500">No fuel receipt in {year} for this filter.</p>
  // The printout (A4 portrait): 10 drivers on a chart, as many charts as needed, all on the same scale.
  const sheets = []
  for (let i = 0; i < drivers.length; i += PER_SHEET) sheets.push(drivers.slice(i, i + PER_SHEET))
  const all = (key) => ({ scaleMax: Math.max(0, ...drivers.map((d) => total(d[key]))), sumAll: drivers.reduce((t, d) => t + total(d[key]), 0) })
  return (
    <>
      <div className={`dash-screen grid gap-3 p-4 ${drivers.length <= 8 ? 'xl:grid-cols-2' : ''}`}>
        {METRICS.map((metric) => (
          <DriversChart key={metric.key} drivers={drivers} metric={metric} year={year} cardOnly={cardOnly} />
        ))}
      </div>
      <div className="dash-print hidden" aria-hidden="true">
        {METRICS.flatMap((metric) =>
          sheets.map((some, i) => (
            <DriversChart
              cardOnly={cardOnly}
              key={`${metric.key}${i}`}
              drivers={some}
              metric={metric}
              year={year}
              width={PRINT_W}
              {...all(metric.key)}
              part={sheets.length > 1 ? `drivers ${i * PER_SHEET + 1} – ${i * PER_SHEET + some.length} of ${drivers.length}` : ''}
            />
          ))
        )}
      </div>
    </>
  )
}

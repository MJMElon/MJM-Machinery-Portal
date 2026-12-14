import { useEffect, useRef, useState } from 'react'

// One button for a date range, like booking a flight: a click opens a calendar
// (two months side by side; one on a phone). Click the first day, then the last day.
// Quick picks on the left. value / onChange use 'YYYY-MM-DD' strings ('' = open end).

const pad = (n) => String(n).padStart(2, '0')
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const nice = (s) => (s ? `${Number(s.slice(8, 10))} ${SHORT[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}` : '')
const todayIso = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10) // Malaysia
const addMonths = (y, m, n) => {
  const t = y * 12 + m + n
  return [Math.floor(t / 12), ((t % 12) + 12) % 12]
}
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate()

function presets() {
  const t = todayIso()
  const y = Number(t.slice(0, 4))
  const m = Number(t.slice(5, 7)) - 1
  const [ly, lm] = addMonths(y, m, -1)
  const [qy, qm] = addMonths(y, m, -2)
  return [
    ['This month', iso(y, m, 1), t],
    ['Last month', iso(ly, lm, 1), iso(ly, lm, lastDay(ly, lm))],
    ['Last 3 months', iso(qy, qm, 1), t],
    ['This year', `${y}-01-01`, t],
    ['Last year', `${y - 1}-01-01`, `${y - 1}-12-31`]
  ]
}

export default function DateRangePicker({ from, to, onChange, className = '' }) {
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState(from)
  const [end, setEnd] = useState(to)
  const [hover, setHover] = useState('')
  const [view, setView] = useState(() => {
    const s = from || todayIso()
    return [Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1]
  })
  const [pos, setPos] = useState(null)
  const btn = useRef(null)
  const box = useRef(null)
  const wide = typeof window !== 'undefined' && window.innerWidth >= 640

  useEffect(() => {
    if (!open) return
    const away = (e) => box.current && !box.current.contains(e.target) && btn.current && !btn.current.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    window.addEventListener('resize', () => setOpen(false), { once: true })
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const toggle = () => {
    if (open) return setOpen(false)
    const r = btn.current.getBoundingClientRect()
    const w = wide ? 700 : Math.min(window.innerWidth - 16, 340)
    setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), width: w })
    setStart(from)
    setEnd(to)
    setHover('')
    const s = from || todayIso()
    // the end month on the right when the range ends in a later month
    setView([Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1])
    setOpen(true)
  }

  // first click: the start; second click: the end (a day before the start starts again)
  const pick = (d) => {
    if (!start || end || d < start) {
      setStart(d)
      setEnd('')
      return
    }
    setEnd(d)
  }
  const apply = (s, e) => {
    onChange(s, e)
    setOpen(false)
  }

  const t = todayIso()
  const shownEnd = end || (start && hover && hover >= start ? hover : '')
  const month = (y, m) => {
    const first = new Date(y, m, 1).getDay() // 0 = Sunday
    const lead = (first + 6) % 7 // weeks start on Monday
    const cells = [...Array(lead).fill(null), ...Array.from({ length: lastDay(y, m) }, (_, i) => i + 1)]
    return (
      <div className="w-full">
        <p className="mb-2 text-center text-sm font-bold text-slate-800">
          {MONTHS[m]} {y}
        </p>
        <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-slate-400">
          {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((w) => (
            <span key={w} className="py-1">
              {w}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7" onMouseLeave={() => setHover('')}>
          {cells.map((d, i) => {
            if (!d) return <span key={`x${i}`} />
            const s = iso(y, m, d)
            const isStart = s === start
            const isEnd = s === shownEnd
            const inside = start && shownEnd && s > start && s < shownEnd
            const edge = isStart || isEnd
            return (
              <div
                key={s}
                className={`py-0.5 ${inside ? 'bg-brand/10' : ''} ${isStart && shownEnd && shownEnd !== start ? 'rounded-l-full bg-brand/10' : ''} ${isEnd && start && shownEnd !== start ? 'rounded-r-full bg-brand/10' : ''}`}
              >
                <button
                  type="button"
                  onClick={() => pick(s)}
                  onMouseEnter={() => setHover(s)}
                  className={`mx-auto flex h-9 w-9 items-center justify-center rounded-full text-sm tabular-nums ${
                    edge ? 'bg-brand font-bold text-white' : s === t ? 'font-bold text-brand ring-1 ring-brand/40 hover:bg-slate-100' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {d}
                </button>
              </div>
            )
          })}
        </div>
      </div>
    )
  }
  const [ny, nm] = addMonths(view[0], view[1], 1)

  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={toggle}
        className={`inline-flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 hover:border-slate-500 ${className}`}
        aria-label="Date range"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-slate-500">
          <rect x="3" y="4.5" width="18" height="16.5" rx="2" />
          <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
        </svg>
        <span className="whitespace-nowrap">
          {from ? nice(from) : 'Start'} <span className="text-slate-400">→</span> {to ? nice(to) : 'Today'}
        </span>
      </button>
      {open && (
        <div ref={box} style={{ position: 'fixed', top: pos.top, left: pos.left, width: pos.width, zIndex: 70 }} className="rounded-2xl border border-slate-200 bg-white p-3 shadow-2xl">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="flex flex-wrap gap-1.5 sm:w-32 sm:flex-col sm:border-r sm:border-slate-100 sm:pr-3">
              {presets().map(([label, s, e]) => (
                <button key={label} type="button" onClick={() => apply(s, e)} className={`rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold ${from === s && to === e ? 'bg-brand text-white' : 'bg-slate-50 text-slate-700 hover:bg-slate-100'}`}>
                  {label}
                </button>
              ))}
            </div>
            <div className="min-w-0 flex-1">
              <div className="relative flex gap-4">
                <button type="button" onClick={() => setView(addMonths(view[0], view[1], -1))} className="absolute left-0 top-0 flex h-7 w-7 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100" aria-label="Previous month">
                  ‹
                </button>
                <button type="button" onClick={() => setView(addMonths(view[0], view[1], 1))} className="absolute right-0 top-0 flex h-7 w-7 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100" aria-label="Next month">
                  ›
                </button>
                {month(view[0], view[1])}
                {wide && month(ny, nm)}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                <span className="text-sm text-slate-600">
                  {start ? <b className="font-semibold text-slate-900">{nice(start)}</b> : 'Pick the first day'}
                  {start && (
                    <>
                      {' '}
                      → {end ? <b className="font-semibold text-slate-900">{nice(end)}</b> : <span className="text-slate-400">pick the last day</span>}
                    </>
                  )}
                </span>
                <span className="flex-1" />
                <button type="button" onClick={() => setOpen(false)} className="h-9 rounded-lg px-3 text-sm font-semibold text-slate-600 hover:bg-slate-100">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!start}
                  onClick={() => apply(start, end || start)}
                  className="h-9 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-40"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

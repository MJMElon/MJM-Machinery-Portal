import { useEffect, useState } from 'react'
import { Card } from '../ui.jsx'
import { fleetCardsOverview, myFleetCards, myFleetCardsAll } from '../../lib/diesel.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { day, money, monthLabel, num } from '../../lib/format.js'

// Fuel Manage main page → My fleet card: for each fleet card the signed-in
// person is a driver on, a meter of this month's subsidy quota (Fleet Card
// Manage) against the litres used on the card so far, and the card's latest
// purchases — so the driver knows whether to fill up with the card.
// admin (Fuel Manage admin or super admin): "Fleet card usage" instead — every
// fleet card of the company, this month, in one box (FleetCardsOverview below;
// migration 20270115). Without that migration they see their own cards as before.
export function MyFleetCards({ company, admin = false }) {
  const [cards, setCards] = useState(null)
  const [all, setAll] = useState(null) // every card of the company (admins)
  useEffect(() => {
    let live = true
    setCards(null)
    setAll(null)
    ;(admin ? fleetCardsOverview(company.id) : Promise.resolve(null)).then((o) => {
      if (!live) return
      if (o) return setAll(o)
      // my cards of every company (older database: this company only)
      myFleetCardsAll().then((c) => (c ? live && setCards(c) : myFleetCards(company.id).then((x) => live && setCards(x))))
    })
    return () => {
      live = false
    }
  }, [company.id, admin])

  if (all) return <FleetCardsOverview company={company} cards={all} />
  return <MyCards company={company} cards={cards} />
}

// The driver's own cards, of every company: the company's full name above the reg no.;
// a card of another company has a button to switch there (its fuel is claimed there).
function MyCards({ company, cards }) {
  const { companies, select } = useCompany()
  if (!cards) return null // loading, or the database function is not there yet
  if (!cards.length)
    return <p className="mx-auto mb-3 max-w-3xl text-center text-xs text-slate-400">You are not a driver on any fleet card.</p>

  return (
    <div className="mx-auto mb-3 max-w-3xl space-y-3">
      {cards.map((c) => (
        <Card key={c.id} className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5">
            {/* the card's company, full name, above */}
            <p className="w-full text-xs font-semibold uppercase tracking-wide text-slate-500">
              {c.company_name || company.name}
              {c.company_id && c.company_id !== company.id && (companies || []).some((x) => x.id === c.company_id) && (
                <button type="button" onClick={() => select(c.company_id)} className="ml-2 rounded-full bg-brand-light px-2 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-brand-dark hover:bg-brand/20" title="Its fuel is claimed in that company">
                  Switch to this company to claim
                </button>
              )}
            </p>
            <h3 className="font-semibold text-slate-800">My fleet card</h3>
            {/* vehicle reg no. first, then the fleet card number in grey */}
            {c.vehicle && <span className="font-bold tracking-wide text-brand-dark">{c.vehicle}</span>}
            <span className={c.vehicle ? 'text-sm text-slate-500' : 'font-bold tracking-wide text-brand-dark'}>{c.card_no}</span>
            {c.provider && <span className="text-sm text-slate-500">· {c.provider}</span>}
            {c.status !== 'active' && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold capitalize text-amber-800">{c.status}</span>
            )}
          </div>
          <div className="grid gap-4 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
            <Meter quota={c.quota_litres == null ? null : Number(c.quota_litres)} used={Number(c.used_litres || 0)} month={c.month} />
            <Recent rows={c.recent || []} />
          </div>
        </Card>
      ))}
    </div>
  )
}

// How full a card's month is: green to 70 % of the quota, amber to 90 %, red after.
const tone = (pct) => (pct == null ? { bar: '#64748b', text: 'text-slate-600' } : pct >= 90 ? { bar: '#dc2626', text: 'text-red-600' } : pct >= 70 ? { bar: '#d97706', text: 'text-amber-700' } : { bar: '#16a34a', text: 'text-emerald-700' })

// Fuel Manage admins: every fleet card of the company, this month. One tile a card —
// vehicle and card no., a bar of the litres used against the month's quota, what is
// left, RM used and the last purchase. The fullest cards first. Click a tile for the
// card's latest purchases.
function FleetCardsOverview({ company, cards }) {
  const [open, setOpen] = useState(null) // card id whose purchases are shown
  const rows = cards
    .map((c) => {
      const quota = c.quota_litres == null ? null : Number(c.quota_litres)
      const used = Number(c.used_litres || 0)
      return { ...c, quota, used, pct: quota ? (used / quota) * 100 : null }
    })
    .sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || b.used - a.used || String(a.vehicle || a.card_no).localeCompare(String(b.vehicle || b.card_no)))
  const month = rows[0]?.month

  return (
    <Card className="mx-auto mb-3 max-w-3xl overflow-hidden">
      <div className="border-b border-slate-100 px-4 py-2.5 text-center">
        <h3 className="font-semibold text-slate-800">Fleet Card Usage in {month ? monthLabel(month) : company.name}</h3>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-slate-400">No fleet card in use in {company.name} yet.</p>
      ) : (
        <div className="grid items-start gap-3 p-3 sm:grid-cols-2">
          {rows.map((c) => {
            const t = tone(c.pct)
            const left = c.quota != null ? c.quota - c.used : null
            const shown = open === c.id
            return (
              <div key={c.id} className={`rounded-xl border bg-white ${shown ? 'border-brand' : 'border-slate-200'}`}>
                <div className="block w-full px-3 pt-2.5 pb-1.5 text-left">
                  <span className="block truncate text-[11px] font-semibold uppercase tracking-wide text-slate-900">{company.name}</span>
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-bold tracking-wide text-brand-dark">{c.vehicle || c.card_no}</span>
                    {c.vehicle && <span className="text-xs text-slate-500">{c.card_no}</span>}
                    {c.mine && <span className="rounded-full bg-brand-light px-1.5 py-0.5 text-[10px] font-semibold text-brand-dark">my card</span>}
                    {c.status !== 'active' && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold capitalize text-amber-800">{c.status}</span>}
                    <span className={`ml-auto text-sm font-bold tabular-nums ${t.text}`}>{c.pct == null ? `${num(c.used, 0)} L` : `${Math.round(c.pct)}%`}</span>
                  </span>
                  {/* litres used against the month's quota */}
                  <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-slate-200" role="img" aria-label={c.pct == null ? `${num(c.used, 2)} litres used, no quota set` : `${Math.round(c.pct)}% of the quota used`}>
                    <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(c.pct ?? 0, 100))}%`, background: t.bar }} />
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-slate-600">
                    <span>
                      <b className="tabular-nums text-slate-800">{num(c.used, 2)} L</b>
                      {c.quota != null && <> of {num(c.quota, 0)} L</>} · <span className="tabular-nums">{money(Number(c.used_amount || 0))}</span>
                    </span>
                    {c.quota == null ? (
                      <span className="text-slate-400">No quota set</span>
                    ) : left >= 0 ? (
                      <span className="font-semibold text-emerald-700">{num(left, 2)} L left</span>
                    ) : (
                      <span className="font-semibold text-red-600">{num(-left, 2)} L over the quota</span>
                    )}
                  </span>
                </div>
                {/* Details ›: the latest purchases (date, driver, litres) only when opened */}
                <button
                  type="button"
                  onClick={() => setOpen(shown ? null : c.id)}
                  aria-expanded={shown}
                  className="flex w-full items-center gap-1 border-t border-slate-100 px-3 py-1.5 text-left text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-brand-dark"
                >
                  <span className={`inline-block transition-transform ${shown ? 'rotate-90' : ''}`} aria-hidden="true">
                    ›
                  </span>
                  Details
                </button>
                {shown && (
                  <div className="border-t border-slate-100 px-3 py-2.5">
                    <Recent rows={c.recent || []} title={false} />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}

// A car-style meter: 0 – 100 % of the month's quota, with a needle.
function Meter({ quota, used, month }) {
  const pct = quota ? (used / quota) * 100 : null
  const shown = Math.max(0, Math.min(pct ?? 0, 100))
  const color = pct == null ? '#64748b' : pct >= 90 ? '#dc2626' : pct >= 70 ? '#d97706' : '#16a34a'
  // Half circle from the left (0 %) to the right (100 %)
  const R = 80
  const C = { x: 100, y: 100 }
  const point = (p, r = R) => {
    const a = Math.PI * (1 - p / 100)
    return [C.x + r * Math.cos(a), C.y - r * Math.sin(a)]
  }
  const arc = (from, to) => {
    const [x1, y1] = point(from)
    const [x2, y2] = point(to)
    return `M ${x1} ${y1} A ${R} ${R} 0 0 1 ${x2} ${y2}` // never more than half a circle
  }
  const [nx, ny] = point(shown, R - 18)
  const left = quota != null ? quota - used : null

  return (
    <div className="flex flex-col items-center">
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{monthLabel(month)} quota</p>
      <svg viewBox="0 0 200 140" className="w-full max-w-[240px]" role="img" aria-label={pct == null ? `${num(used, 2)} litres used` : `${Math.round(pct)}% of the quota used`}>
        <path d={arc(0, 100)} fill="none" stroke="#e2e8f0" strokeWidth="16" strokeLinecap="round" />
        {/* zones: green to 70 %, amber to 90 %, red after */}
        <path d={arc(70, 90)} fill="none" stroke="#fde68a" strokeWidth="4" opacity="0.9" />
        <path d={arc(90, 100)} fill="none" stroke="#fecaca" strokeWidth="4" opacity="0.9" />
        {shown > 0 && <path d={arc(0, Math.max(shown, 0.5))} fill="none" stroke={color} strokeWidth="16" strokeLinecap="round" />}
        {[0, 25, 50, 75, 100].map((t) => {
          const [x1, y1] = point(t, R + 11)
          const [x2, y2] = point(t, R + 5)
          return <line key={t} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#94a3b8" strokeWidth="1.5" />
        })}
        <line x1={C.x} y1={C.y} x2={nx} y2={ny} stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
        <circle cx={C.x} cy={C.y} r="6" fill="#0f172a" />
        <text x={C.x} y={C.y + 34} textAnchor="middle" fontSize="22" fontWeight="700" fill={color}>
          {pct == null ? `${num(used, 0)} L` : `${Math.round(pct)}%`}
        </text>
        <text x="20" y="114" textAnchor="middle" fontSize="9" fill="#94a3b8">0</text>
        <text x="180" y="114" textAnchor="middle" fontSize="9" fill="#94a3b8">{quota != null ? `${num(quota, 0)} L` : ''}</text>
      </svg>
      <p className="mt-1 text-sm text-slate-700">
        Used <b className="tabular-nums">{num(used, 2)} L</b>
        {quota != null && (
          <>
            {' '}of <b className="tabular-nums">{num(quota, 2)} L</b>
          </>
        )}
      </p>
      {quota == null ? (
        <p className="text-xs text-slate-400">No subsidy quota set for this card</p>
      ) : left >= 0 ? (
        <p className="text-xs font-semibold text-emerald-700">{num(left, 2)} L left this month</p>
      ) : (
        <p className="text-xs font-semibold text-red-600">{num(-left, 2)} L over the quota</p>
      )}
    </div>
  )
}

// Last purchases: Date, Driver, Litre (the vehicle is in the card heading).
// The headings stay when there is no purchase yet.
function Recent({ rows, title = true }) {
  return (
    <div>
      {title && <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Last purchases on this card</p>}
      <p className="mb-1.5 text-[10px] text-slate-400">(Data Linked from Fuel Station Portal)</p>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
            <th className="py-1.5 pr-2 font-medium">Date</th>
            <th className="py-1.5 pr-2 font-medium">Driver</th>
            <th className="py-1.5 text-right font-medium">Litre</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={3} className="py-6 text-center text-sm text-slate-400">
                No purchase yet.
              </td>
            </tr>
          ) : (
            rows.map((r, i) => (
              <tr key={i}>
                <td className="whitespace-nowrap py-1.5 pr-2 text-slate-600">{day(r.fill_date)}</td>
                <td className="py-1.5 pr-2 text-slate-800">{r.driver || '—'}</td>
                <td className="py-1.5 text-right font-semibold tabular-nums">{num(r.litres, 2)} L</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}

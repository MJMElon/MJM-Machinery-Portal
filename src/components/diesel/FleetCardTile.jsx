import { Link } from 'react-router-dom'
import { CARD_STATUS } from '../../lib/diesel.js'
import { money, num } from '../../lib/format.js'

// A small fleet card picture: colours of the fuel station keyed in the card
// details (Fuel station), card number, vehicle and status; at the bottom of
// the picture this month's litres against the subsidy quota (with a bar) and
// the RM card balance. Clicking it opens the card.
const STATION_THEMES = [
  [/petronas|setel/i, 'from-teal-600 via-emerald-700 to-emerald-900'],
  [/shell/i, 'from-amber-400 via-orange-500 to-red-600'],
  [/petron/i, 'from-sky-600 via-blue-700 to-indigo-900'],
  [/caltex/i, 'from-rose-600 via-red-700 to-slate-900'],
  [/bhp/i, 'from-orange-500 via-amber-600 to-yellow-700']
]
const theme = (provider) => STATION_THEMES.find(([re]) => re.test(provider || ''))?.[1] || 'from-slate-600 via-slate-700 to-slate-900'
// 7012345600019876 → 7012 3456 0001 9876
const spaced = (no) => (/\s/.test(no) ? no : String(no).replace(/(.{4})(?=.)/g, '$1 '))

export function FleetCardTile({ card, vehicle, usedL, balance, checklist, to, companyTag }) {
  const st = CARD_STATUS[card.status] || CARD_STATUS.active
  const off = ['cancelled', 'inactive'].includes(card.status)
  const quota = card.subsidy_litres != null ? Number(card.subsidy_litres) : null
  const pct = quota ? Math.min(100, (usedL / quota) * 100) : null
  const bar = pct == null ? '' : pct >= 90 ? 'bg-red-300' : pct >= 70 ? 'bg-amber-200' : 'bg-emerald-200'
  const live = card.status !== 'application'
  return (
    <Link to={to || `/diesel/cards/${card.id}`} className={`group block ${off ? 'opacity-60 grayscale' : ''}`} title="Open this fleet card">
      <div
        className={`relative aspect-[1.586] overflow-hidden rounded-xl bg-gradient-to-br ${theme(card.provider)} p-2.5 text-white shadow-sm transition group-hover:-translate-y-0.5 group-hover:shadow-xl`}
      >
        {/* soft shine */}
        <div className="pointer-events-none absolute -right-10 -top-12 h-28 w-28 rounded-full bg-white/10" />
        <div className="pointer-events-none absolute -bottom-14 -left-6 h-28 w-28 rounded-full bg-black/10" />
        <div className="relative flex h-full flex-col">
          <div className="flex items-start justify-between gap-2">
            <span className="min-w-0 truncate text-xs font-bold tracking-wide">
              {/* Consolidate view: the company short name before the station */}
              {companyTag && <span className="mr-1 rounded bg-white/25 px-1 py-px text-[10px]">{companyTag}</span>}
              {card.provider || 'Fleet card'}
            </span>
            <span className="shrink-0 rounded-full bg-white/20 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide backdrop-blur">{st.label}</span>
          </div>
          <div className="mt-auto">
            <p className="truncate font-mono text-[11px] font-semibold tracking-normal drop-shadow sm:text-[12.5px] sm:tracking-[0.06em]">
              {card.card_no ? spaced(card.card_no) : <span className="font-sans text-xs tracking-normal opacity-80">Not awarded yet</span>}
            </p>
            <div className="flex items-end justify-between gap-2 text-[10px]">
              <span className="truncate font-semibold uppercase tracking-wide opacity-90">{vehicle || 'No vehicle'}</span>
              {card.status === 'application' && checklist && <span className="shrink-0 opacity-90">{checklist}</span>}
            </div>
            {/* this month against the quota, and the card balance, on the card itself */}
            {live && (
              <div className="mt-1 rounded-md bg-black/20 px-1.5 py-1 text-[10px] leading-tight backdrop-blur-sm">
                <div className="flex flex-wrap items-center justify-between gap-x-1.5 tabular-nums">
                  <span className="whitespace-nowrap">
                    <b>{num(usedL, 3, 3)}</b>
                    {quota != null ? ` / ${num(quota, 0)} L` : ' L'}
                  </span>
                  {balance != null && <b className={`ml-auto shrink-0 ${balance < 0 ? 'text-red-200' : ''}`}>{money(balance)}</b>}
                </div>
                {pct != null && (
                  <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-white/25">
                    <div className={`h-full rounded-full ${bar}`} style={{ width: `${pct}%` }} />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </Link>
  )
}

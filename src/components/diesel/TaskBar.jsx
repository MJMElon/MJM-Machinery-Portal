import { useEffect, useRef, useState } from 'react'
import { IconBell, IconChevron } from '../icons.jsx'
import { useAuth } from '../../auth/AuthContext.jsx'
import { useLocation, useNavigate } from 'react-router-dom'
import { DieselClaimsIcon } from '../AppIcons.jsx'
import { listClaims, listTopups, myFuelTasks, useDieselAccess } from '../../lib/diesel.js'

// Fuel Manage reminders → a bell in the top bar (left of the e-mail) on every Fuel Manage page.
// A red count shows on the bell while there are reminders not read yet; opening the bell marks
// them read for today. A reminder still there the next day (not done yet) shows again.
// Shown: fuel claims / top-up requests waiting for my approval, and my fleet card fill-ups not claimed.
// To add a reminder: push one more { key, rank, tone, text, open } below. Lower rank = shown first.
const REVIEW = { key: 'diesel-claims-review', label: 'All Claims Manage', Icon: DieselClaimsIcon }
const CLAIMS = { key: 'diesel-claims', label: 'Fuel Claims', Icon: DieselClaimsIcon }

function useFuelTasks(company, access) {
  const { user, isSuperAdmin } = useAuth()
  const { pathname } = useLocation()
  const [tasks, setTasks] = useState(null)
  // loaded again on every page change (a claim approved elsewhere drops off the bell)
  useEffect(() => {
    if (!user || !company?.diesel_enabled || !access.loaded) return
    let live = true
    const approver = isSuperAdmin || access.admin
    const topupApprover = isSuperAdmin || Boolean(access.topupApprover)
    // Only two reminders: claims / top-up requests waiting for my approval, and
    // my fleet card fill-ups (from the station statement) not put on a fuel claim yet.
    Promise.all([
      approver ? listClaims(company.id).catch(() => []) : [],
      myFuelTasks(company.id),
      topupApprover ? listTopups(company.id).catch(() => null) : null
    ]).then(([all, db, topups]) => {
      if (!live) return
      const t = []
      const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
      const claimApprove = approver ? all.filter((c) => c.status === 'pending' && c.claimant_id !== user.id && access.approvesNamed(c.claimant_id)).length : 0
      const topupApprove = (topups || []).filter((r) => r.status === 'pending' && (r.requested_by !== user.id || isSuperAdmin) && (isSuperAdmin || access.approvesTopup?.(r.requested_by))).length
      const what = [claimApprove && plural(claimApprove, 'fuel claim', 'fuel claims'), topupApprove && plural(topupApprove, 'top-up request', 'top-up requests')].filter(Boolean)
      if (what.length)
        t.push({ key: 'claim-approve', rank: 1, tone: 'amber', text: `${what.join(' and ')} waiting for your approval`, open: { ...REVIEW, path: '/diesel/claims/review?tab=pending' } })
      const unclaimed = Number(db.unclaimed_fills || 0)
      if (unclaimed)
        t.push({ key: 'unclaimed', rank: 2, tone: 'blue', text: `${plural(unclaimed, 'fleet card fill-up', 'fleet card fill-ups')} in the Fuel Station Portal not claimed yet: submit a claim with the receipt`, open: { ...CLAIMS, path: '/diesel/claims/new' } })
      setTasks(t.sort((a, b) => a.rank - b.rank))
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company?.id, user?.id, isSuperAdmin, access.loaded, pathname])

  return tasks
}

const todayKey = () => new Date().toLocaleDateString('en-CA')
const readSeen = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null') || {}
  } catch {
    return {}
  }
}

export function FuelBell({ company }) {
  const access = useDieselAccess(company?.id)
  const tasks = useFuelTasks(company, access)
  const { user } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const seenKey = `fuel-bell-seen:${user?.id}:${company?.id}`
  const [seen, setSeen] = useState(() => readSeen(seenKey))
  useEffect(() => setSeen(readSeen(seenKey)), [seenKey])
  const list = tasks || []
  // unread: a reminder not seen today (each day not done, it counts again)
  const unread = list.filter((t) => seen.day !== todayKey() || !(seen.keys || []).includes(t.key)).length

  useEffect(() => {
    if (!open) return
    const k = { day: todayKey(), keys: list.map((t) => t.key) }
    localStorage.setItem(seenKey, JSON.stringify(k))
    setSeen(k)
    const away = (e) => box.current && !box.current.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, list.length])

  if (!company?.diesel_enabled || !access.loaded || !access.use) return null
  const dot = { amber: 'bg-amber-500', blue: 'bg-sky-500', green: 'bg-emerald-500', slate: 'bg-slate-400' }
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`relative flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 ${open ? 'bg-slate-100' : ''}`}
        aria-label={unread ? `${unread} new reminder${unread === 1 ? '' : 's'}` : 'Reminders'}
        title="Reminders"
      >
        <IconBell width={20} height={20} />
        {unread > 0 && (
          <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white">{unread}</span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-40 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white text-left shadow-xl">
          <p className="border-b border-slate-100 px-4 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">Reminders</p>
          {list.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-slate-500">{tasks ? 'Nothing to do. All done!' : 'Loading…'}</p>
          ) : (
            <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
              {list.map((t) => (
                <li key={t.key}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false)
                      navigate(t.open.path)
                    }}
                    className="group flex w-full items-start gap-2.5 px-4 py-3 text-left hover:bg-amber-50"
                  >
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot[t.tone] || dot.slate}`} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold leading-snug text-slate-800">{t.text}</span>
                      <span className="mt-1 inline-flex items-center gap-0.5 text-xs font-semibold text-amber-700 group-hover:underline">
                        Open {t.open.label}
                        <IconChevron width={12} height={12} strokeWidth={2.6} />
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

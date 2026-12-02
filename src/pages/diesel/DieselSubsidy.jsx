import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Badge, Button, Card } from '../../components/ui.jsx'
import { ErrorBox, Loading, inputCls } from '../../components/diesel/shared.jsx'
import { EMBEDDED } from '../../components/Shell.jsx'
import { CARD_CHECKLIST, CARD_STATUS, checklistDone, isSubsidyApp, listCardData, listPeople, listVehicles, personLabel, saveCard, subsidyComplete, subsidyNextStep } from '../../lib/diesel.js'
import { day, today } from '../../lib/format.js'
import { useCompany } from '../../lib/CompanyContext.jsx'

// Diesel Subsidy Application (Fleet Card Manage → Diesel subsidy application):
// one page for every fleet card being applied for (KPDN diesel subsidy). The
// data is each card's own application check list (the card page); here:
//   * summary: applications, in progress, completed, and how far each step is;
//   * a table, a row per card: every step as a tick + date, the driver's
//     licence expiry, progress and the next step. Ticks and dates change on
//     the page; Update saves every changed card at once (Cancel throws them
//     away). Ticking "Tested fleet card" makes an Applying card Active.
// Procurement with Consolidate on (Fleet Card Manage) see the other companies
// of the business too.

const CONSOLIDATE_KEY = 'fuel.cards.consolidate'
const readFlag = () => {
  try {
    return localStorage.getItem(CONSOLIDATE_KEY) === '1'
  } catch {
    return false
  }
}
const GROUPS = ['Company', 'Driver']

export default function DieselSubsidy() {
  const { company, access } = useOutletContext()
  const { companies } = useCompany()
  const sisters = (companies || []).filter(
    (c) => c.id !== company.id && c.is_active !== false && c.diesel_enabled && (c.business_ids || []).some((b) => (company.business_ids || []).includes(b))
  )
  const showAll = Boolean(access.procurement) && sisters.length > 0 && readFlag()
  const sisterKey = sisters.map((c) => c.id).join(',')
  const [rows, setRows] = useState(null) // [{ card, company, vehicle, driver }]
  const [draft, setDraft] = useState({}) // card id → { checklist, licence_expiry } changed on the page
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [tab, setTab] = useState('progress')
  const [q, setQ] = useState('')

  const load = useCallback(async () => {
    try {
      const list = [company, ...(showAll ? sisters : [])]
      const loaded = await Promise.all(
        list.map(async (co) => {
          const [d, v, pp] = await Promise.all([listCardData(co.id, new Date().toISOString().slice(0, 10)), listVehicles(co.id).catch(() => []), listPeople(co.id).catch(() => [])])
          const vById = new Map(v.map((x) => [x.id, x]))
          const pById = new Map(pp.map((x) => [x.user_id, x]))
          return d.cards.filter(isSubsidyApp).map((card) => {
            const ids = card.driver_ids?.length ? card.driver_ids : card.driver_id ? [card.driver_id] : []
            return { card, company: co, vehicle: vById.get(card.vehicle_id) || null, driver: ids[0] ? pById.get(ids[0]) || null : null }
          })
        })
      )
      setRows(loaded.flat())
      setError('')
    } catch (e) {
      setError(e.message)
      setRows((r) => r || [])
    }
  }, [company, showAll, sisterKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load()
  }, [load])

  // the card as it is on the page (with unsaved changes)
  const cur = (r) => (draft[r.card.id] ? { ...r.card, ...draft[r.card.id] } : r.card)
  const canEdit = (r) => (r.company.id === company.id ? access.can('cards', 'edit') : showAll)
  const change = (r, patch) =>
    setDraft((d) => {
      const c = { ...r.card, ...(d[r.card.id] || {}) }
      const next = { checklist: c.checklist || {}, licence_expiry: c.licence_expiry || '', ...patch }
      return { ...d, [r.card.id]: next }
    })
  const setStep = (r, key, patch) => {
    const c = cur(r)
    const cl = c.checklist || {}
    change(r, { checklist: { ...cl, [key]: { ...(cl[key] || {}), ...patch } } })
  }
  const changed = Object.keys(draft).filter((id) => {
    const r = rows?.find((x) => x.card.id === id)
    if (!r) return false
    return JSON.stringify(draft[id].checklist || {}) !== JSON.stringify(r.card.checklist || {}) || (draft[id].licence_expiry || '') !== (r.card.licence_expiry || '')
  })

  async function update() {
    setBusy(true)
    setError('')
    try {
      for (const id of changed) {
        const r = rows.find((x) => x.card.id === id)
        const d = draft[id]
        await saveCard(r.company.id, {
          id,
          checklist: d.checklist,
          licence_expiry: d.licence_expiry || null,
          // a tested card is in use: Applying → Active
          ...(r.card.status === 'application' && d.checklist?.card_tested?.done ? { status: 'active' } : {})
        })
      }
      setDone(`Updated ${changed.length} application${changed.length === 1 ? '' : 's'}.`)
      setTimeout(() => setDone(''), 3000)
      setDraft({})
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const all = rows || []
  const complete = (r) => subsidyComplete(cur(r))
  const counts = { all: all.length, progress: all.filter((r) => !complete(r)).length, done: all.filter(complete).length }
  const t = q.trim().toLowerCase()
  const shown = all
    .filter((r) => (tab === 'all' ? true : tab === 'done' ? complete(r) : !complete(r)))
    .filter((r) => !t || [r.vehicle?.reg_no, r.vehicle?.name, r.card.card_no, r.driver && personLabel(r.driver), r.company.short_name, r.company.name].some((v) => String(v || '').toLowerCase().includes(t)))
    .sort((a, b) => checklistDone(cur(a)) - checklistDone(cur(b)) || String(a.vehicle?.reg_no || '').localeCompare(String(b.vehicle?.reg_no || '')))
  // how many applications have each step done
  const stepCount = useMemo(() => Object.fromEntries(CARD_CHECKLIST.map((i) => [i.key, all.filter((r) => cur(r).checklist?.[i.key]?.done).length])), [all, draft]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      <PageHeader backTo="/diesel/cards" backLabel="Back to Fleet Card Manage" title="Diesel Subsidy Application" subtitle="Every fleet card being applied for: progress of each step" />
      <ErrorBox>{error}</ErrorBox>

      {rows === null ? (
        <Loading />
      ) : (
        <>
          {/* Summary */}
          <div className="grid gap-3 sm:grid-cols-3">
            <Stat label="Applications" value={counts.all} />
            <Stat label="In progress" value={counts.progress} tone="amber" />
            <Stat label="Completed" value={counts.done} tone="green" />
          </div>
          {all.length > 0 && (
            <Card className="p-4">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Progress by step</p>
              <div className="grid gap-x-8 gap-y-2 md:grid-cols-2">
                {CARD_CHECKLIST.map((i, n) => {
                  const k = stepCount[i.key] || 0
                  return (
                    <div key={i.key} className="flex items-center gap-3 text-sm">
                      <span className="w-5 shrink-0 text-right text-xs tabular-nums text-slate-400">{n + 1}</span>
                      <span className="min-w-0 flex-1 truncate text-slate-700" title={i.label}>
                        {i.label}
                      </span>
                      <span className="h-2 w-28 shrink-0 overflow-hidden rounded-full bg-slate-100">
                        <span className={`block h-full rounded-full ${k === all.length ? 'bg-emerald-500' : 'bg-brand'}`} style={{ width: `${(k / all.length) * 100}%` }} />
                      </span>
                      <span className="w-12 shrink-0 text-right text-xs tabular-nums text-slate-600">
                        {k} / {all.length}
                      </span>
                    </div>
                  )
                })}
              </div>
            </Card>
          )}

          {/* Bar on top: tabs, search, Cancel / Update while there are changes */}
          <div
            className={`sticky z-20 flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 shadow-sm backdrop-blur ${EMBEDDED ? 'top-2' : 'top-[68px] sm:top-[80px]'}`}
          >
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-sm" role="tablist">
              {[
                ['progress', 'In progress'],
                ['done', 'Completed'],
                ['all', 'All']
              ].map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={tab === k}
                  onClick={() => setTab(k)}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium ${tab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  {label}
                  <span className="rounded-full px-1.5 text-[11px] font-semibold tabular-nums text-slate-400">{counts[k]}</span>
                </button>
              ))}
            </div>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search vehicle, card or driver…" className={`${inputCls} h-9 w-full sm:w-64`} />
            <span className="flex-1" />
            {changed.length > 0 ? (
              <>
                <span className="text-xs font-medium text-amber-700">{changed.length} changed</span>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => setDraft({})}>
                  Cancel
                </Button>
                <Button size="sm" disabled={busy} onClick={update}>
                  {busy ? 'Updating…' : 'Update'}
                </Button>
              </>
            ) : (
              done && <span className="text-sm font-semibold text-emerald-700">{done}</span>
            )}
          </div>

          <Card className="overflow-hidden">
            {shown.length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-500">
                {all.length === 0 ? 'No diesel subsidy application yet. Add a new fleet card (+ in Fleet Card Manage) with "Apply KPDN subsidy" ticked.' : 'Nothing here.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1500px] border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <th rowSpan={2} className="sticky left-0 z-10 min-w-[13rem] border-b border-r border-slate-200 bg-slate-50 px-3 py-2 text-left">
                        Vehicle / card
                      </th>
                      <th rowSpan={2} className="min-w-[8rem] border-b border-slate-200 px-3 py-2 text-left">
                        Progress
                      </th>
                      {GROUPS.map((g) => (
                        <th key={g} colSpan={CARD_CHECKLIST.filter((i) => i.group === g).length + (g === 'Driver' ? 1 : 0)} className="border-b border-l border-slate-200 px-2 py-1.5 text-center">
                          {g}
                        </th>
                      ))}
                      <th rowSpan={2} className="min-w-[9rem] border-b border-l border-slate-200 px-3 py-2 text-left">
                        Next step
                      </th>
                    </tr>
                    <tr className="bg-slate-50 text-[11px] font-medium normal-case text-slate-600">
                      {CARD_CHECKLIST.map((i) => (
                        <th key={i.key} className="w-[7.5rem] border-b border-l border-slate-200 px-1.5 py-1.5 text-center leading-tight" title={i.label}>
                          {i.label.replace(' (subsidy linked to fleet card)', '')}
                        </th>
                      ))}
                      <th className="w-[8rem] border-b border-l border-slate-200 px-1.5 py-1.5 text-center leading-tight">Licence expiry</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {shown.map((r) => {
                      const c = cur(r)
                      const n = checklistDone(c)
                      const pct = (n / CARD_CHECKLIST.length) * 100
                      const ok = subsidyComplete(c)
                      const next = subsidyNextStep(c)
                      const edit = canEdit(r) && !busy
                      const dirty = changed.includes(r.card.id)
                      const st = CARD_STATUS[r.card.status] || CARD_STATUS.active
                      return (
                        <tr key={r.card.id} className={dirty ? 'bg-amber-50/60' : 'hover:bg-slate-50/60'}>
                          <td className={`sticky left-0 z-10 border-r border-slate-200 px-3 py-2 ${dirty ? 'bg-amber-50' : 'bg-white'}`}>
                            <Link
                              to={r.company.id === company.id ? `/diesel/cards/${r.card.id}` : `/diesel/cards/${r.card.id}?co=${r.company.id}&cons=1`}
                              className="block font-semibold text-slate-800 hover:text-brand"
                              title="Open the fleet card"
                            >
                              {showAll && <span className="mr-1 rounded bg-slate-100 px-1 text-[10px] font-bold text-slate-600">{r.company.short_name || r.company.name}</span>}
                              {r.vehicle ? r.vehicle.reg_no || r.vehicle.name : 'No vehicle'}
                            </Link>
                            <span className="block truncate text-xs text-slate-500">
                              {r.card.card_no || 'Card not awarded yet'}
                              {r.driver ? ` · ${personLabel(r.driver)}` : ''}
                            </span>
                            <Badge color={st.color} className="mt-0.5">
                              {st.label}
                            </Badge>
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2">
                              <span className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                                <span className={`block h-full rounded-full ${ok ? 'bg-emerald-500' : 'bg-brand'}`} style={{ width: `${pct}%` }} />
                              </span>
                              <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-700">
                                {n}/{CARD_CHECKLIST.length}
                              </span>
                            </div>
                          </td>
                          {CARD_CHECKLIST.map((i) => {
                            const it = c.checklist?.[i.key] || {}
                            return (
                              <td key={i.key} className={`border-l border-slate-100 px-1.5 py-1.5 text-center ${it.done ? 'bg-emerald-50/50' : ''}`}>
                                <input
                                  type="checkbox"
                                  checked={Boolean(it.done)}
                                  disabled={!edit}
                                  onChange={(e) => setStep(r, i.key, { done: e.target.checked, date: e.target.checked ? it.date || today() : '' })}
                                  className="h-4 w-4 rounded border-slate-300 text-brand disabled:opacity-100"
                                  aria-label={`${i.label} done`}
                                />
                                {edit ? (
                                  <input
                                    type="date"
                                    value={it.date || ''}
                                    onChange={(e) => setStep(r, i.key, { date: e.target.value, ...(e.target.value ? { done: true } : {}) })}
                                    className="mt-1 block h-7 w-full min-w-0 rounded-md border border-slate-200 px-1 text-[11px] text-slate-600"
                                    aria-label={`${i.label} date`}
                                  />
                                ) : (
                                  <span className="mt-0.5 block text-[11px] text-slate-500">{it.done && it.date ? day(it.date) : ''}</span>
                                )}
                              </td>
                            )
                          })}
                          <td className="border-l border-slate-100 px-1.5 py-1.5 text-center">
                            {edit ? (
                              <input
                                type="date"
                                value={c.licence_expiry || ''}
                                onChange={(e) => change(r, { licence_expiry: e.target.value })}
                                className="block h-7 w-full min-w-0 rounded-md border border-slate-200 px-1 text-[11px] text-slate-600"
                                aria-label="Licence expiry date"
                              />
                            ) : (
                              <span className="text-[11px] text-slate-600">{c.licence_expiry ? day(c.licence_expiry) : '—'}</span>
                            )}
                          </td>
                          <td className="border-l border-slate-100 px-3 py-2 text-xs">
                            {ok ? <span className="font-semibold text-emerald-700">Completed ✓</span> : <span className="text-slate-700">{next?.label}</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  )
}

function Stat({ label, value, tone }) {
  const c = tone === 'green' ? 'text-emerald-700' : tone === 'amber' ? 'text-amber-700' : 'text-slate-900'
  return (
    <Card className="px-4 py-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${c}`}>{value}</p>
    </Card>
  )
}

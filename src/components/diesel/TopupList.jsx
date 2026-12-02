import { useEffect, useState } from 'react'
import { Badge, Button, Modal } from '../ui.jsx'
import { IconPrint } from '../icons.jsx'
import { Empty, ErrorBox, Loading } from './shared.jsx'
import { dayTime } from './ClaimsTable.jsx'
import { printTopupRequest } from './TopupPrint.js'
import { TOPUP_STATUS, listCardData, listClaims, listPaymentDocs, listPeople, listTopups, listVehicles, personLabel, topupNo, topupStage } from '../../lib/diesel.js'
import { day, money } from '../../lib/format.js'

// Fleet Card Manage → Request top up ▾ → "Show top up request list": every
// fleet card top-up request the person may see (their own, the ones they
// approve, and all of them for card managers and Accounts), latest first, with
// who approved it and when. Opens on "In progress"; "Completed" and "All" beside it. An approved request can be printed for Accounts.
// companies: this company, or every company of the business when Consolidate is on.
// Tabs: In progress (waiting for approval, or approved and not finished yet: payment, reload
// receipt, checking), Completed (topped up and paid), All (also rejected and cancelled).
const TABS = [
  ['progress', 'In progress', (r) => ['pending', 'approved'].includes(r.status)],
  ['done', 'Completed', (r) => r.status === 'topped_up'],
  ['all', 'All', () => true]
]
// What the Status column says: for an approved request, where its top-up claim stands
// (Top-up approved → Paid, pending receipt → Receipt pending verification).
const statusOf = (r) =>
  r.status === 'approved' && r.stage
    ? r.stage
    : r.status === 'topped_up'
      ? { label: 'Completed', color: 'green' }
      : r.status === 'approved'
        ? { label: 'Top-up approved', color: 'blue' }
        : { label: TOPUP_STATUS[r.status]?.label || r.status, color: TOPUP_STATUS[r.status]?.color || 'slate' }

export function TopupListModal({ companies, onClose }) {
  const [rows, setRows] = useState(null) // null while loading
  const [error, setError] = useState('')
  const [tab, setTab] = useState('progress')
  const [busy, setBusy] = useState(null)
  const key = companies.map((c) => c.id).join(',')

  useEffect(() => {
    let live = true
    Promise.all(
      companies.map(async (co) => {
        const [tu, d, v, pp, cl] = await Promise.all([
          listTopups(co.id).catch(() => null),
          listCardData(co.id).catch(() => ({ cards: [] })),
          listVehicles(co.id).catch(() => []),
          listPeople(co.id).catch(() => []),
          listClaims(co.id).catch(() => [])
        ])
        // the top-up claims the person may see, to say where each approved request stands
        const claimOf = new Map(cl.filter((c) => c.topup_request_id).map((c) => [c.topup_request_id, c]))
        const docs = await listPaymentDocs([...claimOf.values()].map((c) => c.id)).catch(() => ({}))
        const card = new Map(d.cards.map((c) => [c.id, c]))
        const vehicle = new Map(v.map((x) => [x.id, x]))
        const person = new Map(pp.map((p) => [p.user_id, p]))
        const who = (id) => (id ? (person.get(id) ? personLabel(person.get(id)) : '—') : '')
        return (tu || []).map((r) => {
          const c = card.get(r.card_id)
          const veh = c?.vehicle_id ? vehicle.get(c.vehicle_id) : null
          const claim = claimOf.get(r.id)
          return { ...r, co, stage: claim ? topupStage(claim, docs[claim.id]?.length > 0) : null, cardLabel: `${c?.card_no || 'Fleet card'}${veh ? ` (${veh.reg_no || veh.name})` : ''}`, requestedBy: who(r.requested_by), decidedBy: who(r.decided_by), cancelledBy: who(r.cancelled_by) }
        })
      })
    )
      .then((lists) => live && setRows(lists.flat().sort((a, b) => ((a.requested_at || '') < (b.requested_at || '') ? 1 : -1))))
      .catch((e) => live && (setError(e.message), setRows([])))
    return () => {
      live = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = (rows || []).filter(TABS.find(([k]) => k === tab)[2])
  const many = companies.length > 1
  async function print(r) {
    setBusy(r.id)
    setError('')
    try {
      await printTopupRequest(r.co, r.id)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal open onClose={onClose} title="Top up request list" wide="xl">
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {TABS.map(([k, label, test]) => {
          const n = (rows || []).filter(test).length
          return (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold ${tab === k ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
            >
              {label} <span className={`tabular-nums ${tab === k ? 'text-white/80' : 'text-slate-400'}`}>{n}</span>
            </button>
          )
        })}
      </div>
      <ErrorBox>{error}</ErrorBox>
      {rows === null ? (
        <Loading />
      ) : shown.length === 0 ? (
        <Empty>{rows.length === 0 ? 'No top up request yet.' : tab === 'progress' ? 'No top up request in progress.' : 'No completed top up request yet.'}</Empty>
      ) : (
        <div className="max-h-[60vh] overflow-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[600px] text-sm">
            <thead className="sticky top-0 z-10 bg-slate-50">
              <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2.5">No.</th>
                <th className="px-3 py-2.5">Requested</th>
                <th className="px-3 py-2.5">Fleet card</th>
                <th className="px-3 py-2.5 text-right">Amount</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="w-12 px-2 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((r) => (
                <tr key={r.id} className="align-top hover:bg-slate-50/60">
                  <td className="whitespace-nowrap px-3 py-2.5 font-semibold tabular-nums text-slate-800">
                    {topupNo(r)}
                    {many && <span className="block text-[11px] font-normal text-slate-400">{r.co.name}</span>}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="block whitespace-nowrap tabular-nums text-slate-800">{day((r.requested_at || '').slice(0, 10))}</span>
                    <span className="block text-xs text-slate-500">{r.requestedBy || '—'}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="block font-medium text-slate-700">{r.cardLabel}</span>
                    {r.reason && <span className="block max-w-[200px] truncate text-xs text-slate-500" title={r.reason}>{r.reason}</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">{money(Number(r.amount || 0))}</td>
                  <td className="px-3 py-2.5 text-xs text-slate-600">
                    <Badge color={statusOf(r).color} className="whitespace-nowrap">{statusOf(r).label}</Badge>
                    {r.is_auto && <span className="mt-0.5 block text-[11px] text-slate-400">Automatic</span>}
                    {r.decided_at && (
                      <span className="mt-1 block leading-snug">
                        {r.status === 'rejected' ? 'Rejected by' : 'Approved by'} <span className="font-medium text-slate-700">{r.decidedBy || '—'}</span>
                        <span className="block whitespace-nowrap">{dayTime(r.decided_at)}</span>
                        {r.decision_note && <span className="block max-w-[200px] truncate" title={r.decision_note}>{r.decision_note}</span>}
                      </span>
                    )}
                    {r.status === 'cancelled' && r.cancelled_at && (
                      <span className="mt-1 block leading-snug">
                        Cancelled{r.cancelledBy ? <> by <span className="font-medium text-slate-700">{r.cancelledBy}</span></> : ''}
                        <span className="block whitespace-nowrap">{dayTime(r.cancelled_at)}</span>
                        {r.cancel_reason && <span className="block max-w-[200px] truncate" title={r.cancel_reason}>{r.cancel_reason}</span>}
                      </span>
                    )}
                    {r.topped_up_on && <span className="block">Topped up {day(r.topped_up_on)}</span>}
                  </td>
                  <td className="px-2 py-2">
                    {['approved', 'topped_up'].includes(r.status) && (
                      <button
                        type="button"
                        disabled={busy === r.id}
                        onClick={() => print(r)}
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-brand disabled:opacity-40"
                        title="Print the approved request"
                        aria-label={`Print ${topupNo(r)}`}
                      >
                        <IconPrint width={18} height={18} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-4 flex justify-end">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  )
}

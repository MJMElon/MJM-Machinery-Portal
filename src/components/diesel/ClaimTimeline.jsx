import { IconCheck, IconX } from '../icons.jsx'
import { dayTime } from './ClaimsTable.jsx'
import { day } from '../../lib/format.js'

// The status bar of a fuel claim (View claim, above the rows): its steps from
// left to right, each with who did it and when. It stays after the claim is
// complete.
//   an ordinary claim   Claim submitted → Waiting approval / Approved → Pending reimbursement → Payment made
//                       (saving a draft is not submitting)
//   a fleet card top-up Claim submitted (the top-up request) → Approved →
//                       Payment made (payment slip) → Receipt attached → Complete
// The dates and names come from the database (machinery_claim_timeline,
// migration 20270120); before it, what the claim itself still knows.

/** A date and time, or just the date when only the date is known. */
const when = (v) => (!v ? '' : String(v).length <= 10 ? day(v) : dayTime(v))

/**
 * claim: the claim row; t: machinery_claim_timeline(claim) or null; nameOf(userId) for the fallback.
 * Returns [{ key, label, state: 'done' | 'now' | 'todo' | 'bad', lines: [text] }].
 */
export function claimSteps(claim, t, nameOf = () => '') {
  // what the claim row itself still knows (the last review only), when the database gives nothing
  const k = t || {
    topup: Boolean(claim.topup_request_id),
    status: claim.status,
    submitted_at: claim.status !== 'draft' ? claim.submitted_on || claim.fill_date : null,
    approved_at: claim.status === 'approved' ? claim.reviewed_at : claim.approved_at || null,
    approved_by_name: claim.status === 'approved' ? nameOf(claim.reviewed_by) : nameOf(claim.approved_by),
    paid_at: claim.status === 'paid' ? claim.reviewed_at : claim.paid_at || null,
    paid_by_name: claim.status === 'paid' ? nameOf(claim.reviewed_by) : nameOf(claim.paid_by),
    reviewed_at: claim.reviewed_at,
    reviewed_by_name: nameOf(claim.reviewed_by),
    review_note: claim.review_note,
    cancelled_at: claim.cancelled_at,
    cancelled_by_name: nameOf(claim.cancelled_by),
    request: null
  }
  const s = k.status
  const step = (key, label, done, lines = []) => ({ key, label, done: Boolean(done), lines: lines.filter(Boolean) })
  let steps
  let bad = null // a step that ends the claim: rejected / cancelled
  if (k.topup) {
    const r = k.request || {}
    steps = [
      step('submitted', 'Claim submitted', true, [when(r.requested_at)]),
      step('approved', 'Approved', true, [r.decided_by_name, when(r.decided_at)]),
      step('payment', 'Payment made', k.voucher_at, [k.voucher_by_name, when(k.voucher_at)]),
      // when the reload receipt was uploaded (else when the claim was submitted with it)
      step('receipt', 'Receipt attached', ['approved', 'paid'].includes(s), [when(k.receipt_at || k.approved_at)]),
      step('complete', 'Complete', s === 'paid', [k.paid_by_name, when(k.paid_at)])
    ]
    if (k.cancelled_at) bad = { key: 'cancelled', label: 'Cancelled', lines: [k.cancelled_by_name, when(k.cancelled_at), k.review_note].filter(Boolean) }
    // sent back by Accounts: the reason under the step the requester has to redo
    else if (s === 'draft' && k.review_note) steps[3].note = `Sent back: ${k.review_note}`
  } else if (s === 'recorded') {
    steps = [step('submitted', 'Claim submitted', true, [when(k.submitted_at)]), step('recorded', 'Recorded', true, ['Fleet card only: nothing to pay'])]
  } else {
    // a cancelled claim keeps what happened before it was cancelled (approved by, paid by)
    const gone = Boolean(k.cancelled_at)
    const approved = ['approved', 'paid'].includes(s) || (gone && k.approved_at)
    // approved on the signed paper form (accounts received the hard copy), or in the system
    const paper = claim.paper_approved_on ? `Signed form received ${when(claim.paper_approved_on)}` : ''
    steps = [
      step('submitted', 'Claim submitted', s !== 'draft', s === 'draft' ? ['Draft: not submitted yet'] : [when(k.submitted_at)]),
      step('approved', approved ? 'Approved' : 'Waiting approval', approved, approved ? (paper ? [paper, k.approved_by_name] : [k.approved_by_name, when(k.approved_at)]) : s === 'pending' ? ['Signed form to accounts, or approval in the system'] : []),
      step('reimburse', 'Pending reimbursement', s === 'paid' || (gone && k.paid_at), s === 'approved' ? ['Waiting for payment'] : []),
      step('payment', 'Payment made', s === 'paid' || (gone && k.paid_at), [k.paid_by_name, when(k.paid_at)])
    ]
    if (gone) bad = { key: 'cancelled', label: 'Cancelled', lines: [k.cancelled_by_name, when(k.cancelled_at), k.review_note].filter(Boolean) }
    else if (s === 'rejected') bad = { key: 'rejected', label: 'Rejected', lines: [k.reviewed_by_name, when(k.reviewed_at), k.review_note].filter(Boolean) }
  }
  if (bad) {
    // the steps that happened, then where it ended
    const kept = steps.filter((x) => x.done).map((x) => ({ ...x, state: 'done' }))
    return [...kept, { ...bad, state: 'bad' }]
  }
  // the first step still to do is where the claim is now (a later done step, e.g. the receipt
  // came in without a voucher, stays done)
  const next = steps.findIndex((x) => !x.done)
  return steps.map((x, i) => ({ ...x, state: x.done ? 'done' : i === next ? 'now' : 'todo' }))
}

export function ClaimTimeline({ steps }) {
  if (!steps?.length) return null
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white px-2 py-4 shadow-sm">
      <ol className="flex min-w-max sm:min-w-0" aria-label="Claim status">
        {steps.map((s, i) => {
          const last = i === steps.length - 1
          const done = s.state === 'done'
          return (
            <li key={s.key} className="relative flex min-w-[128px] flex-1 flex-col items-center px-2 text-center" aria-current={s.state === 'now' ? 'step' : undefined}>
              {/* the line to the next step: green once that step is reached */}
              {!last && <span className={`absolute left-1/2 top-4 h-0.5 w-full ${['done', 'bad'].includes(steps[i + 1].state) || (done && steps[i + 1].state === 'now') ? (steps[i + 1].state === 'bad' ? 'bg-red-300' : steps[i + 1].state === 'now' ? 'bg-slate-200' : 'bg-emerald-500') : 'bg-slate-200'}`} aria-hidden="true" />}
              <span
                className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 ${
                  done ? 'border-emerald-600 bg-emerald-600 text-white' : s.state === 'bad' ? 'border-red-600 bg-red-600 text-white' : s.state === 'now' ? 'border-brand bg-white text-brand' : 'border-slate-300 bg-white text-slate-400'
                }`}
              >
                {done ? <IconCheck width={16} height={16} /> : s.state === 'bad' ? <IconX width={16} height={16} /> : <span className="text-xs font-bold">{i + 1}</span>}
              </span>
              <span className={`mt-1.5 text-xs font-semibold ${s.state === 'bad' ? 'text-red-700' : s.state === 'todo' ? 'text-slate-400' : 'text-slate-800'}`}>{s.label}</span>
              {s.state === 'now' && s.lines.length === 0 && <span className="text-[11px] text-slate-500">Waiting</span>}
              {(done || s.state === 'bad' || s.state === 'now') &&
                s.lines.map((l, j) => (
                  <span key={j} className={`max-w-[190px] text-[11px] leading-4 ${j === 0 && s.lines.length > 1 ? 'font-medium text-slate-700' : 'text-slate-500'}`}>
                    {l}
                  </span>
                ))}
              {s.note && <span className="max-w-[190px] text-[11px] font-semibold leading-4 text-red-600">{s.note}</span>}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

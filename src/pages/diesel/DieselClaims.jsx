import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useOutletContext } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Button, Card, Modal } from '../../components/ui.jsx'
import { IconBell, IconClock, IconEye, IconPencil, IconPlus, IconPrint, IconSend, IconTrash, IconX } from '../../components/icons.jsx'
import { Empty, ErrorBox, Loading, StatusBadge } from '../../components/diesel/shared.jsx'
import { FuelDashboard } from '../../components/diesel/FuelDashboard.jsx'
import { CLAIM_STATUS, cancelTopup, cancelTopupClaim, deleteClaim, isCancelled, listTopups, topupNo, isReload, isTopupDraft, topupStage, listClaimCards, listClaimLines, listClaims, listPaymentDocs, listPeople, listClaimVehicles, notifyClaim, personLabel, remindApprovers, removeReceipt, setClaimStatus } from '../../lib/diesel.js'
import { printClaim } from '../../components/diesel/ClaimPrint.js'
import { printTopupRequest } from '../../components/diesel/TopupPrint.js'
import { Tip, dayTime } from '../../components/diesel/ClaimsTable.jsx'
import { PaymentDocsButton } from '../../components/diesel/PaymentDocs.jsx'
import { day, money, num } from '../../lib/format.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'

export const claimNo = (c, i) => (c.claim_no != null ? String(c.claim_no).padStart(3, '0') : String(i + 1))

// A draft is kept 30 days from its last save, then deleted for good (not a
// draft made from an approved top-up request: migration 20261218)
// (here when the claimant opens the page, and every night in the database:
// migration 20261215).
export const DRAFT_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
export const draftDaysLeft = (c) => DRAFT_DAYS - Math.floor((Date.now() - Date.parse(c.updated_at || c.created_at)) / DAY_MS)

// Fuel Claims: a dashboard of the year (litres and RM per month) and the claim
// list (No. · Date · Status · Description · amounts · Action), latest first — always the
// person's OWN claims only. Reviewers reach other people's claims through the
// separate "Claims Approval" page.
// A fleet card top-up (migration 20270113): once the request is approved its
// claim is a draft here, "Top-up approved" (then "Paid, pending receipt", "Receipt
// pending verification", "Completed": topupStage): Print gives the approved request
// (who approved it, date and time) for Accounts to pay; the paper-clip shows
// the payment voucher Accounts attached; after topping up, the reload receipt
// is attached and the claim submitted, for Accounts to check and mark paid.
export default function DieselClaims() {
  const { company, access } = useOutletContext()
  const { user, isSuperAdmin } = useAuth()
  const navigate = useNavigate()
  const { companies } = useCompany()
  const [claims, setClaims] = useState([])
  const [lines, setLines] = useState([])
  const [vehicles, setVehicles] = useState([])
  const [cards, setCards] = useState([])
  const [people, setPeople] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [toReview, setToReview] = useState(0)
  const [docs, setDocs] = useState({}) // payment documents of paid claims
  const [why, setWhy] = useState(null) // rejected claim whose reason is shown
  const [topups, setTopups] = useState([]) // my fleet card top-up requests waiting for approval

  const load = useCallback(async () => {
    try {
      let [c, p, v, cs, tu] = await Promise.all([
        listClaims(company.id, { mine: user.id }),
        [],
        listClaimVehicles(company.id).catch(() => []),
        listClaimCards(company.id).catch(() => []),
        listTopups(company.id).catch(() => null)
      ])
      // My top-up requests still waiting for approval: one row each on top of the list
      // (once approved they become a draft claim, see migration 20261218)
      setTopups((tu || []).filter((r) => r.requested_by === user.id && r.status === 'pending'))
      let ls = c.length ? await listClaimLines(company.id, { claimIds: c.map((x) => x.id) }).catch(() => []) : []
      // Drafts past 30 days: deleted with their receipt photos.
      const expired = c.filter((x) => x.status === 'draft' && !x.topup_request_id && draftDaysLeft(x) <= 0)
      if (expired.length) {
        const gone = new Set()
        for (const x of expired) {
          try {
            await deleteClaim(x.id)
            ls.filter((l) => l.claim_id === x.id).forEach((l) => removeReceipt(l.receipt_path))
            gone.add(x.id)
          } catch {
            /* the nightly clean-up in the database takes it */
          }
        }
        c = c.filter((x) => !gone.has(x.id) && !(x.status === 'draft' && !x.topup_request_id && draftDaysLeft(x) <= 0))
        ls = ls.filter((l) => !gone.has(l.claim_id))
      }
      setDocs(await listPaymentDocs(c.filter((x) => x.status === 'paid' || x.topup_request_id).map((x) => x.id)).catch(() => ({})))
      setClaims(c)
      setLines(ls)
      setVehicles(v)
      setCards(cs)
      setPeople(p)
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [company.id, user.id])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  // Number on the Claims Approval button: only what is in its Pending approval
  // tab (same rules): claims waiting for my approval + top-up requests waiting
  // for my approval. Approved claims waiting for payment are not counted.
  const approver = isSuperAdmin || access.admin
  const accountant = isSuperAdmin || access.pay
  const topupApprover = isSuperAdmin || Boolean(access.topupApprover)
  useEffect(() => {
    if (!approver && !topupApprover) return setToReview(0)
    let active = true
    Promise.all([approver ? listClaims(company.id).catch(() => []) : [], topupApprover ? listTopups(company.id).catch(() => null) : null]).then(([all, tops]) => {
      if (!active) return
      const claimsWaiting = all.filter((c) => c.status === 'pending' && (c.claimant_id !== user.id || isSuperAdmin) && access.approvesNamed(c.claimant_id)).length
      const topupsWaiting = (tops || []).filter(
        (r) => r.status === 'pending' && (r.requested_by !== user.id || isSuperAdmin) && (isSuperAdmin || access.approvesTopup?.(r.requested_by))
      ).length
      setToReview(claimsWaiting + topupsWaiting)
    })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company.id, user.id, approver, topupApprover])

  const person = new Map(people.map((p) => [p.user_id, p]))
  // Cash (claimable) receipts and subsidised fleet-card receipts, summed up.
  const sumUp = (ls) => {
    const litres = ls.reduce((s, l) => s + Number(l.litres || 0), 0)
    const amount = ls.reduce((s, l) => s + Number(l.amount || 0), 0)
    return { n: ls.length, litres, amount }
  }
  const linesOf = (id) => lines.filter((l) => l.claim_id === id)
  // Latest first: submission date, then creation.
  const rows = [...claims].sort((a, b) => {
    const da = a.submitted_on || a.fill_date
    const db = b.submitted_on || b.fill_date
    return da < db ? 1 : da > db ? -1 : (a.created_at || '') < (b.created_at || '') ? 1 : -1
  })
  // Rows not yet rejected count towards the dashboard (a card reload is not fuel: the fuel shows when the card is used)
  const liveLines = lines.filter((l) => !isReload(l) && !['rejected', 'draft'].includes(claims.find((c) => c.id === l.claim_id)?.status))

  // Take back a top-up request that is still waiting for approval.
  async function cancelRequest(r) {
    if (!window.confirm(`Cancel top up request ${topupNo(r)}?`)) return
    setBusyId(r.id)
    setError('')
    try {
      await cancelTopup(r.id)
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  // Cancel an approved top-up that is still waiting for its reload receipt: the claim stays
  // in the list as Cancelled, and its top-up request shows Cancelled too.
  const canCancel = (c) => isTopupDraft(c) && !docs[c.id]?.length && (c.claimant_id === user.id || isSuperAdmin)
  async function cancelClaim(c) {
    const reason = window.prompt(`Cancel top-up claim ${claimNo(c, 0)}?\nIt stays in the list as Cancelled. Reason (optional):`, '')
    if (reason === null) return
    setBusyId(c.id)
    setError('')
    try {
      await cancelTopupClaim(c.id, reason.trim())
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  async function remove(c) {
    if (!window.confirm(`Delete claim ${claimNo(c, 0)}? This cannot be undone.`)) return
    setBusyId(c.id)
    setError('')
    try {
      await deleteClaim(c.id)
      linesOf(c.id).forEach((l) => removeReceipt(l.receipt_path))
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  // Print opens the print dialog right here, over the list (cash and fleet-card receipts).
  async function print(c) {
    setBusyId(c.id)
    setError('')
    try {
      // an approved top-up not claimed yet: the approved request, for Accounts to pay
      if (isTopupDraft(c)) await printTopupRequest(company, c.topup_request_id)
      else await printClaim({ company, claim: c, lines: linesOf(c.id), vehicles, cards, claimantName: user.fullName || user.email, companies })
    } catch (e) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  // Bell: remind the approvers of a pending claim (an email, once a day).
  const [note, setNote] = useState('')
  // Submit a draft straight from the list (a complete one; otherwise it opens in Edit)
  async function submit(c) {
    const ls = linesOf(c.id)
    const complete =
      ls.length > 0 && ls.every((l) => l.fill_date && (isReload(l) ? l.card_id && Number(l.amount) > 0 : Number(l.amount) > 0 || Number(l.litres) > 0))
    if (!complete) {
      setError(`Claim ${claimNo(c, 0)} is not complete yet: fill in every row, then Submit claim.`)
      return navigate(`/diesel/claims/${c.id}/edit`)
    }
    // a top-up claim is submitted with its reload receipt (Accounts check it, then mark it paid)
    if (c.topup_request_id && !ls.some((l) => isReload(l) && l.receipt_path)) {
      setError(`Top-up claim ${claimNo(c, 0)}: attach the reload receipt first, then Submit claim.`)
      return navigate(`/diesel/claims/${c.id}/edit`)
    }
    if (!window.confirm(c.topup_request_id ? `Submit top-up claim ${claimNo(c, 0)} with the reload receipt? Accounts will check the receipt and mark it paid.` : `Submit claim ${claimNo(c, 0)} for approval?`)) return
    setBusyId(c.id)
    setError('')
    try {
      await setClaimStatus(c.id, 'pending')
      notifyClaim(c.id)
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  async function remind(c) {
    setBusyId(c.id)
    setError('')
    setNote('')
    try {
      const r = await remindApprovers(c.id)
      setNote(
        r === 'sent'
          ? `Reminder sent to the approver of claim ${claimNo(c, 0)}.`
          : r === 'already'
          ? `The approver of claim ${claimNo(c, 0)} was already reminded today.`
          : r === 'off'
          ? 'Email is not set up yet, so no reminder could be sent.'
          : 'No approver with an email address is set for you yet.'
      )
    } catch (e) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  const canEdit = (c) => ['pending', 'draft', 'recorded'].includes(c.status) && c.claimant_id === user.id && access.can('claims', 'edit')
  // Approved (pending for reimbursement) and paid claims are never deleted, not even by a super admin
  // A fleet card top-up claim is never deleted (it is cancelled, and stays in the list)
  const canDelete = (c) =>
    !c.topup_request_id &&
    !['approved', 'paid'].includes(c.status) &&
    // a claim with a payment voucher from Accounts is kept
    (isSuperAdmin || !docs[c.id]?.length) &&
    ((['pending', 'draft'].includes(c.status) && c.claimant_id === user.id && access.can('claims', 'delete')) || isSuperAdmin)


  // One claim's status, description and action buttons: used by the table (web)
  // and by the cards (mobile).
  const statusOf = (c) => (
    <span className="inline-flex flex-wrap items-center gap-2">
      {c.status === 'rejected' ? (
        // click the Rejected status to read the approver's remark
        <button type="button" onClick={() => setWhy(c)} title={isCancelled(c) ? 'Click to see the reason' : 'Click to see why it was rejected'} className="cursor-pointer rounded-full hover:opacity-80">
          <StatusBadge status={c.status} cancelled={isCancelled(c)} />
        </button>
      ) : (
        // a fleet card top-up: Top-up approved → Paid, pending receipt → Receipt pending verification → Completed
        <StatusBadge status={c.status} stage={topupStage(c, docs[c.id]?.length > 0)} />
      )}
      {c.status === 'draft' && <DraftCountdown claim={c} />}
      <PaymentDocsButton docs={docs[c.id]} />
    </span>
  )
  // short: the mobile card, everything on one line (Cash: 1 · Subsidy: 1 · Reload: 1)
  const descOf = (c, cash, sub, reload, short = false) => (
    <>
      {/* Side by side when there is room; each on its own line when the column is narrow */}
      <div className={`flex text-slate-800 ${short ? 'flex-nowrap gap-x-3 overflow-hidden' : 'flex-wrap gap-x-5 gap-y-0.5'}`}>
        {/* only what the claim has */}
        {cash.n > 0 && <span className="whitespace-nowrap text-amber-700">{short ? 'Cash' : 'Cash fuel claim'}: {cash.n}</span>}
        {sub.n > 0 && <span className="whitespace-nowrap text-emerald-700">{short ? 'Subsidy' : 'Subsidy fuel claim'}: {sub.n}</span>}
        {reload.n > 0 && <span className="whitespace-nowrap text-sky-700">{short ? 'Card reload' : 'Fleet card reload'}: {reload.n}</span>}
        {cash.n + sub.n + reload.n === 0 && <span className="text-slate-400">No receipt yet</span>}
      </div>
      {/* a top-up Accounts sent back: the reason, so the requester knows what to correct */}
      {isTopupDraft(c) && c.review_note && <span className="mt-0.5 block text-xs font-semibold leading-snug text-red-600">Sent back by Accounts: {c.review_note}</span>}
    </>
  )
  const actionsOf = (c) => (
    <>
      <ActionButton to={`/diesel/claims/${c.id}`} label="View claim" Icon={IconEye} />
      <ActionButton onClick={c.status === 'pending' ? () => remind(c) : null} label="Remind approver to approve" Icon={IconBell} disabled={busyId === c.id} />
      <ActionButton to={canEdit(c) ? `/diesel/claims/${c.id}/edit` : null} label="Edit" Icon={IconPencil} />
      <ActionButton onClick={c.status === 'draft' && canEdit(c) ? () => submit(c) : null} label="Submit claim" Icon={IconSend} disabled={busyId === c.id} />
      <ActionButton
        onClick={!['draft', 'rejected'].includes(c.status) || isTopupDraft(c) ? () => print(c) : null}
        label={isTopupDraft(c) ? 'Print the approved top-up request (for Accounts)' : 'Print'}
        Icon={IconPrint}
        disabled={busyId === c.id}
      />
      {c.topup_request_id ? (
        <ActionButton
          onClick={canCancel(c) ? () => cancelClaim(c) : null}
          label="Cancel this top-up"
          off={
            isCancelled(c)
              ? 'Already cancelled'
              : c.status === 'paid'
                ? 'Completed: it can no longer be cancelled'
                : c.status === 'approved'
                  ? 'Receipt submitted: Accounts are checking it'
                  : docs[c.id]?.length
                    ? 'Accounts attached the payment voucher: it can no longer be cancelled'
                    : ''
          }
          Icon={IconX}
          danger
          disabled={busyId === c.id}
        />
      ) : (
        <ActionButton onClick={canDelete(c) ? () => remove(c) : null} label="Delete" Icon={IconTrash} danger disabled={busyId === c.id} />
      )}
    </>
  )

  return (
    <div className="space-y-5">
      <PageHeader
        right={
          <div className="flex flex-wrap gap-2">
            {/* only accountants and people who approve claims or top-up requests */}
            {(isSuperAdmin || access.admin || access.pay || access.topupApprover) && (
              <Button variant="secondary" onClick={() => navigate('/diesel/claims/review')}>
                Claims Approval
                {toReview > 0 && <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-white">{toReview}</span>}
              </Button>
            )}
            {access.claim && (
              <Button onClick={() => navigate('/diesel/claims/new')}>
                <IconPlus width={18} height={18} /> New claim
              </Button>
            )}
          </div>
        }
      />
      <ErrorBox>{error}</ErrorBox>
      {note && (
        <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800">
          <IconBell width={16} height={16} /> {note}
          <button type="button" className="ml-auto text-xs text-emerald-700 hover:underline" onClick={() => setNote('')}>
            Close
          </button>
        </p>
      )}

      {why && (
        <Modal open onClose={() => setWhy(null)} title={`Claim ${claimNo(why, 0)} ${isCancelled(why) ? 'cancelled' : 'rejected'}`}>
          <div className="space-y-3">
            {isCancelled(why) ? (
              <p className="text-xs text-slate-500">Cancelled on {dayTime(why.cancelled_at)}</p>
            ) : (
              why.reviewed_at && <p className="text-xs text-slate-500">Rejected on {day(why.reviewed_at.slice(0, 10))}</p>
            )}
            <div className={`rounded-xl border px-4 py-3 ${isCancelled(why) ? 'border-slate-200 bg-slate-50' : 'border-red-100 bg-red-50'}`}>
              <p className={`text-xs font-semibold uppercase tracking-wide ${isCancelled(why) ? 'text-slate-600' : 'text-red-700'}`}>{isCancelled(why) ? 'Reason' : 'Remark from the approver'}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{why.review_note || 'No remark was given.'}</p>
            </div>
            <div className="flex justify-end">
              <Button variant="secondary" size="sm" onClick={() => setWhy(null)}>
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Fuel Claims turned off for this person (User setting → Pages): only Claims Approval */}
      {!access.can('claims', 'view') && (
        <Card className="p-8 text-center text-sm text-slate-500">You do not submit fuel claims here. Open Claims Approval with the button above.</Card>
      )}
      {access.can('claims', 'view') && !loading && <FuelDashboard lines={liveLines} />}

      {access.can('claims', 'view') && (
      <Card className="overflow-hidden">
        <h3 className="border-b border-slate-200 px-5 py-3 font-semibold text-slate-800">My Claims</h3>
        {loading ? (
          <Loading />
        ) : rows.length === 0 && topups.length === 0 ? (
          <Empty>No claims yet. Press New claim after filling up.</Empty>
        ) : (
          <>
          {/* Mobile: one card per claim, everything in view (no side scrolling) */}
          <ul className="divide-y divide-slate-100 md:hidden">
            {topups.map((r) => {
              const card = cards.find((x) => x.id === r.card_id)
              const v = card?.vehicle_id ? vehicles.find((x) => x.id === card.vehicle_id) : null
              return (
                <li key={`tu-${r.id}`} className="space-y-2 bg-amber-50/40 px-4 py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold tabular-nums text-slate-800">{topupNo(r)}</span>
                    <span className="tabular-nums text-slate-600">{day((r.requested_at || r.created_at || '').slice(0, 10))}</span>
                  </div>
                  <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">Pending top up request</span>
                  <p className="text-sky-700">
                    Fleet card top up request: {card?.card_no || 'fleet card'}
                    {v ? ` (${v.reg_no || v.name})` : ''}
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">
                      Payable <b className="tabular-nums text-slate-900">{money(Number(r.amount || 0))}</b>
                    </span>
                    <ActionButton onClick={() => cancelRequest(r)} label="Cancel this top up request" Icon={IconTrash} danger disabled={busyId === r.id} />
                  </div>
                </li>
              )
            })}
            {rows.map((c, i) => {
              const ls = linesOf(c.id)
              const cash = sumUp(ls.filter((l) => l.payment !== 'fleet_card' && !isReload(l)))
              const sub = sumUp(ls.filter((l) => l.payment === 'fleet_card'))
              const reload = sumUp(ls.filter(isReload))
              return (
                <li key={c.id} className="space-y-2 px-4 py-3 text-sm">
                  {/* claim no. + status on one line, the date on the right */}
                  <div className="flex items-center gap-2">
                    <Link to={`/diesel/claims/${c.id}`} className="shrink-0 font-semibold tabular-nums text-slate-800">
                      {claimNo(c, i)}
                    </Link>
                    <span className="min-w-0 flex-1">{statusOf(c)}</span>
                    <span className="shrink-0 text-xs tabular-nums text-slate-500">{day(c.submitted_on || c.fill_date)}</span>
                  </div>
                  <div>{descOf(c, cash, sub, reload, true)}</div>
                  <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                    <span>
                      <span className="block text-slate-500">Litre</span>
                      <span className="tabular-nums text-slate-800">{num(cash.litres + sub.litres, 2)} L</span>
                    </span>
                    <span>
                      <span className="block text-slate-500">Total fuel</span>
                      <span className="tabular-nums text-slate-800">{money(cash.amount + sub.amount)}</span>
                    </span>
                    <span className="text-right">
                      <span className="block text-slate-500">Payable</span>
                      <span className="font-semibold tabular-nums text-slate-900">{money(cash.amount + reload.amount)}</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-0.5">{actionsOf(c)}</div>
                </li>
              )
            })}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1040px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="w-20 py-2.5 pl-5 pr-3">No.</th>
                  <th className="w-32 px-3 py-2.5">Date</th>
                  <th className="w-56 px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Description</th>
                  <th className="w-24 px-3 py-2.5 text-right">Litre</th>
                  <th className="w-32 px-3 py-2.5 text-right">Total fuel expenses</th>
                  <th className="w-36 px-3 py-2.5 text-right">Claim payable amount</th>
                  <th className="w-64 py-2.5 pl-6 pr-4 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {topups.map((r) => {
                  const card = cards.find((x) => x.id === r.card_id)
                  const v = card?.vehicle_id ? vehicles.find((x) => x.id === card.vehicle_id) : null
                  return (
                    <tr key={`tu-${r.id}`} className="bg-amber-50/40">
                      <td className="whitespace-nowrap py-3 pl-5 pr-3 align-middle font-semibold tabular-nums text-slate-800">{topupNo(r)}</td>
                      <td className="whitespace-nowrap px-3 py-3 align-middle font-semibold tabular-nums text-slate-800">{day((r.requested_at || r.created_at || '').slice(0, 10))}</td>
                      <td className="whitespace-nowrap px-3 py-3 align-middle">
                        <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">Pending top up request</span>
                      </td>
                      <td className="px-3 py-3 align-middle text-sky-700">
                        Fleet card top up request: {card?.card_no || 'fleet card'}
                        {v ? ` (${v.reg_no || v.name})` : ''}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums align-middle text-slate-400">—</td>
                      <td className="px-3 py-3 text-right tabular-nums align-middle text-slate-400">—</td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-900 align-middle">{money(Number(r.amount || 0))}</td>
                      <td className="py-3 pl-6 pr-4 align-middle">
                        <div className="flex items-center justify-center gap-0.5">
                          <ActionButton onClick={() => cancelRequest(r)} label="Cancel this top up request" Icon={IconTrash} danger disabled={busyId === r.id} />
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {rows.map((c, i) => {
                  const ls = linesOf(c.id)
                  const cash = sumUp(ls.filter((l) => l.payment !== 'fleet_card' && !isReload(l)))
                  const sub = sumUp(ls.filter((l) => l.payment === 'fleet_card'))
                  const reload = sumUp(ls.filter(isReload))
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/60">
                      <td className="whitespace-nowrap py-3 pl-5 pr-3 align-middle">
                        <span className="font-semibold tabular-nums text-slate-800">{claimNo(c, i)}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 align-middle font-semibold tabular-nums text-slate-800">{day(c.submitted_on || c.fill_date)}</td>
                      <td className="whitespace-nowrap px-3 py-3 align-middle">
                        {statusOf(c)}
                      </td>
                      <td className="px-3 py-3 align-middle">
                        {descOf(c, cash, sub, reload)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums align-middle">{num(cash.litres + sub.litres, 2)} L</td>
                      <td className="px-3 py-3 text-right tabular-nums align-middle">{money(cash.amount + sub.amount)}</td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-900 align-middle">{money(cash.amount + reload.amount)}</td>
                      <td className="py-3 pl-6 pr-4 align-middle">
                        <div className="flex items-center justify-center gap-0.5">{actionsOf(c)}</div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Card>
      )}
    </div>
  )
}

/** "12 days left" next to a draft; red in the last 5 days. */
export function DraftCountdown({ claim }) {
  if (claim.topup_request_id) return null // a draft from an approved top-up request is kept
  const left = Math.max(draftDaysLeft(claim), 0)
  const label = left <= 1 ? 'Last day' : `${left} days left`
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${left <= 5 ? 'bg-red-50 text-red-600' : 'bg-slate-100 text-slate-500'}`}
      title={`This draft is deleted in ${left} day${left === 1 ? '' : 's'}`}
    >
      <IconClock width={12} height={12} /> {label}
    </span>
  )
}

// An icon in the Action column. Its name shows right above it while the mouse is on it
// (also when it is greyed out: "… (not available)", or `off`: why it is not available).
function ActionButton({ to, onClick, label, Icon, danger, disabled, off = '' }) {
  const cls = `flex h-9 w-9 items-center justify-center rounded-lg ${
    danger ? 'text-slate-400 hover:bg-red-50 hover:text-red-600' : 'text-slate-500 hover:bg-slate-100 hover:text-brand'
  } disabled:cursor-not-allowed disabled:opacity-30`
  if (!to && !onClick)
    return (
      <Tip label={off || `${label} (not available)`}>
        <span className={`${cls} cursor-not-allowed opacity-30 hover:bg-transparent hover:text-slate-500`}>
          <Icon width={18} height={18} />
        </span>
      </Tip>
    )
  if (to)
    return (
      <Tip label={label}>
        <Link to={to} className={cls} aria-label={label}>
          <Icon width={18} height={18} />
        </Link>
      </Tip>
    )
  return (
    <Tip label={label}>
      <button onClick={onClick} disabled={disabled} className={cls} aria-label={label}>
        <Icon width={18} height={18} />
      </button>
    </Tip>
  )
}

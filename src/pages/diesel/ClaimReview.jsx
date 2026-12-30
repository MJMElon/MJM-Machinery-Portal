import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
import { Card } from '../../components/ui.jsx'
import { Empty, ErrorBox, Loading } from '../../components/diesel/shared.jsx'
import { approveOnPaper, decideTopup, isReload, isTopupDraft, ownClaimHint, sendBackTopupClaim, undoTopup, listCardData, listClaimCards, listClaimLines, listClaimVehicles, listClaims, listPaymentDocs, listPeople, listTopups, listVehicles, personLabel, reviewClaim, topupNo } from '../../lib/diesel.js'
import { printTopupRequest } from '../../components/diesel/TopupPrint.js'
import { printClaim } from '../../components/diesel/ClaimPrint.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { money, today } from '../../lib/format.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { claimNo } from './DieselClaims.jsx'
import { RejectModal } from '../../components/diesel/RejectModal.jsx'
import { ClaimsTable } from '../../components/diesel/ClaimsTable.jsx'
import { MarkPaidModal } from '../../components/diesel/PaymentDocs.jsx'
import { IconBack } from '../../components/icons.jsx'
import { useNotice } from '../../components/Notice.jsx'

// Claims Approval (& Payment for accountants), in tabs:
//   Pending approval  everything waiting for my approval: fuel claims of the
//                     people I approve, and their fleet card top-up requests
//                     (approving a top-up request puts a draft top-up claim
//                     in the requester's My Claims: migration 20261218)
//   To pay            approved claims, for accountants: mark paid. Every approved
//                     fleet card top-up is here from the day it is approved: Accounts
//                     attach the payment slip first; the requester then tops up,
//                     attaches the reload receipt and submits; Accounts check the
//                     receipt and mark it paid, or send it back (migration 20270113)
//   All claims        accountants: every submitted claim of the company; an approver:
//                     only the claims of the people they approve
// ?tab=pending|topay|all opens that tab (the Fuel Manage task bar).
// Same table on every claims tab (ClaimsTable.jsx). Approve / reject / mark
// paid right in the row, or several at once from the toolbar.
export default function ClaimReview() {
  const { company, access } = useOutletContext()
  const { user, isSuperAdmin } = useAuth()
  const [claims, setClaims] = useState([])
  const [lines, setLines] = useState([])
  const [people, setPeople] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [rejecting, setRejecting] = useState(null) // claim
  const [paying, setPaying] = useState(null) // claims to mark paid
  const [papering, setPapering] = useState(null) // the claim whose signed form is in: { claim, date }
  const [vouchering, setVouchering] = useState(null) // approved top-up (its draft claim) getting the payment slip
  const [sendingBack, setSendingBack] = useState(null) // top-up claim whose reload receipt is not right
  const [docs, setDocs] = useState({}) // payment documents by claim
  const navigate = useNavigate()
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')

  const [params] = useSearchParams()
  const approver = isSuperAdmin || access.admin
  const accountant = isSuperAdmin || access.pay
  const topupApprover = isSuperAdmin || Boolean(access.topupApprover)
  // Only accountants and people set to approve claims or top-up requests see this page
  // (Reports access alone is not enough).
  const claimsUser = approver || accountant
  const allowed = claimsUser || topupApprover
  const TABS = [(approver || topupApprover) && ['pending', 'Pending approval'], accountant && ['paper', 'Waiting signed form'], accountant && ['topay', 'To pay'], claimsUser && ['all', 'All claims']].filter(Boolean)
  const wanted = params.get('tab') === 'topup' ? 'pending' : params.get('tab')
  const [tab, setTab] = useState(TABS.some(([k]) => k === wanted) ? wanted : TABS[0]?.[0])
  const [tu, setTu] = useState({ topups: [], cById: new Map(), vById: new Map() }) // top-up requests I may approve

  const load = useCallback(async () => {
    if (!allowed) return setLoading(false)
    try {
      const [c, p, t] = await Promise.all([
        claimsUser ? listClaims(company.id) : [],
        listPeople(company.id).catch(() => []),
        topupApprover || accountant
          ? Promise.all([listTopups(company.id).catch(() => null), listCardData(company.id).catch(() => ({ cards: [] })), listVehicles(company.id).catch(() => [])])
          : null
      ])
      const [ls, ds] = c.length
        ? await Promise.all([listClaimLines(company.id, { claimIds: c.map((x) => x.id) }).catch(() => []), listPaymentDocs(c.filter((x) => x.status === 'paid' || x.topup_request_id).map((x) => x.id)).catch(() => ({}))])
        : [[], {}]
      setDocs(ds)
      setClaims(c)
      setLines(ls)
      setPeople(p)
      if (t) setTu({ topups: t[0] || [], cById: new Map(t[1].cards.map((x) => [x.id, x])), vById: new Map(t[2].map((v) => [v.id, v])) })
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [company.id, allowed, claimsUser, topupApprover, accountant])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  const person = new Map(people.map((p) => [p.user_id, p]))
  const nameOf = (id) => (id === user.id ? `${user.fullName || user.email} (you)` : personLabel(person.get(id)))
  // Nobody approves their own claim, except a super admin (migration 20270122)
  const canApprove = (c) =>
    c.kind === 'topup' ? c.claimant_id !== user.id || isSuperAdmin : (c.claimant_id !== user.id || isSuperAdmin) && access.approves(c.claimant_id)
  const canPay = (c) => accountant && (c.claimant_id !== user.id || isSuperAdmin)
  const linesOf = useMemo(() => {
    const m = new Map()
    for (const l of lines) m.set(l.claim_id, [...(m.get(l.claim_id) || []), l])
    return (id) => m.get(id) || []
  }, [lines])

  const sorted = [...claims].sort((a, b) => ((a.submitted_on || a.fill_date) < (b.submitted_on || b.fill_date) ? 1 : -1))
  // Top-up requests waiting for me, shown as rows of the same table
  const cardLabel = (id) => {
    const card = tu.cById.get(id)
    const v = card?.vehicle_id ? tu.vById.get(card.vehicle_id) : null
    return card ? `Fleet card ${card.card_no || ''}${v ? ` (${v.reg_no || v.name})` : ''}` : 'Fleet card'
  }
  const topupRows = tu.topups
    .filter((r) => r.status === 'pending' && (r.requested_by !== user.id || isSuperAdmin) && (isSuperAdmin || access.approvesTopup?.(r.requested_by)))
    .map((r) => ({
      id: `tu-${r.id}`,
      kind: 'topup',
      topup: r,
      claimant_id: r.requested_by,
      submitted_on: (r.requested_at || '').slice(0, 10),
      status: 'pending',
      amount: Number(r.amount || 0),
      card: cardLabel(r.card_id),
      reason: r.reason || ''
    }))
  // Pending approval: only the claims of the people I am named to approve (also for super admins);
  // a super admin approves any other claim from All claims.
  const pending = [...sorted.filter((c) => c.status === 'pending' && canApprove(c) && access.approvesNamed(c.claimant_id)), ...topupRows].sort((a, b) =>
    (a.submitted_on || a.fill_date || '') < (b.submitted_on || b.fill_date || '') ? 1 : -1
  )
  const noOf = (c, i) => (c.kind === 'topup' ? topupNo(c.topup) : claimNo(c, i))
  // To pay: approved claims, and approved top-ups still waiting for the voucher / the reload receipt
  const toPay = sorted.filter((c) => (c.status === 'approved' || isTopupDraft(c)) && canPay(c))
  const topupOf = (c) => tu.topups.find((r) => r.id === c.topup_request_id) || null
  const t = q.trim().toLowerCase()
  // All claims: accountants (and super admins) the whole company; an approver only the claims of
  // the people they approve — also when their other rights (Reports) let them read more.
  const inMyList = (c) => accountant || isSuperAdmin || access.approves(c.claimant_id)
  // a draft the claimant has not submitted is not shown (an approved top-up waiting for its receipt is)
  const all = sorted.filter((c) => inMyList(c) && (c.status !== 'draft' || c.kind === 'topup' || isTopupDraft(c)) && (!status || c.status === status) && (!t || nameOf(c.claimant_id).toLowerCase().includes(t) || claimNo(c, 0).includes(t)))
  // Waiting signed form (accountants): submitted claims with money to pay back, not yet approved.
  // The claimant prints it, the superior signs, the hard copy comes to accounts.
  const paper = sorted.filter((c) => c.status === 'pending' && !c.topup_request_id && !c.cancelled_at && canPay(c))
  const rows = tab === 'pending' ? pending : tab === 'paper' ? paper : tab === 'topay' ? toPay : all

  // Small notice at the top right after approve / reject / mark paid (counts down, then goes)
  const [notice, notify] = useNotice()
  // Undo from the notice: approve / reject → back to Pending; paid → back to approved
  async function undo(list, nextStatus) {
    setBusy(true)
    setError('')
    try {
      for (const c of list)
        if (c.kind === 'topup') await undoTopup(c.topup.id)
        else await reviewClaim(c.id, nextStatus === 'paid' ? 'approved' : 'pending', nextStatus === 'rejected' ? null : undefined)
      notify(list.length === 1 ? `${list[0].kind === 'topup' ? 'Top-up request' : 'Claim'} ${noOf(list[0], 0)}: undone` : `${list.length} items: undone`, nextStatus === 'paid' ? 'Back to Pending for reimbursement.' : 'Back to Pending for approval.', 'blue')
    } catch (e) {
      setError(e.message)
    } finally {
      await load()
      setBusy(false)
    }
  }
  function announce(list, nextStatus) {
    const word = { approved: 'approved', rejected: 'rejected', paid: list.every((c) => c.topup_request_id) ? 'completed' : 'marked paid', pending: 'back to pending' }[nextStatus] || 'saved'
    const tone = nextStatus === 'rejected' ? 'red' : nextStatus === 'paid' ? 'blue' : 'green'
    const tops = list.filter((c) => c.kind === 'topup')
    const claimsDone = list.filter((c) => c.kind !== 'topup')
    if (list.length === 1) {
      const c = list[0]
      if (c.kind === 'topup')
        return notify(
          `Top-up request ${noOf(c, 0)} ${word}`,
          nextStatus === 'approved' ? `A draft top-up claim is now in ${nameOf(c.claimant_id)}'s My Claims.` : `${nameOf(c.claimant_id)} · ${money(c.amount)}`,
          tone,
          () => undo(list, nextStatus)
        )
      return notify(`Claim ${noOf(c, 0)} ${word}`, `${nameOf(c.claimant_id)} · ${money(payableOf(c))}`, tone, () => undo(list, nextStatus))
    }
    const parts = [
      claimsDone.length && `${claimsDone.length} claim${claimsDone.length === 1 ? '' : 's'}`,
      tops.length && `${tops.length} top-up request${tops.length === 1 ? '' : 's'}`
    ].filter(Boolean)
    notify(`${parts.join(' and ')} ${word}`, `Total ${money(list.reduce((t, c) => t + payableOf(c), 0))}`, tone, () => undo(list, nextStatus))
  }

  async function act(list, nextStatus, note) {
    setBusy(true)
    setError('')
    try {
      for (const c of list)
        if (c.kind === 'topup') await decideTopup(c.topup.id, nextStatus === 'approved', note)
        else await reviewClaim(c.id, nextStatus, note ?? c.review_note)
      announce(list, nextStatus)
      await load()
    } catch (e) {
      setError(ownClaimHint(e.message, isSuperAdmin))
      await load()
    } finally {
      setBusy(false)
    }
  }

  async function sendBack(c, note) {
    setBusy(true)
    setError('')
    try {
      await sendBackTopupClaim(c.id, note)
      notify(`Top-up claim ${noOf(c, 0)} sent back`, `${nameOf(c.claimant_id)} sees the reason in My Claims and can attach the right receipt.`, 'red')
    } catch (e) {
      setError(e.message)
    } finally {
      await load()
      setBusy(false)
    }
  }
  const printRequest = (c) => printTopupRequest(company, c.topup_request_id).catch((e) => setError(e.message))
  // Print a cash claim (the claim form with its receipts), right here over the list.
  // The vehicles and fleet cards the printout names are loaded the first time.
  const { allCompanies: companies } = useCompany()
  const [printData, setPrintData] = useState(null) // { company id, vehicles, cards }
  async function printCash(c) {
    setBusy(true)
    setError('')
    try {
      let d = printData?.co === company.id ? printData : null
      if (!d) {
        const [vehicles, cards] = await Promise.all([listClaimVehicles(company.id), listClaimCards(company.id).catch(() => [])])
        d = { co: company.id, vehicles, cards }
        setPrintData(d)
      }
      const who = c.claimant_id === user.id ? user.fullName || user.email : personLabel(person.get(c.claimant_id))
      await printClaim({ company, claim: c, lines: linesOf(c.id), vehicles: d.vehicles, cards: d.cards, claimantName: who, companies })
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const sum = (ls, f) => ls.filter(f).reduce((s, l) => s + Number(l.amount || 0), 0)
  const payableOf = (c) => {
    if (c.kind === 'topup') return c.amount
    const ls = linesOf(c.id)
    return ls.length ? sum(ls, (l) => l.payment !== 'fleet_card' || isReload(l)) : Number(c.payable_amount ?? c.amount ?? 0)
  }

  if (!allowed)
    return (
      <Card>
        <Empty>You do not have the right to review claims.</Empty>
      </Card>
    )

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate('/diesel/claims')}
          className="inline-flex items-center gap-1.5 justify-self-start rounded-xl px-2 py-1.5 text-sm font-semibold text-slate-600 hover:bg-slate-100 hover:text-brand"
        >
          <IconBack width={18} height={18} /> Back to My Claims
        </button>
      </div>
      {notice}
      <ErrorBox>{error}</ErrorBox>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-2 pt-2">
          <div className="flex w-full sm:w-auto">
            {TABS.map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`relative flex flex-1 items-center justify-center gap-2 whitespace-nowrap px-2.5 py-3 text-sm font-bold sm:flex-none sm:px-5 ${tab === k ? 'fx-tab-on bg-white text-brand' : 'text-slate-600 hover:bg-white/60'}`}
              >
                {label}
                {tab === k && <span className="fx-line absolute inset-x-0 bottom-0 h-0.5 bg-brand" />}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <Loading />
        ) : (
          <ClaimsTable
            mode={tab}
            rows={rows}
            linesOf={linesOf}
            nameOf={nameOf}
            claimNo={noOf}
            payableOf={payableOf}
            busy={busy}
            canApprove={canApprove}
            canPay={canPay}
            onApprove={(list) => act(list, 'approved')}
            onReject={setRejecting}
            onPay={(list) => list.length && setPaying(list)}
            onPaper={accountant ? (c) => setPapering({ claim: c, date: today() }) : undefined}
            onVoucher={(c) => setVouchering(c)}
            onComplete={(c) => window.confirm(`Top-up claim ${claimNo(c, 0)}: the reload receipt is right, mark it as complete?`) && act([c], 'paid')}
            onSendBack={setSendingBack}
            onPrintTopup={printRequest}
            onPrint={printCash}
            topupOf={topupOf}
            docs={docs}
            onRefresh={() => {
              setLoading(true)
              load()
            }}
            search={q}
            onSearch={setQ}
            statusFilter={status}
            onStatusFilter={setStatus}
            empty={tab === 'pending' ? 'Nothing waiting for your approval.' : tab === 'paper' ? 'No submitted claim is waiting for its signed form.' : tab === 'topay' ? 'Nothing waiting for payment.' : 'No claims found.'}
          />
        )}
      </Card>

      {papering && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && setPapering(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl" role="dialog" aria-label="Signed form received">
            <p className="text-base font-bold text-slate-800">Signed form received</p>
            <p className="mt-1 text-sm text-slate-600">
              Claim {claimNo(papering.claim, 0)} · {nameOf(papering.claim.claimant_id)} · {money(payableOf(papering.claim))}. It moves to Pending for reimbursement.
            </p>
            <label className="mt-3 block text-sm font-semibold text-slate-700">
              Approved on (the day the signed hard copy was received)
              <input type="date" value={papering.date} max={today()} onChange={(e) => setPapering((p) => ({ ...p, date: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-200" />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setPapering(null)} className="h-10 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100">
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || !papering.date}
                onClick={async () => {
                  const { claim, date } = papering
                  setPapering(null)
                  setBusy(true)
                  setError('')
                  try {
                    await approveOnPaper(claim.id, date)
                    notify(`Claim ${claimNo(claim, 0)}: signed form received`, `${nameOf(claim.claimant_id)} · now Pending for reimbursement`, 'green', () => undo([claim], 'approved'))
                  } catch (e) {
                    setError(ownClaimHint(e.message, isSuperAdmin))
                  } finally {
                    await load()
                    setBusy(false)
                  }
                }}
                className="h-10 rounded-xl bg-sky-600 px-4 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {paying && (
        <MarkPaidModal claims={paying} payableOf={payableOf} claimNo={claimNo} nameOf={nameOf} onPaid={(list) => act(list, 'paid')} onClose={() => setPaying(null)} />
      )}

      {vouchering && (
        <MarkPaidModal
          voucher
          claims={[vouchering]}
          payableOf={payableOf}
          claimNo={claimNo}
          nameOf={nameOf}
          onPaid={async ([c]) => {
            notify(`Payment slip attached to top-up claim ${claimNo(c, 0)}`, `${nameOf(c.claimant_id)} sees it in My Claims.`, 'blue')
            await load()
          }}
          onClose={() => setVouchering(null)}
        />
      )}

      {sendingBack && (
        <RejectModal
          title={`Send back top-up claim ${claimNo(sendingBack, 0)}`}
          action="Send back"
          hint="What is not right with the reload receipt (the requester will see this)"
          onClose={() => setSendingBack(null)}
          onReject={(note) => {
            const c = sendingBack
            setSendingBack(null)
            sendBack(c, note)
          }}
        />
      )}

      {rejecting && (
        <RejectModal
          onClose={() => setRejecting(null)}
          onReject={(note) => {
            const c = rejecting
            setRejecting(null)
            act([c], 'rejected', note)
          }}
        />
      )}
    </div>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Badge, Button, Card, Modal } from '../../components/ui.jsx'
import { IconBuilding, IconCheck, IconPencil, IconPrint, IconTrash, IconX } from '../../components/icons.jsx'
import { ErrorBox, Loading, StatusBadge, inputCls } from '../../components/diesel/shared.jsx'
import { printClaim } from '../../components/diesel/ClaimPrint.js'
import { printTopupRequest } from '../../components/diesel/TopupPrint.js'
import {
  claimLineChecks,
  deleteClaim,
  getClaim,
  getClaimLines,
  listPaymentDocs,
  isReload,
  isSubsidisedFill,
  isTopupDraft,
  ownClaimHint,
  claimTimeline,
  topupStage,
  isCancelled,
  cancelTopupClaim,
  sendBackTopupClaim,
  linePrice,
  listClaimCards,
  listPeople,
  listClaimVehicles,
  openReceipt,
  personLabel,
  receiptUrl,
  removeReceipt,
  notifyClaim,
  reviewClaim,
  setClaimStatus,
  vehicleLabel
} from '../../lib/diesel.js'
import { day, money, num } from '../../lib/format.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { DraftCountdown, claimNo } from './DieselClaims.jsx'
import { MarkPaidModal, PaymentDocsButton } from '../../components/diesel/PaymentDocs.jsx'
import { ClaimTimeline, claimSteps } from '../../components/diesel/ClaimTimeline.jsx'
import { useNotice } from '../../components/Notice.jsx'

// One fuel claim: title (claim no., created date, status), the receipt rows
// and the totals. Top right: the claimant gets Print / Submit / Edit / Delete;
// an approver or accountant looking at someone else's claim gets only the
// review buttons there (Approve / Reject, Mark paid, …). Print opens the
// print dialog in place with the claim form (cash receipts only); ?print=1
// does so as soon as the claim has loaded.
export default function ClaimView() {
  const { company, access } = useOutletContext()
  const { user, isSuperAdmin } = useAuth()
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [claim, setClaim] = useState(null)
  const [lines, setLines] = useState([])
  const [vehicles, setVehicles] = useState([])
  const [cards, setCards] = useState([])
  const [people, setPeople] = useState([])
  const [imgs, setImgs] = useState({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [paying, setPaying] = useState(false)
  const [vouchering, setVouchering] = useState(false) // Accounts attach the payment voucher of an approved top-up
  const [sendingBack, setSendingBack] = useState(false) // Accounts: the reload receipt is not right
  const [docs, setDocs] = useState([])
  const [timeline, setTimeline] = useState(null) // the claim's steps with names and times (null before migration 20270120)
  const [checks, setChecks] = useState(null) // fleet card receipts → their Fuel Records fill-up (null before migration 20270123)
  const printedOnLoad = useRef(false)

  const load = useCallback(async () => {
    try {
      const [c, ls, v, p, cs] = await Promise.all([getClaim(id), getClaimLines(id), listClaimVehicles(company.id), listPeople(company.id).catch(() => []), listClaimCards(company.id).catch(() => [])])
      if (!c) throw new Error('Claim not found (or you have no access to it).')
      setDocs(c.status === 'paid' || c.topup_request_id ? (await listPaymentDocs([c.id]).catch(() => ({})))[c.id] || [] : [])
      setTimeline(await claimTimeline(c.id))
      setChecks(await claimLineChecks(c.id))
      setClaim(c)
      setLines(ls)
      setVehicles(v)
      setCards(cs)
      setPeople(p)
      const urls = {}
      for (const l of ls) if (l.receipt_path && !/\.pdf$/i.test(l.receipt_path)) urls[l.id] = await receiptUrl(l.receipt_path)
      setImgs(urls)
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [id, company.id])

  useEffect(() => {
    load()
  }, [load])

  const person = new Map(people.map((p) => [p.user_id, p]))
  const vById = new Map(vehicles.map((v) => [v.id, v]))
  const cById = new Map(cards.map((c) => [c.id, c]))
  const own = claim?.claimant_id === user.id
  // Every row of the claim is shown to everyone who may open it, with its receipt: fleet card
  // fill-ups need no approval (nothing to pay back), but approvers and super admins check them
  // against Fuel Records (the "Checked" line under Payment method).
  const shownLines = lines
  const { companies } = useCompany()
  const billName = (id) => {
    const c = (companies || []).find((x) => x.id === id)
    return c ? c.short_name || c.name : 'another company'
  }
  const claimantName = own ? user.fullName || user.email : personLabel(person.get(claim?.claimant_id))

  const print = () =>
    act(() => printClaim({ company, claim, lines, vehicles, cards, claimantName, companies }))

  useEffect(() => {
    if (!loading && claim && params.get('print') === '1' && !['draft', 'rejected'].includes(claim.status) && !printedOnLoad.current) {
      printedOnLoad.current = true
      print()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, claim, params])
  const canEdit = claim && own && ['pending', 'draft', 'recorded'].includes(claim.status) && access.can('claims', 'edit')
  // a fleet card top-up claim is cancelled (it stays in the list), never deleted
  const canDelete = claim && own && !claim.topup_request_id && ['pending', 'draft'].includes(claim.status) && access.can('claims', 'delete')
  const canCancel = claim && isTopupDraft(claim) && !docs.length && (own || isSuperAdmin)
  const cancelClaim = () => {
    const reason = window.prompt('Cancel this top-up claim?\nIt stays in the list as Cancelled. Reason (optional):', '')
    if (reason === null) return
    act(async () => {
      await cancelTopupClaim(claim.id, reason.trim())
      await load()
    })
  }
  const canSubmit = claim && own && claim.status === 'draft' && access.can('claims', 'edit')
  // Approve / reject: an approver named for this claimant. Mark paid: an
  // accountant, on approved claims. Nobody approves their own claim.
  // nobody approves their own claim, except a super admin (migration 20270123)
  const canApprove = claim && (!own || isSuperAdmin) && access.approves(claim.claimant_id)
  const canPay = claim && access.pay && (!own || isSuperAdmin)
  const total = shownLines.reduce((s, l) => s + Number(l.amount || 0), 0)
  const payable = shownLines.filter((l) => l.payment === 'cash').reduce((s, l) => s + Number(l.amount || 0), 0)
  const litres = shownLines.reduce((s, l) => s + Number(l.litres || 0), 0)

  async function act(fn) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(ownClaimHint(e.message, isSuperAdmin))
    } finally {
      setBusy(false)
    }
  }
  const [notice, notify] = useNotice()
  const review = (status, note) =>
    act(async () => {
      const data = await reviewClaim(claim.id, status, note ?? claim.review_note)
      setClaim((c) => ({ ...c, ...data }))
      const word = { approved: 'approved', rejected: 'rejected', paid: 'marked paid', pending: 'back to pending' }[status] || 'saved'
      const back = status === 'paid' ? 'approved' : 'pending'
      notify(`Claim ${claimNo(claim, 0)} ${word}`, `${claimantName || ''}${claimantName ? ' · ' : ''}${money(payable)}`, status === 'rejected' ? 'red' : status === 'paid' ? 'blue' : 'green', async () => {
        try {
          const undone = await reviewClaim(claim.id, back, null)
          setClaim((c) => ({ ...c, ...undone }))
          notify(`Claim ${claimNo(claim, 0)}: undone`, back === 'approved' ? 'Back to Pending for reimbursement.' : 'Back to Pending for approval.', 'blue')
        } catch (e) {
          setError(e.message)
        }
      })
    })
  const remove = () =>
    window.confirm('Delete this claim? This cannot be undone.') &&
    act(async () => {
      await deleteClaim(claim.id)
      lines.forEach((l) => removeReceipt(l.receipt_path))
      navigate('/diesel/claims', { replace: true })
    })

  if (loading) return <Loading />

  // Someone else's claim: only the review buttons (approver: approve / reject; accountant: mark paid).
  const reviewButtons = !claim || (own && !isSuperAdmin) ? null : claim.status === 'pending' && canApprove ? (
    <>
      <Button disabled={busy} onClick={() => review('approved')}>
        <IconCheck width={18} height={18} /> Approve
      </Button>
      <Button variant="secondary" className="text-red-600" disabled={busy} onClick={() => setRejecting(true)}>
        <IconX width={18} height={18} /> Reject
      </Button>
    </>
  ) : isTopupDraft(claim) && canPay ? (
    // an approved top-up, no reload receipt yet: Accounts attach the payment voucher
    <>
      <Button disabled={busy} onClick={() => setVouchering(true)}>
        {docs.length ? 'Add payment voucher' : 'Attach payment voucher'}
      </Button>
      {!own && (
        <Button variant="secondary" disabled={busy} onClick={() => act(() => printTopupRequest(company, claim.topup_request_id))}>
          Print top-up request
        </Button>
      )}
    </>
  ) : claim.status === 'approved' ? (
    <>
      {canPay &&
        (claim.topup_request_id ? (
          // a top-up: the voucher is in already; the receipt is right → finished
          <Button disabled={busy} onClick={() => window.confirm('The reload receipt is right: mark this top-up as complete?') && review('paid')}>
            Mark as complete
          </Button>
        ) : (
          <Button disabled={busy} onClick={() => setPaying(true)}>
            Mark paid
          </Button>
        ))}
      {canPay && claim.topup_request_id && (
        <Button variant="secondary" className="text-red-600" disabled={busy} onClick={() => setSendingBack(true)}>
          Send back
        </Button>
      )}
      {canApprove && (
        <Button variant="secondary" disabled={busy} onClick={() => review('pending')}>
          Back to pending
        </Button>
      )}
    </>
  ) : claim.status === 'rejected' && canApprove ? (
    <Button variant="secondary" disabled={busy} onClick={() => review('pending', null)}>
      Back to pending
    </Button>
  ) : claim.status === 'paid' && canPay ? (
    <Button variant="secondary" disabled={busy} onClick={() => window.confirm('Undo paid? The claim goes back to Approved.') && review('approved')}>
      Undo paid
    </Button>
  ) : null

  return (
    <div className="space-y-4">
      <div>
        <PageHeader
          backTo={params.get('from') === 'review' ? '/diesel/claims/review' : '/diesel/claims'}
          backLabel={params.get('from') === 'review' ? 'Back to Claims Approval' : 'Back to My Claims'}
          title={
            claim ? (
              <span className="block">
                {!own && (
                  <span className="mb-1 block text-sm font-medium text-slate-500">
                    Claimant : <b className="font-semibold text-slate-800">{claimantName || 'Unknown user'}</b>
                  </span>
                )}
              <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
                Fuel claim #{claimNo(claim, 0)}
                <span className="text-sm font-normal text-slate-500">Created on {day(claim.submitted_on || claim.fill_date)}</span>
                <StatusBadge status={claim.status} cancelled={isCancelled(claim)} stage={topupStage(claim, docs.length > 0)} />
                {claim.status === 'draft' && <DraftCountdown claim={claim} />}
                <PaymentDocsButton docs={docs} />
              </span>
              </span>
            ) : (
              'Fuel claim'
            )
          }
          right={
            claim &&
            (!own ? (
              reviewButtons && <div className="flex flex-wrap gap-2">{reviewButtons}</div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {/* a super admin's own claim: the review buttons too */}
                {reviewButtons}
                {/* a draft or a rejected claim is not printed */}
                {!['draft', 'rejected'].includes(claim.status) && (
                  <Button variant="secondary" disabled={busy} onClick={print}>
                    <IconPrint width={18} height={18} /> Print
                  </Button>
                )}
                {/* an approved top-up not claimed yet: the approved request, for Accounts to pay */}
                {isTopupDraft(claim) && (
                  <Button variant="secondary" disabled={busy} onClick={() => act(() => printTopupRequest(company, claim.topup_request_id))}>
                    <IconPrint width={18} height={18} /> Print top-up request
                  </Button>
                )}
                {canSubmit && (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        await setClaimStatus(claim.id, 'pending')
                        notifyClaim(claim.id)
                        await load() // a top-up claim goes straight to Pending for reimbursement
                      })
                    }
                  >
                    Submit claim
                  </Button>
                )}
                {canEdit && (
                  <Button variant="secondary" onClick={() => navigate(`/diesel/claims/${claim.id}/edit`)}>
                    <IconPencil width={18} height={18} /> Edit
                  </Button>
                )}
                {canDelete && (
                  <Button variant="secondary" className="text-red-600" disabled={busy} onClick={remove}>
                    <IconTrash width={18} height={18} /> Delete
                  </Button>
                )}
                {canCancel && (
                  <Button variant="secondary" className="text-red-600" disabled={busy} onClick={cancelClaim}>
                    <IconX width={18} height={18} /> Cancel top-up
                  </Button>
                )}
              </div>
            ))
          }
        />
        {notice}
        <ErrorBox>{error}</ErrorBox>
      </div>

      {claim && (
        <>
          {/* the claim's steps so far: who did each, and when */}
          <ClaimTimeline steps={claimSteps(claim, timeline, (uid) => (person.get(uid) ? personLabel(person.get(uid)) : ''))} />

          <Card className="overflow-hidden">
            {/* Plain rows, spaced like the My Claims list; the columns in the same order as the claim form */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1120px] text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="w-12 py-2.5 pl-5 pr-2">#</th>
                    <th className="w-40 px-3 py-2.5">Ref no.</th>
                    <th className="w-44 px-3 py-2.5">Receipt</th>
                    <th className="px-3 py-2.5">Description</th>
                    <th className="w-28 px-3 py-2.5 text-right">Fuel</th>
                    <th className="w-32 px-3 py-2.5 text-right">Total fuel expenses</th>
                    <th className="w-32 px-3 py-2.5 text-right">Claim payable amount</th>
                    <th className="w-36 px-3 py-2.5">Payment method</th>
                    <th className="w-44 px-3 py-2.5">Remark</th>
                    <th className="w-24 py-2.5 pl-3 pr-5 text-center">Attachment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shownLines.map((l, i) => (
                    <tr key={l.id} className="align-middle hover:bg-slate-50/60">
                      <td className="py-3 pl-5 pr-2 text-slate-500">{i + 1}</td>
                      {/* Ref no.: the vehicle, or the fleet card of a reload */}
                      <td className="px-3 py-3">
                        {isReload(l) ? (
                          <>
                            <span className="block font-medium text-sky-700">Fleet card reload</span>
                            <span className="block text-xs text-slate-500">{cById.get(l.card_id)?.card_no || 'Card'}</span>
                          </>
                        ) : l.vehicle_id ? (
                          <span className="font-medium text-slate-800">{vehicleLabel(vById.get(l.vehicle_id))}</span>
                        ) : (
                          <span className="text-slate-400">No vehicle</span>
                        )}
                      </td>
                      {/* Receipt: its date, and the receipt no. in full */}
                      <td className="px-3 py-3">
                        <span className="block whitespace-nowrap font-semibold tabular-nums text-slate-800">{day(l.fill_date)}</span>
                        {l.receipt_no && <span className="block break-all text-xs leading-snug text-slate-500">{l.receipt_no}</span>}
                      </td>
                      <td className="px-3 py-3 text-slate-700">{[l.description, l.station].filter(Boolean).join(' · ') || '—'}</td>
                      {/* Fuel: litres, then RM per litre */}
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                        <span className="block text-slate-800">{l.litres != null ? `${num(l.litres, 2)} L` : '—'}</span>
                        {linePrice(l) && (
                          <span className="block text-xs text-slate-500" title={isSubsidisedFill(l) ? 'Subsidised RM/L = Amount ÷ Litres' : 'Unit price'}>
                            {linePrice(l)} RM/L
                          </span>
                        )}
                        {isSubsidisedFill(l) && l.pump_price != null && <span className="block text-[10px] text-slate-400">pump {Number(l.pump_price).toFixed(3)}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{money(l.amount)}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-slate-900">{money(l.payment === 'cash' ? l.amount : 0)}</td>
                      <td className="px-3 py-3">
                        <span className="block text-slate-800">{l.payment === 'fleet_card' ? 'Fleet card' : 'Cash'}</span>
                        {!isReload(l) && <span className={`block text-xs font-medium ${l.payment === 'fleet_card' ? 'text-emerald-700' : 'text-amber-700'}`}>{l.payment === 'fleet_card' ? 'KPDN subsidy' : 'Non-subsidised'}</span>}
                        {checks && l.payment === 'fleet_card' && !isReload(l) && <FuelRecordCheck line={l} check={checks.get(l.id)} />}
                      </td>
                      <td className="px-3 py-3 text-slate-600">
                        {l.bill_to_company_id && (
                          <span className="mb-0.5 inline-flex max-w-full items-center gap-1 rounded-md bg-slate-800 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                            <IconBuilding width={12} height={12} className="shrink-0" />
                            <span className="truncate">Bill to {billName(l.bill_to_company_id)}</span>
                          </span>
                        )}
                        <span className="block">{l.remark || (l.bill_to_company_id ? '' : '—')}</span>
                      </td>
                      <td className="py-2 pl-3 pr-5">
                        {l.receipt_path ? (
                          <button
                            type="button"
                            onClick={() => openReceipt(l.receipt_path).catch((e) => window.alert(e.message))}
                            className="mx-auto flex h-11 w-11 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-50 transition hover:border-brand hover:ring-2 hover:ring-brand/30"
                            title="Open the receipt"
                          >
                            {imgs[l.id] ? <img src={imgs[l.id]} alt={`Receipt ${i + 1}`} className="h-full w-full object-cover" /> : <span className="text-[10px] font-bold text-red-600">PDF</span>}
                          </button>
                        ) : (
                          <span className="block text-center text-xs text-red-500">No receipt</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50/60 text-sm font-semibold text-slate-800">
                    <td className="py-2.5 pl-5 pr-2" colSpan={3} />
                    <td className="px-3 py-2.5 text-right">Total :</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{num(litres, 2)} L</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{money(total)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-brand-dark">{money(payable)}</td>
                    <td colSpan={3} />
                  </tr>
                </tfoot>
              </table>
            </div>
            {(payable === 0 || claim.resubmitted) && (
              <div className="space-y-1 px-4 py-3 text-sm text-slate-600">
                {payable === 0 && <Badge>Nothing to pay back — fleet card only</Badge>}
                {claim.resubmitted && (
                  <p className="text-xs text-amber-700">Edited and resubmitted after it was recorded: it needs approval again{payable === 0 ? '; once approved it is Recorded (nothing to pay)' : ''}.</p>
                )}
              </div>
            )}
          </Card>
        </>
      )}

      {paying && (
        <MarkPaidModal
          claims={[claim]}
          payableOf={() => payable}
          claimNo={claimNo}
          nameOf={() => claimantName}
          onPaid={async () => {
            await review('paid')
            await load()
          }}
          onClose={() => setPaying(false)}
        />
      )}

      {vouchering && (
        <MarkPaidModal voucher claims={[claim]} payableOf={() => payable} claimNo={claimNo} nameOf={() => claimantName} onPaid={load} onClose={() => setVouchering(false)} />
      )}

      {sendingBack && (
        <RejectModal
          title={`Send back top-up claim ${claimNo(claim, 0)}`}
          action="Send back"
          hint="What is not right with the reload receipt (the requester will see this)"
          onClose={() => setSendingBack(false)}
          onReject={(note) => {
            setSendingBack(false)
            act(async () => {
              await sendBackTopupClaim(claim.id, note)
              await load()
            })
          }}
        />
      )}

      {rejecting && (
        <RejectModal
          onClose={() => setRejecting(false)}
          onReject={(note) => {
            review('rejected', note)
            setRejecting(false)
          }}
        />
      )}
    </div>
  )
}

export function RejectModal({ onClose, onReject, title = 'Reject claim', action = 'Reject', hint = 'Reason (the claimant will see this)' }) {
  const [note, setNote] = useState('')
  return (
    <Modal open onClose={onClose} title={title}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (note.trim()) onReject(note.trim())
        }}
        className="space-y-3"
      >
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">{hint}</span>
          <input autoFocus required maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" variant="danger" disabled={!note.trim()}>
            {action}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

// Under a fleet card fill-up receipt: was it cross-checked with the fill-up in Fuel Records
// (same card, a day either side, RM within 0.10, or the same receipt no.)?
function FuelRecordCheck({ line, check }) {
  if (!check?.usage_id)
    return (
      <span className="mt-0.5 block text-[11px] font-semibold text-amber-700" title="No fill-up on this fleet card in Fuel Records matches this receipt yet">
        Not in Fuel Records yet
      </span>
    )
  const diff = Math.abs(Number(check.usage_amount) - Number(line.amount)) >= 0.01
  return diff ? (
    <span className="mt-0.5 block text-[11px] font-semibold text-red-600" title="The receipt and Fuel Records do not show the same RM">
      Fuel Records: {money(check.usage_amount)}
    </span>
  ) : (
    <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700" title="Matches the fill-up in Fuel Records">
      <IconCheck width={12} height={12} /> Checked
    </span>
  )
}

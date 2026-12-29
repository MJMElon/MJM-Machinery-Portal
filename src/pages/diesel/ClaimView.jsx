import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Badge, Button, Card, Modal } from '../../components/ui.jsx'
import { IconBuilding, IconCheck, IconChevron, IconPencil, IconPrint, IconTrash, IconX } from '../../components/icons.jsx'
import { ErrorBox, Loading, StatusBadge, inputCls } from '../../components/diesel/shared.jsx'
import { printClaim } from '../../components/diesel/ClaimPrint.js'
import { printTopupRequest } from '../../components/diesel/TopupPrint.js'
import {
  claimLineChecks,
  claimLineAudit,
  deleteClaim,
  getClaim,
  getClaimLines,
  listPaymentDocs,
  isReload,
  linePaths,
  isSubsidisedFill,
  isTopupDraft,
  ownClaimHint,
  claimTimeline,
  topupStage,
  isCancelled,
  cancelTopupClaim,
  cancelClaim as cancelAnyClaim,
  claimCancellable,
  claimDeletable,
  linePrice,
  listClaimCards,
  listPeople,
  listClaimVehicles,
  personLabel,
  removeReceipt,
  notifyClaim,
  reviewClaim,
  setClaimStatus,
  setClaimClaimant,
  vehicleLabel
} from '../../lib/diesel.js'
import { day, money, num } from '../../lib/format.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { DraftCountdown, claimNo } from './DieselClaims.jsx'
import { ClaimDocsButton, MarkPaidModal, PaymentDocsButton } from '../../components/diesel/PaymentDocs.jsx'
import { ClaimTimeline, claimSteps } from '../../components/diesel/ClaimTimeline.jsx'
import { RejectModal } from '../../components/diesel/RejectModal.jsx'
import { useNotice } from '../../components/Notice.jsx'
import { AdminLineActions, ClaimLineAudit, EditLineModal, MatchLineModal, UnmatchModal } from '../../components/diesel/ClaimLineAdmin.jsx'

// One fuel claim: title (claim no., created date, status), the receipt rows
// and the totals. Top right: the claimant gets Print / Submit / Edit / Delete;
// an approver or accountant looking at someone else's claim gets only the
// review buttons there (Approve / Reject, Mark paid, …). Print opens the
// print dialog in place with the claim form (cash receipts only); ?print=1
// does so as soon as the claim has loaded.
export default function ClaimView() {
  const { company, access } = useOutletContext()
  const { user, isSuperAdmin } = useAuth()
  // Fuel Manage admin of this company (or super admin): may correct / match anyone's fleet card rows
  const fixer = isSuperAdmin || Boolean(access.fuelAdmin)
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [claim, setClaim] = useState(null)
  const [lines, setLines] = useState([])
  const [vehicles, setVehicles] = useState([])
  const [cards, setCards] = useState([])
  const [people, setPeople] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [paying, setPaying] = useState(false)
  const [vouchering, setVouchering] = useState(false) // Accounts attach the payment slip of an approved top-up
  const [docs, setDocs] = useState([])
  const [timeline, setTimeline] = useState(null) // the claim's steps with names and times (null before migration 20270120)
  const [checks, setChecks] = useState(null) // fleet card receipts → their Fuel Records fill-up (null before migration 20270123)
  const printedOnLoad = useRef(false)
  // Fuel Manage admin / super admin on a fleet card row: { kind: 'edit' | 'match' | 'unmatch', line, initial? }
  const [adminOn, setAdminOn] = useState(null)
  const [audit, setAudit] = useState([])
  const [renaming, setRenaming] = useState(false) // Change claimant (User Access tick, or super admin)

  const load = useCallback(async () => {
    try {
      const [c, ls, v, p, cs] = await Promise.all([getClaim(id), getClaimLines(id), listClaimVehicles(company.id), listPeople(company.id).catch(() => []), listClaimCards(company.id).catch(() => [])])
      if (!c) throw new Error('Claim not found (or you have no access to it).')
      setDocs(c.status === 'paid' || c.topup_request_id ? (await listPaymentDocs([c.id]).catch(() => ({})))[c.id] || [] : [])
      setTimeline(await claimTimeline(c.id))
      setChecks(await claimLineChecks(c.id))
      setAudit(fixer ? await claimLineAudit(c.id) : [])
      setClaim(c)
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
  }, [id, company.id, fixer])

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
  const { allCompanies: companies } = useCompany()
  const billName = (id) => {
    const c = (companies || []).find((x) => x.id === id)
    return c ? c.short_name || c.name : 'another company'
  }
  const claimantName = own ? user.fullName || user.email : personLabel(person.get(claim?.claimant_id))

  const canClaimant = Boolean(claim) && (isSuperAdmin || access.can('claims', 'claimant'))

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
  // A recorded / approved / paid claim is never deleted: it is cancelled, with a reason, and
  // stays in the list as Cancelled (so is a fleet card top-up claim)
  const who = { userId: user.id, isSuperAdmin, pay: access.pay, canDelete: access.can('claims', 'delete'), hasDocs: docs.length > 0 }
  const canDelete = claim && own && claimDeletable(claim, who)
  const canCancel = claim && claimCancellable(claim, who).can
  const cancelClaim = (reason) =>
    act(async () => {
      await (claim.topup_request_id ? cancelTopupClaim : cancelAnyClaim)(claim.id, reason)
      await load()
    })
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
      lines.flatMap(linePaths).forEach(removeReceipt)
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
    // an approved top-up, no reload receipt yet: Accounts attach the payment slip
    <>
      <Button disabled={busy} onClick={() => setVouchering(true)}>
        {docs.length ? 'Add payment slip' : 'Attach payment slip'}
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
    </>
  ) : null
  // the "more" list right of Cancel claim (Undo paid, …)
  const moreItems = [
    claim?.status === 'paid' && canPay && { label: 'Undo paid', run: () => window.confirm('Undo paid? The claim goes back to Approved.') && review('approved') }
  ].filter(Boolean)
  const moreButton = moreItems.length > 0 && <MoreMenu items={moreItems} disabled={busy} />

  const cancelButton = canCancel && (
    <Button variant="secondary" className="text-red-600" disabled={busy} onClick={() => setCancelling(true)}>
      <IconX width={18} height={18} /> {claim.topup_request_id ? 'Cancel top-up' : 'Cancel claim'}
    </Button>
  )

  return (
    <div className="space-y-4">
      {renaming && claim && (
        <ClaimantModal
          claim={claim}
          people={people}
          onClose={() => setRenaming(false)}
          onSaved={async () => {
            setRenaming(false)
            await load()
          }}
        />
      )}
      <div>
        <PageHeader
          backTo={params.get('from') === 'review' ? '/diesel/claims/review' : '/diesel/claims'}
          backLabel={params.get('from') === 'review' ? 'Back to All Claims Manage' : 'Back to My Claims'}
          title={
            claim ? (
              <span className="block">
                {(!own || canClaimant) && (
                  <span className="mb-1 flex flex-wrap items-center gap-2 text-sm font-medium text-slate-500">
                    <span>
                      Claimant : <b className="font-semibold text-slate-800">{claimantName || 'Unknown user'}</b>
                    </span>
                    {canClaimant && (
                      <button type="button" onClick={() => setRenaming(true)} className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-brand hover:bg-brand-light">
                        <IconPencil width={13} height={13} /> Change
                      </button>
                    )}
                  </span>
                )}
              <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
                Fuel claim #{claimNo(claim, 0)}
                <span className="text-sm font-normal text-slate-500">Created on {day(claim.submitted_on || claim.fill_date)}</span>
                <StatusBadge status={claim.status} cancelled={isCancelled(claim)} stage={topupStage(claim, docs.length > 0)} />
                {claim.status === 'draft' && <DraftCountdown claim={claim} />}
                {!claim.topup_request_id && <PaymentDocsButton docs={docs} />}
              </span>
              </span>
            ) : (
              'Fuel claim'
            )
          }
          right={
            claim &&
            (!own ? (
              (reviewButtons || cancelButton || moreButton) && (
                <div className="flex flex-wrap gap-2">
                  {reviewButtons}
                  {cancelButton}
                  {moreButton}
                </div>
              )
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
                {cancelButton}
                {moreButton}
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
                    <th className="w-32 px-3 py-2.5">Receipt date</th>
                    <th className="px-3 py-2.5">Detail</th>
                    <th className="w-28 px-3 py-2.5 text-right">Litre</th>
                    <th className="w-32 px-3 py-2.5 text-right">Amount</th>
                    <th className="w-32 px-3 py-2.5 text-right">Claimable amount</th>
                    <th className="w-36 px-3 py-2.5">Payment method</th>
                    <th className="w-44 px-3 py-2.5">Remark</th>
                    <th className="w-32 py-2.5 pl-3 pr-5 text-center">Attachment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shownLines.map((l, i) => (
                    <tr key={l.id} className="align-middle hover:bg-slate-50/60">
                      <td className="py-3 pl-5 pr-2 text-slate-500">{i + 1}</td>
                      <td className="whitespace-nowrap px-3 py-3 font-semibold tabular-nums text-slate-800">{day(l.fill_date)}</td>
                      {/* Detail: receipt no., ref no. (vehicle / fleet card of a reload) and description, each with its title */}
                      <td className="px-3 py-3 text-sm leading-relaxed text-slate-700">
                        <div className="grid grid-cols-[auto_auto_1fr] gap-x-1.5">
                          <span className="text-slate-500">Receipt no.</span>
                          <span className="text-slate-500">:</span>
                          <span className="break-all">{l.receipt_no || '—'}</span>
                          <span className="text-slate-500">Ref no.</span>
                          <span className="text-slate-500">:</span>
                          <span>{isReload(l) ? `Reload fleet card · ${cById.get(l.card_id)?.card_no || 'Card'}` : l.vehicle_id ? vehicleLabel(vById.get(l.vehicle_id)) : '—'}</span>
                          <span className="text-slate-500">Description</span>
                          <span className="text-slate-500">:</span>
                          <span>{[isReload(l) ? 'Reload fleet card' : l.description, l.station].filter(Boolean).join(' · ') || '—'}</span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-slate-800">{l.litres != null ? `${num(l.litres, 3, 3)} L` : '—'}</td>
                      {/* Amount: the receipt's total, then RM per litre under it */}
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                        <span className="block text-slate-800">{money(l.amount)}</span>
                        {linePrice(l) && (
                          <span className="block text-xs text-slate-500" title={isSubsidisedFill(l) ? 'Subsidised RM/L = Amount ÷ Litres' : 'Unit price'}>
                            {linePrice(l)} RM/L
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-slate-900">{money(l.payment === 'cash' ? l.amount : 0)}</td>
                      <td className="px-3 py-3">
                        <span className="block text-slate-800">{l.payment === 'fleet_card' ? 'Fleet card' : 'Cash'}</span>
                        {isSubsidisedFill(l) && <span className="block text-xs font-medium text-emerald-700">KPDN subsidy</span>}
                      </td>
                      <td className="px-3 py-3 text-slate-600">
                        {l.bill_to_company_id && (
                          <span className="mb-0.5 inline-flex max-w-full items-center gap-1 rounded-md bg-slate-800 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                            <IconBuilding width={12} height={12} className="shrink-0" />
                            <span className="truncate">Bill to {billName(l.bill_to_company_id)}</span>
                          </span>
                        )}
                        <span className="block">{l.remark || (l.bill_to_company_id || (checks && isSubsidisedFill(l)) ? '' : '—')}</span>
                        {checks && l.payment === 'fleet_card' && !isReload(l) && <FuelRecordCheck line={l} check={checks.get(l.id)} />}
                        {/* Fuel Manage admin / super admin: correct the row / match it with Fuel Records by hand (any claim, any status) */}
                        {fixer && checks && l.payment === 'fleet_card' && !isReload(l) && (
                          <AdminLineActions
                            claim={claim}
                            line={l}
                            check={checks.get(l.id)}
                            onEdit={() => setAdminOn({ kind: 'edit', line: l })}
                            onMatch={() => setAdminOn({ kind: 'match', line: l })}
                            onUnmatch={() => setAdminOn({ kind: 'unmatch', line: l })}
                            onUseRecordRm={() =>
                              setAdminOn({ kind: 'edit', line: l, initial: { amount: String(checks.get(l.id).usage_amount), reason: 'RM changed to the Fuel Records RM' } })
                            }
                          />
                        )}
                      </td>
                      <td className="py-2 pl-3 pr-5 text-center">
                        {/* one docs icon: a click opens the files (a top-up's reload row: payment slip, then receipts) */}
                        <ClaimDocsButton docs={claim.topup_request_id && isReload(l) ? docs : []} lines={[l]} firstNo={i + 1} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50/60 text-sm font-semibold text-slate-800">
                    <td className="py-2.5 pl-5 pr-2" colSpan={2} />
                    <td className="px-3 py-2.5 text-right">Total :</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{num(litres, 3, 3)} L</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{money(total)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-brand-dark">{money(payable)}</td>
                    <td colSpan={3} />
                  </tr>
                </tfoot>
              </table>
            </div>
            {fixer && (
              <ClaimLineAudit
                rows={audit}
                lineNo={(lid) => shownLines.findIndex((x) => x.id === lid) + 1 || '?'}
                nameOf={(uid) => (uid === user.id ? user.fullName || user.email : person.get(uid) ? personLabel(person.get(uid)) : '')}
                cardNo={(cid) => cById.get(cid)?.card_no || 'another card'}
              />
            )}
            {(payable === 0 || (claim.resubmitted && claim.status === 'pending')) && (
              <div className="space-y-1 px-4 py-3 text-sm text-slate-600">
                {payable === 0 && <Badge>Nothing to pay back — fleet card only</Badge>}
                {claim.resubmitted && claim.status === 'pending' && payable > 0 && (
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

      {cancelling && (
        <RejectModal
          title={`Cancel claim ${claimNo(claim, 0)}`}
          action="Cancel claim"
          closeLabel="Back"
          hint="Reason for cancelling (required). The claim stays in the list as Cancelled."
          onClose={() => setCancelling(false)}
          onReject={(note) => {
            setCancelling(false)
            cancelClaim(note)
          }}
        />
      )}

      {adminOn && (() => {
        const done = async () => {
          setAdminOn(null)
          await load()
          notify('Claim row updated', 'Kept in the change history under the claim.', 'green')
        }
        const close = () => setAdminOn(null)
        if (adminOn.kind === 'edit') return <EditLineModal claim={claim} line={adminOn.line} initial={adminOn.initial} onClose={close} onDone={done} />
        if (adminOn.kind === 'match')
          return (
            <MatchLineModal
              line={adminOn.line}
              // the car plate of a fleet card (its vehicle), for the card lists and "moves to card"
              cardPlate={(cid) => {
                const v = vById.get(cById.get(cid)?.vehicle_id)
                return v ? v.reg_no || v.name : ''
              }}
              cardNo={(cid) => cById.get(cid)?.card_no || ''}
              companyName={company.short_name || company.name}
              onClose={close}
              onDone={done}
            />
          )
        return <UnmatchModal line={adminOn.line} check={checks?.get(adminOn.line.id)} onClose={close} onDone={done} />
      })()}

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

// Under a fleet card fill-up receipt: was it cross-checked with the fill-up in Fuel Records
// (same card, a day either side, RM within 0.10, or the same receipt no.)?
function FuelRecordCheck({ line, check }) {
  // Is there a usage record of this fill-up in Fleet Card Manage (Fuel Records)?
  // Matched record = yes; New record = only the claim has it (nobody keyed it in / not imported)
  if (!check?.usage_id)
    return (
      <span className="mt-0.5 block text-[11px] font-semibold text-amber-700" title="No usage record of this fill-up in Fleet Card Manage yet: it comes from this claim only">
        New record
      </span>
    )
  const diff = Math.abs(Number(check.usage_amount) - Number(line.amount)) >= 0.01
  return (
    <>
      <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700" title="Matched with the usage record in Fleet Card Manage">
        <IconCheck width={12} height={12} /> Matched record
      </span>
      {diff && (
        <span className="block text-[11px] font-semibold text-red-600" title="The receipt and the usage record do not show the same RM">
          Usage record: {money(check.usage_amount)}
        </span>
      )}
    </>
  )
}

/** A small button that drops a list of less-used actions (e.g. Undo paid). */
function MoreMenu({ items, disabled }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const away = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <div ref={ref} className="relative">
      <Button variant="secondary" disabled={disabled} onClick={() => setOpen((o) => !o)} aria-label="More actions" aria-expanded={open} title="More">
        More <IconChevron width={16} height={16} className={`transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />
      </Button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-1 min-w-[10rem] rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              onClick={() => {
                setOpen(false)
                it.run()
              }}
              className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// Change claimant: pick the person this claim belongs to (one of the company's Fuel Manage people).
function ClaimantModal({ claim, people, onClose, onSaved }) {
  const [pick, setPick] = useState(claim.claimant_id || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const list = [...people].filter((p) => p.user_id).sort((a, b) => personLabel(a).localeCompare(personLabel(b)))
  async function save() {
    setBusy(true)
    setError('')
    try {
      await setClaimClaimant(claim.id, pick)
      await onSaved()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }
  return (
    <Modal open onClose={onClose} title={`Change claimant · claim #${claimNo(claim, 0)}`}>
      <div className="space-y-3">
        <label className="block">
          <span className="text-sm font-semibold text-slate-700">Claimant</span>
          <select value={pick} onChange={(e) => setPick(e.target.value)} className={`${inputCls} mt-1`}>
            {!list.some((p) => p.user_id === claim.claimant_id) && <option value={claim.claimant_id || ''}>Unknown user</option>}
            {list.map((p) => (
              <option key={p.user_id} value={p.user_id}>
                {personLabel(p)}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-slate-500">The claim moves to this person’s claims.</span>
        </label>
        {error && <p className="rounded-lg bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy || !pick || pick === claim.claimant_id}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../ui.jsx'
import { IconChevron, IconCheck, IconEye, IconPaperclip, IconPrint, IconRefresh, IconSearch, IconX } from '../icons.jsx'
import { StatusBadge } from './shared.jsx'
import { PaymentDocsButton } from './PaymentDocs.jsx'
import { CLAIM_STATUS, isCancelled, isReload, linePaths, isTopupDraft, openPaymentDoc, openReceipt, receiptUrl, receiptUrls, topupStage } from '../../lib/diesel.js'
import { printFile } from '../../lib/fileViewer.js'
import { day, money, num } from '../../lib/format.js'

// Claims Approval: one table for the three tabs, same columns and spacing.
//   Pending approval  ☐ | Claim No. | Submitted | Claimant | Claim amount | Receipts | Status | ✓ ✗
//                     (fleet card top-up requests too: rows with kind 'topup',
//                     TU-0001, the card instead of receipts)
//   To pay            ☐ | … | Status (approved by … on …) | Mark paid
//                     An approved fleet card top-up is here from the day its request is
//                     approved (its claim is still a draft): "Payment slip" attaches the
//                     voucher; the row then waits for the requester's reload receipt (the
//                     Receipts column shows the voucher file and the receipt); once the
//                     receipt is in, "Mark as complete" (or send it back when it is not right).
//   All claims        … | Status (click the title to filter) | what I may do
// Toolbar on top (as in a mail inbox): tick all, refresh and ⋮ (Approve all /
// Approve all selected, or Mark all paid / Mark all selected paid); on All
// claims the search box instead. Click a receipt picture to see it big and
// move through the claim's receipts with ‹ › (or the arrow keys).

const isPdf = (p) => /\.pdf$/i.test(p || '')
/** '30 Nov 2026, 3:45 PM' (Malaysia time) */
export const dayTime = (iso) =>
  iso
    ? `${day(new Date(new Date(iso).getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10))}, ${new Date(iso).toLocaleTimeString('en-MY', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kuala_Lumpur' })}`
    : ''

export function ClaimsTable({
  mode, // 'pending' | 'topay' | 'all'
  rows,
  linesOf,
  nameOf,
  claimNo,
  payableOf,
  busy,
  canApprove = () => false,
  canPay = () => false,
  onApprove,
  onReject,
  onPay,
  onPaper, // accountant: the signed paper form is in (Pending → Pending for reimbursement)
  onVoucher, // (claim) attach the payment slip of an approved top-up
  onComplete, // (claim) a top-up whose reload receipt is right: finished (Paid) with no further window
  onSendBack, // (claim) a top-up claim whose reload receipt is not right
  onPrintTopup, // (claim) print the approved top-up request
  onPrint, // (claim) print a cash claim (the claim form with its receipts)
  topupOf = () => null, // the top-up request of a claim ({ decided_by, decided_at })
  onRefresh,
  search = '',
  onSearch,
  statusFilter = '',
  onStatusFilter,
  docs = {},
  empty
}) {
  const [picked, setPicked] = useState(() => new Set())
  const [urls, setUrls] = useState({})
  const [viewing, setViewing] = useState(null) // { claim, index }
  const ticks = mode !== 'all'

  // Signed links for every receipt picture in the list (refreshed with the list).
  const paths = rows.flatMap((c) => linesOf(c.id).flatMap(linePaths))
  const pathKey = paths.join('|')
  useEffect(() => {
    let live = true
    receiptUrls(paths, 3600)
      .then((u) => live && setUrls(u))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [pathKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setPicked(new Set()), [mode])

  // Ticks of claims no longer in the list drop off.
  const ids = new Set(rows.map((c) => c.id))
  const chosen = rows.filter((c) => picked.has(c.id))
  const allTicked = rows.length > 0 && chosen.length === rows.length
  const toggle = (id) =>
    setPicked((s) => {
      const n = new Set([...s].filter((x) => ids.has(x)))
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
  const tickAll = () => setPicked(allTicked ? new Set() : new Set(rows.map((c) => c.id)))
  const total = (list) => list.reduce((s, c) => s + payableOf(c), 0)

  async function bulk(list) {
    // Mark paid opens its own window (documents + confirm)
    if (mode !== 'pending') return onPay(list.filter((c) => c.status === 'approved'))
    if (list.length > 1 && !window.confirm(`Approve ${list.length} claims (${money(total(list))})?`)) return
    await onApprove(list)
    setPicked(new Set())
  }

  // one entry per receipt file (a row can have more than one)
  const receiptsOf = (c) => linesOf(c.id).flatMap((l) => linePaths(l).map((p, j) => ({ ...l, receipt_path: p, id: j ? `${l.id}-${j}` : l.id })))
  // The receipt pictures of a claim: click one to see it big
  const receiptThumbs = (c, pics) => (
    <div className="flex flex-wrap gap-1.5">
      {pics.map((l, i) => (
        <button
          key={l.id}
          type="button"
          onClick={() => setViewing({ claim: c, index: i })}
          className="h-11 w-11 overflow-hidden rounded-md border border-slate-200 bg-slate-50 transition hover:border-brand hover:ring-2 hover:ring-brand/30"
          title={`Receipt ${i + 1} · ${day(l.fill_date)} · ${money(l.amount)}`}
        >
          {isPdf(l.receipt_path) ? (
            <span className="flex h-full items-center justify-center text-[10px] font-bold text-red-600">PDF</span>
          ) : urls[l.receipt_path] ? (
            <img src={urls[l.receipt_path]} alt={`Receipt ${i + 1}`} loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <span className="block h-full w-full animate-pulse bg-slate-100" />
          )}
        </button>
      ))}
    </div>
  )

  const bulkLabel =
    mode === 'pending'
      ? chosen.length
        ? `Approve all selected (${chosen.length})`
        : 'Approve all'
      : chosen.length
      ? `Mark all selected paid (${chosen.length})`
      : 'Mark all paid'
  const showStatus = true // every tab, so the columns line up when switching tabs
  const round = 'flex h-9 w-9 items-center justify-center rounded-full disabled:opacity-50'

  // One claim's pieces: shown as a table row (web) and as a card (mobile)
  const partsOf = (c) => {
    const ls = linesOf(c.id)
    const litres = ls.reduce((s, l) => s + Number(l.litres || 0), 0)
    const pics = receiptsOf(c)
    const approveHere = c.status === 'pending' && canApprove(c)
    const payHere = !c.kind && c.status === 'approved' && canPay(c)
    // a submitted claim (not a top-up) the accountant may move on from the signed form
    const paperHere = Boolean(onPaper) && !c.kind && !c.topup_request_id && c.status === 'pending' && !isCancelled(c) && canPay(c)
    const topup = c.kind === 'topup'
    // an approved top-up whose reload receipt is not in yet (its claim is a draft)
    const waiting = !c.kind && isTopupDraft(c)
    const tuReq = !c.kind && c.topup_request_id ? topupOf(c) : null
    // what kind of receipts the claim has: cash (non-subsidised), fleet card (diesel subsidy), card reload
    const kinds = topup
      ? [['Top-up request', 'bg-sky-50 text-sky-700']]
      : [
          ls.some((l) => !isReload(l) && l.payment !== 'fleet_card') && ['Cash receipt', 'bg-amber-50 text-amber-700'],
          ls.some((l) => !isReload(l) && l.payment === 'fleet_card') && ['Diesel subsidy', 'bg-emerald-50 text-emerald-700'],
          ls.some(isReload) && ['Card reload', 'bg-sky-50 text-sky-700']
        ].filter(Boolean)
    return {
      ls,
      litres,
      type: kinds.length ? (
        <span className="flex flex-col items-start gap-1">
          {kinds.map(([label, cls]) => (
            <span key={label} className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>
              {label}
            </span>
          ))}
        </span>
      ) : (
        <span className="text-xs text-slate-400">—</span>
      ),
      no: (
        <>
        {topup ? (
          <span className="font-semibold tabular-nums text-slate-800">{claimNo(c, 0)}</span>
        ) : (
          <Link to={`/diesel/claims/${c.id}?from=review`} className="font-semibold tabular-nums text-slate-800 hover:text-brand">
            {claimNo(c, 0)}
          </Link>
        )}
        </>
      ),
      amount: (
        <>
        <span className="block font-semibold tabular-nums text-slate-900">{money(payableOf(c))}</span>
        {(topup || c.topup_request_id) && <span className="text-xs font-medium text-sky-700">Top-up</span>}
        {litres > 0 && <span className="text-xs tabular-nums text-slate-500">{num(litres, 3, 3)} L</span>}
        </>
      ),
      receipts: (
        <>
        {topup ? (
          <span className="block min-w-0">
            <span className="block font-medium leading-snug text-slate-700">{c.card}</span>
            {c.reason && <span className="block truncate text-xs text-slate-500" title={c.reason}>{c.reason}</span>}
          </span>
        ) : c.topup_request_id ? (
          // a top-up: the payment slip from Accounts, then the requester's reload receipt
          <div className="space-y-1.5">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Payment slip</p>
              <VoucherFiles docs={docs[c.id]} />
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Receipt</p>
              {pics.length === 0 ? <span className="text-xs text-slate-400">Not attached yet</span> : receiptThumbs(c, pics)}
            </div>
          </div>
        ) : pics.length === 0 ? (
          <span className="text-xs text-slate-400">No receipt attached</span>
        ) : (
          receiptThumbs(c, pics)
        )}
        </>
      ),
      status: (
        <>
          <span className="inline-flex items-center gap-1.5">
            <StatusBadge status={c.status} cancelled={isCancelled(c)} stage={topup ? null : topupStage(c, docs[c.id]?.length > 0)} />
            {!topup && !c.topup_request_id && <PaymentDocsButton docs={docs[c.id]} />}
          </span>
          {topup ? (
            <span className="mt-1 block pl-2 text-xs leading-snug text-slate-500">Fleet card top-up request</span>
          ) : waiting ? (
            <span className="mt-1 block pl-2 text-xs leading-snug text-slate-500">
              {tuReq?.decided_at && (
                <span className="block">
                  Approved by {nameOf(tuReq.decided_by)} <span className="whitespace-nowrap">on {dayTime(tuReq.decided_at)}</span>
                </span>
              )}
              {c.review_note && (
                <span className="block font-semibold text-red-600" title={c.review_note}>
                  Sent back to the requester: {c.review_note}
                </span>
              )}
            </span>
          ) : (
            <StatusLine claim={c} nameOf={nameOf} />
          )}
        </>
      ),
      actions: (
        <>
          {approveHere && (
            <>
              <Tip label="Approve">
                <button type="button" disabled={busy} onClick={() => onApprove([c])} className={`${round} bg-green-600 text-white shadow-sm hover:bg-green-700`} aria-label={`Approve ${claimNo(c, 0)}`}>
                  <IconCheck width={18} height={18} />
                </button>
              </Tip>
              <Tip label="Reject">
                <button type="button" disabled={busy} onClick={() => onReject(c)} className={`${round} border border-red-200 bg-white text-red-600 hover:bg-red-50`} aria-label={`Reject ${claimNo(c, 0)}`}>
                  <IconX width={18} height={18} />
                </button>
              </Tip>
            </>
          )}
          {paperHere && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onPaper(c)}
              className="flex h-9 items-center justify-center whitespace-nowrap rounded-full border border-sky-300 bg-sky-50 px-3 text-xs font-semibold text-sky-800 shadow-sm hover:bg-sky-100 disabled:opacity-50"
              title="The signed claim form (hard copy) is received: move to Pending for reimbursement"
            >
              Signed form received
            </button>
          )}
          {payHere && c.topup_request_id && onComplete ? (
            // a top-up: the voucher is in already; the receipt is right → finished
            <button
              type="button"
              disabled={busy}
              onClick={() => onComplete(c)}
              className="flex h-9 items-center justify-center whitespace-nowrap rounded-full bg-emerald-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
              title="The reload receipt is right: this top-up is complete"
            >
              Mark as complete
            </button>
          ) : payHere && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onPay([c])}
              className="flex h-9 items-center justify-center whitespace-nowrap rounded-full bg-emerald-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
              title="Mark paid"
            >
              Mark paid
            </button>
          )}
          {/* the voucher is attached once; after that the row waits for the requester's receipt */}
          {waiting && canPay(c) && onVoucher && !docs[c.id]?.length && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onVoucher(c)}
              className="flex h-9 items-center justify-center whitespace-nowrap rounded-full bg-sky-600 px-3 text-xs font-semibold text-white shadow-sm hover:bg-sky-700 disabled:opacity-50"
              title="Attach the payment slip"
            >
              Payment slip
            </button>
          )}
          {payHere && c.topup_request_id && onSendBack && (
            <Tip label="Receipt not right: send back">
              <button type="button" disabled={busy} onClick={() => onSendBack(c)} className={`${round} border border-red-200 bg-white text-red-600 hover:bg-red-50`} aria-label={`Send back ${claimNo(c, 0)}`}>
                <IconX width={18} height={18} />
              </button>
            </Tip>
          )}
          {!topup && c.topup_request_id && onPrintTopup && (
            <Tip label="Print the top-up request">
              <button type="button" disabled={busy} onClick={() => onPrintTopup(c)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-brand" aria-label="Print the top-up request">
                <IconPrint width={18} height={18} />
              </button>
            </Tip>
          )}
          {!topup && !c.topup_request_id && onPrint && (
            <Tip label="Print claim">
              <button type="button" disabled={busy} onClick={() => onPrint(c)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-brand disabled:opacity-50" aria-label={`Print claim ${claimNo(c, 0)}`}>
                <IconPrint width={18} height={18} />
              </button>
            </Tip>
          )}
          {topup ? (
            <span className="h-9 w-9" aria-hidden="true" />
          ) : (
          <Tip label="View claim">
            <Link to={`/diesel/claims/${c.id}?from=review`} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-brand" aria-label="View claim">
              <IconEye width={18} height={18} />
            </Link>
          </Tip>
          )}
        </>
      )
    }
  }


  return (
    <>
      {/* Toolbar */}
      <div className="flex min-h-[53px] flex-wrap items-center gap-1 border-b border-slate-200 px-2 py-2">
        {ticks && (
          <label className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full hover:bg-slate-100" title={allTicked ? 'Untick all' : 'Tick all'}>
            <input
              type="checkbox"
              checked={allTicked}
              ref={(el) => el && (el.indeterminate = chosen.length > 0 && !allTicked)}
              onChange={tickAll}
              className="h-4 w-4 cursor-pointer rounded border-slate-400"
              aria-label="Tick all"
            />
          </label>
        )}
        {mode !== 'all' && (
          <button type="button" onClick={onRefresh} disabled={busy} className={`${round} text-slate-600 hover:bg-slate-100`} title="Refresh" aria-label="Refresh">
            <IconRefresh width={18} height={18} />
          </button>
        )}
        {ticks && <MoreMenu disabled={busy || rows.length === 0} label={bulkLabel} onPick={() => bulk(chosen.length ? chosen : rows)} />}
        {ticks && chosen.length > 0 && <span className="ml-2 text-xs font-medium text-slate-500">{chosen.length} selected</span>}
        {mode === 'all' && (
          <label className="relative w-full max-w-xs">
            <IconSearch width={16} height={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => onSearch(e.target.value)}
              placeholder="Search name or claim no."
              className="h-9 w-full rounded-full border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm outline-none focus:border-brand focus:bg-white"
            />
          </label>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="py-14 text-center text-sm text-slate-500">
          {mode === 'all' && statusFilter ? (
            <>
              <p>No claims with the status {CLAIM_STATUS[statusFilter]?.label || statusFilter}.</p>
              <button type="button" onClick={() => onStatusFilter('')} className="mt-2 font-semibold text-brand hover:underline">
                Show all statuses
              </button>
            </>
          ) : (
            <p>{empty}</p>
          )}
        </div>
      ) : (
        <>
        {/* Mobile: one card per claim, everything in view (no side scrolling) */}
        <ul className="divide-y divide-slate-100 md:hidden">
          {mode === 'all' && (
            <li className="flex items-center gap-2 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <StatusFilter value={statusFilter} onChange={onStatusFilter} />
            </li>
          )}
          {rows.map((c) => {
            const p = partsOf(c)
            return (
              <li key={c.id} className={`space-y-2 px-4 py-3 text-sm ${picked.has(c.id) ? 'bg-brand-light/30' : ''}`}>
                <div className="flex items-center gap-2">
                  {ticks && (
                    <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} className="h-4 w-4 shrink-0 rounded border-slate-300" aria-label={`Tick ${claimNo(c, 0)}`} />
                  )}
                  <span className="min-w-0">{p.no}</span>
                  <span className="ml-auto shrink-0 tabular-nums text-slate-600">{day(submittedDay(c))}</span>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0 break-words font-medium text-slate-800">
                    {nameOf(c.claimant_id)}
                    <span className="mt-1 block">{p.type}</span>
                  </span>
                  <span className="shrink-0 text-right">{p.amount}</span>
                </div>
                <div className="min-w-0">{p.status}</div>
                <div className="min-w-0">{p.receipts}</div>
                <div className="flex flex-wrap items-center justify-end gap-1.5">{p.actions}</div>
              </li>
            )
          })}
        </ul>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1180px] table-fixed text-sm">
            <colgroup>
              <col style={{ width: 52 }} />
              {/* the first columns narrow, so the status and the action buttons have their own room */}
              <col style={{ width: '7%' }} />
              <col style={{ width: '9%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '9%' }} />
              <col style={{ width: '10%' }} />
              <col />
              {showStatus && <col style={{ width: '18%' }} />}
              <col style={{ width: mode === 'pending' ? 150 : onPaper ? 250 : 180 }} />
            </colgroup>
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-2.5" />
                <th className="px-3 py-2.5">Claim No.</th>
                <th className="px-3 py-2.5">Submitted</th>
                <th className="px-3 py-2.5">Claimant</th>
                <th className="px-3 py-2.5">Type</th>
                <th className="px-3 py-2.5 text-right">Claim amount</th>
                <th className="px-3 py-2.5">Receipts</th>
                {showStatus && (
                  <th className="px-3 py-1.5">{mode === 'all' ? <StatusFilter value={statusFilter} onChange={onStatusFilter} /> : 'Status'}</th>
                )}
                <th className="py-2.5 pl-2 pr-4 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((c) => {
                const p = partsOf(c)
                return (
                <tr key={c.id} className={`h-16 align-middle hover:bg-slate-50/60 ${picked.has(c.id) ? 'bg-brand-light/30' : ''}`}>
                    <td className="py-3 text-center">
                      {ticks && (
                        <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} className="h-4 w-4 rounded border-slate-300" aria-label={`Tick ${claimNo(c, 0)}`} />
                      )}
                    </td>
                    <td className="px-3 py-2.5">{p.no}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-semibold tabular-nums text-slate-800">{day(submittedDay(c))}</td>
                    <td className="truncate px-3 py-2.5 font-medium text-slate-800" title={nameOf(c.claimant_id)}>
                      {nameOf(c.claimant_id)}
                    </td>
                    <td className="px-3 py-2.5">{p.type}</td>
                    <td className="px-3 py-2.5 text-right">{p.amount}</td>
                    <td className="px-3 py-2.5">{p.receipts}</td>
                    {showStatus && <td className="px-3 py-2.5">{p.status}</td>}
                    <td className="py-2.5 pl-2 pr-4">
                      <div className="flex flex-wrap items-center justify-center gap-1.5">{p.actions}</div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        </>
      )}

      {viewing && (
        <ReceiptViewer
          title={`${nameOf(viewing.claim.claimant_id)} · Claim ${claimNo(viewing.claim, 0)}`}
          lines={receiptsOf(viewing.claim)}
          urls={urls}
          start={viewing.index}
          onClose={() => setViewing(null)}
        />
      )}
    </>
  )
}

/** The payment slip files of a top-up claim: click a name to open the file. */
function VoucherFiles({ docs }) {
  const [busy, setBusy] = useState(null)
  if (!docs?.length) return <span className="text-xs text-slate-400">Not attached yet</span>
  const open = async (d) => {
    setBusy(d.id)
    try {
      await openPaymentDoc(d) // a floating window over the page
    } catch (e) {
      window.alert(e.message)
    } finally {
      setBusy(null)
    }
  }
  return (
    <span className="flex flex-col items-start gap-0.5">
      {docs.map((d) => (
        <button
          key={d.id}
          type="button"
          disabled={busy === d.id}
          onClick={() => open(d)}
          className="inline-flex max-w-full items-center gap-1 rounded-md bg-blue-50 px-1.5 py-0.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-60"
          title={`Open ${d.file_name || 'the payment slip'}`}
        >
          <IconPaperclip width={12} height={12} className="shrink-0" />
          <span className="truncate">{d.file_name || 'Payment slip'}</span>
        </button>
      ))}
    </span>
  )
}

/** A label that shows right above a button while the mouse is on it. */
export function Tip({ label, children }) {
  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-800 px-2 py-1 text-xs font-semibold text-white opacity-0 shadow transition-opacity duration-100 group-hover/tip:opacity-100 group-focus-within/tip:opacity-100"
      >
        {label}
      </span>
    </span>
  )
}

/** The day the claim was really submitted (Malaysia time); a claim from before that was kept: its claim date. */
const submittedDay = (c) => (c.submitted_at ? new Date(new Date(c.submitted_at).getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10) : c.submitted_on || c.fill_date)

/** Under the status: who did it and when ("Approved by Ahmad on 22 Nov 2026"). */
function StatusLine({ claim, nameOf }) {
  if (isCancelled(claim))
    return (
      <span className="mt-1 block pl-2 text-xs leading-snug text-slate-500" title={claim.review_note || ''}>
        Cancelled by {nameOf(claim.cancelled_by)} <span className="whitespace-nowrap">on {day(new Date(new Date(claim.cancelled_at).getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10))}</span>
      </span>
    )
  const verb = { approved: 'Approved', rejected: 'Rejected', paid: 'Paid' }[claim.status]
  if (!verb || !claim.reviewed_at) return null
  // approved on the signed paper form: the day the hard copy was received, and who took it in
  if (claim.status === 'approved' && claim.paper_approved_on)
    return (
      <span className="mt-1 block pl-2 text-xs leading-snug text-slate-500" title={claim.review_note || ''}>
        Signed form received <span className="whitespace-nowrap">on {day(claim.paper_approved_on)}</span> · by {nameOf(claim.reviewed_by)}
      </span>
    )
  return (
    <span className="mt-1 block pl-2 text-xs leading-snug text-slate-500" title={claim.review_note || ''}>
      {verb} by {nameOf(claim.reviewed_by)} <span className="whitespace-nowrap">on {day(claim.reviewed_at.slice(0, 10))}</span>
    </span>
  )
}

/** The Status column title of All claims: click it to show only one status. */
function StatusFilter({ value, onChange }) {
  // The list floats over the page (fixed on the screen under the title), so the
  // table's scroll box never cuts it off, however few rows there are.
  const [pos, setPos] = useState(null) // { top, left } while open
  const open = Boolean(pos)
  useEffect(() => {
    if (!open) return
    const close = () => setPos(null)
    window.addEventListener('click', close)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])
  const pick = (v) => {
    onChange(v)
    setPos(null)
  }
  const toggle = (e) => {
    e.stopPropagation()
    if (open) return setPos(null)
    const r = e.currentTarget.getBoundingClientRect()
    const w = 240
    setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) })
  }
  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        className={`-ml-2 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold uppercase tracking-wide hover:bg-slate-200/60 ${value ? 'text-brand' : ''}`}
        aria-expanded={open}
      >
        {value ? CLAIM_STATUS[value]?.label || value : 'Status'}
        <IconChevron width={14} height={14} className={`transition ${open ? '-rotate-90' : 'rotate-90'}`} />
      </button>
      {open && (
        <div
          className="fixed z-50 w-60 rounded-xl border border-slate-200 bg-white py-1 normal-case tracking-normal shadow-lg"
          style={{ top: pos.top, left: pos.left }}
          onClick={(e) => e.stopPropagation()}
        >
          {[['', 'All statuses'], ...Object.entries(CLAIM_STATUS).filter(([k]) => k !== 'draft').map(([k, v]) => [k, v.label])].map(([k, label]) => (
            <button
              key={k || 'all'}
              type="button"
              onClick={() => pick(k)}
              className={`flex w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm hover:bg-slate-50 ${value === k ? 'font-semibold text-brand' : 'font-medium text-slate-700'}`}
            >
              {label}
              {value === k && <IconCheck width={14} height={14} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** ⋮ button with one action under it. */
function MoreMenu({ label, onPick, disabled }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [open])
  return (
    <div className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => (e.stopPropagation(), setOpen((o) => !o))}
        className={`flex h-9 w-9 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100 disabled:opacity-40 ${open ? 'bg-slate-200' : ''}`}
        title="More"
        aria-label="More"
        aria-expanded={open}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="12" cy="5" r="1.9" />
          <circle cx="12" cy="12" r="1.9" />
          <circle cx="12" cy="19" r="1.9" />
        </svg>
      </button>
      {open && (
        <div className="absolute left-0 top-10 z-20 min-w-[240px] rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              onPick()
            }}
            className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <IconCheck width={16} height={16} className="text-green-600" /> {label}
          </button>
        </div>
      )}
    </div>
  )
}

/** A claim's receipts shown big, one at a time, with ‹ › and the arrow keys. */
export function ReceiptViewer({ title, lines, urls, start = 0, onClose }) {
  const [i, setI] = useState(start)
  const n = lines.length
  const go = (d) => setI((x) => (x + d + n) % n)
  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [n]) // eslint-disable-line react-hooks/exhaustive-deps
  const [printing, setPrinting] = useState(false)
  const l = lines[i]
  if (!l) return null
  // Print this receipt straight away (the print dialog; nothing is saved on the computer)
  const print = async () => {
    setPrinting(true)
    try {
      const url = urls[l.receipt_path] || (await receiptUrl(l.receipt_path))
      if (!url) throw new Error('Could not open the receipt.')
      await printFile(url, { name: `Receipt ${i + 1}`, pdf: isPdf(l.receipt_path) })
    } catch (e) {
      window.alert(e.message)
    } finally {
      setPrinting(false)
    }
  }
  const kind = isReload(l) ? 'Fleet card reload' : l.payment === 'fleet_card' ? 'Fleet card' : 'Cash'
  const arrow = 'absolute top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-slate-700 shadow-lg hover:bg-white'
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/90" onClick={onClose} role="dialog" aria-modal="true" aria-label="Receipts">
      <div className="flex items-center justify-between gap-3 px-4 py-3 text-white" onClick={(e) => e.stopPropagation()}>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</p>
        <button type="button" disabled={printing} onClick={print} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white px-3 text-xs font-semibold text-slate-900 hover:bg-white/90 disabled:opacity-60" aria-label="Print this receipt">
          <IconPrint width={16} height={16} /> {printing ? 'Preparing…' : 'Print'}
        </button>
        <button type="button" onClick={onClose} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-white/15" aria-label="Close">
          <IconX width={20} height={20} />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-14 pb-2" onClick={onClose}>
        <div onClick={(e) => e.stopPropagation()} className="flex max-h-full max-w-full items-center justify-center">
          {isPdf(l.receipt_path) ? (
            <div className="rounded-xl bg-white p-8 text-center">
              <p className="mb-3 text-sm text-slate-600">This receipt is a PDF file.</p>
              <Button onClick={() => openReceipt(l.receipt_path).catch((e) => window.alert(e.message))}>Open the PDF</Button>
            </div>
          ) : urls[l.receipt_path] ? (
            <img src={urls[l.receipt_path]} alt={`Receipt ${i + 1}`} className="max-h-[calc(100dvh-9rem)] max-w-full rounded-lg bg-white object-contain shadow-2xl" />
          ) : (
            <p className="text-sm text-white/70">Loading…</p>
          )}
        </div>
        {n > 1 && (
          <>
            <button type="button" className={`${arrow} left-3`} onClick={(e) => (e.stopPropagation(), go(-1))} aria-label="Previous receipt">
              <IconChevron width={22} height={22} className="rotate-180" />
            </button>
            <button type="button" className={`${arrow} right-3`} onClick={(e) => (e.stopPropagation(), go(1))} aria-label="Next receipt">
              <IconChevron width={22} height={22} />
            </button>
          </>
        )}
      </div>
      <div className="px-4 pb-4 text-center text-sm text-white" onClick={(e) => e.stopPropagation()}>
        <span className="font-semibold">
          Receipt {i + 1} of {n}
        </span>
        <span className="text-white/75">
          {' '}
          · {day(l.fill_date)} · {kind} · {money(l.amount)}
          {Number(l.litres) > 0 ? ` · ${num(l.litres, 3, 3)} L` : ''}
          {l.receipt_no ? ` · No. ${l.receipt_no}` : ''}
        </span>
      </div>
    </div>
  )
}

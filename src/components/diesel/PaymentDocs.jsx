import { useEffect, useRef, useState } from 'react'
import { Button, Modal } from '../ui.jsx'
import { IconPaperclip, IconTrash } from '../icons.jsx'
import { addPaymentDoc, openPaymentDoc, openReceipt, paymentDocUrl } from '../../lib/diesel.js'
import { day, money } from '../../lib/format.js'
import { viewerOpen } from '../../lib/fileViewer.js'

// Payment documents of a fuel claim (the accountant's bank slip, transfer
// screenshot or PDF; for a fleet card top-up: the payment slip, attached
// before the reload receipt). MarkPaidModal: the accountant attaches them
// while marking claims paid, or (voucher) only attaches them. PaymentDocsButton: the paper-clip next to
// "Paid" that shows them (claimant, approvers, accountants).

const isPdf = (d) => /\.pdf$/i.test(d.path || '')

/**
 * Attachment column of the claims list: one paper-clip with the number of files. One file: a click
 * opens it. More: a small panel drops under the clip (not a window) with "Payment slip" and its
 * files, then "Receipts" and every receipt of the claim's rows; click a name to view it.
 */
export function ClaimDocsButton({ docs, lines, firstNo = 1 }) {
  const [pos, setPos] = useState(null)
  const [error, setError] = useState('')
  const btn = useRef(null)
  const box = useRef(null)
  const slips = (docs || []).map((d) => ({ key: d.id, name: d.file_name || 'Payment slip', open: () => openPaymentDoc(d) }))
  const receipts = (lines || []).flatMap((l, i) => {
    const paths = [l.receipt_path, ...(l.more_receipts || [])].filter(Boolean)
    return paths.map((p, k) => ({
      key: p,
      name: `Receipt ${i + firstNo}${paths.length > 1 ? `.${k + 1}` : ''} · ${day(l.fill_date)} · ${money(l.amount)}`,
      open: () => openReceipt(p)
    }))
  })
  const all = [...slips, ...receipts]
  useEffect(() => {
    if (!pos) return
    const away = (e) => !viewerOpen(e) && box.current && !box.current.contains(e.target) && btn.current && !btn.current.contains(e.target) && setPos(null)
    const close = () => setPos(null)
    const esc = (e) => e.key === 'Escape' && !document.querySelector('[data-file-viewer]') && setPos(null)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    window.addEventListener('resize', close)
    const moved = (e) => !viewerOpen(e) && box.current && !box.current.contains(e.target) && close()
    window.addEventListener('scroll', moved, true)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', moved, true)
    }
  }, [pos])
  if (!all.length) return <span className="text-xs text-slate-300">—</span>
  const open = (f) => {
    setError('')
    f.open().catch((e) => setError(e.message || 'Could not open the file.'))
  }
  const click = () => {
    if (all.length === 1) return open(all[0])
    if (pos) return setPos(null)
    const r = btn.current.getBoundingClientRect()
    const below = window.innerHeight - r.bottom
    setPos({ left: Math.min(r.left, window.innerWidth - 300), ...(below < 300 ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
  }
  const section = (title, list) =>
    list.length > 0 && (
      <div className="mt-1 first:mt-0">
        <p className="px-1.5 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{title}</p>
        {list.map((f) => (
          <button key={f.key} type="button" onClick={() => open(f)} className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs text-slate-700 hover:bg-slate-100 hover:text-brand" title={`View ${f.name}`}>
            <IconPaperclip width={12} height={12} className="shrink-0 text-slate-400" />
            <span className="truncate">{f.name}</span>
          </button>
        ))}
      </div>
    )
  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={click}
        className="inline-flex h-7 items-center gap-0.5 rounded-full bg-blue-50 px-2 text-xs font-semibold text-blue-700 hover:bg-blue-100"
        title={all.length === 1 ? `Open ${all[0].name}` : `${all.length} files`}
        aria-label="Attachments"
      >
        <IconPaperclip width={14} height={14} />
        {all.length > 1 && all.length}
      </button>
      {all.length === 1 && error && <span className="ml-1 text-[11px] text-red-600">{error}</span>}
      {pos && (
        <div ref={box} style={{ position: 'fixed', left: pos.left, top: pos.top, bottom: pos.bottom, zIndex: 60 }} className="max-h-80 w-72 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
          {section('Payment slip', slips)}
          {section('Receipts', receipts)}
          {error && <p className="px-1.5 pt-1 text-[11px] text-red-600">{error}</p>}
        </div>
      )}
    </>
  )
}

/** Paper-clip next to the Paid status; opens the documents. Nothing when there are none. */
export function PaymentDocsButton({ docs }) {
  const [open, setOpen] = useState(false)
  if (!docs?.length) return null
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-6 items-center gap-0.5 rounded-full bg-blue-50 px-1.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
        title="Payment documents"
        aria-label="Payment documents"
      >
        <IconPaperclip width={13} height={13} />
        {docs.length > 1 && docs.length}
      </button>
      {open && <DocsModal docs={docs} onClose={() => setOpen(false)} />}
    </>
  )
}

function DocsModal({ docs, onClose }) {
  const [urls, setUrls] = useState({})
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    Promise.all(docs.map((d) => paymentDocUrl(d.path).then((u) => [d.id, u]).catch(() => [d.id, null]))).then((pairs) => {
      if (!live) return
      setUrls(Object.fromEntries(pairs))
      if (pairs.some(([, u]) => !u)) setError('Some documents could not be opened.')
    })
    return () => {
      live = false
    }
  }, [docs])
  return (
    <Modal open onClose={onClose} title="Payment documents" wide>
      <div className="grid gap-3 sm:grid-cols-2">
        {docs.map((d) => (
          <button
            key={d.id}
            type="button"
            // opens in a floating window over the page (not a new tab)
            onClick={() => openPaymentDoc(d).catch((e) => setError(e.message))}
            className="group block overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-left hover:border-brand"
          >
            <div className="flex h-48 items-center justify-center bg-white">
              {isPdf(d) ? (
                <span className="rounded-lg bg-red-50 px-3 py-2 text-sm font-bold text-red-600">PDF</span>
              ) : urls[d.id] ? (
                <img src={urls[d.id]} alt={d.file_name || 'Payment document'} className="h-full w-full object-contain" />
              ) : (
                <span className="h-full w-full animate-pulse bg-slate-100" />
              )}
            </div>
            <p className="truncate border-t border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 group-hover:text-brand">{d.file_name || 'Document'} · open</p>
          </button>
        ))}
      </div>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      <div className="mt-4 flex justify-end">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  )
}

/**
 * Mark claims paid: attach the payment documents (optional, pictures or PDF),
 * then the claims turn Paid. Several claims at once get the same documents.
 * onPaid(claims) marks them paid after the upload.
 * voucher: only attach the payment slip of an approved top-up (the claim is not
 * marked paid yet: that comes after the requester attaches the reload receipt).
 */
export function MarkPaidModal({ claims, payableOf, claimNo, nameOf, onPaid, onClose, voucher = false }) {
  const [files, setFiles] = useState([])
  const [over, setOver] = useState(false) // a file is dragged over the drop area
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef(null)
  const total = claims.reduce((s, c) => s + payableOf(c), 0)

  const add = (list) => {
    const ok = [...list].filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf')
    if (ok.length < list.length) setError('Only pictures and PDF files can be attached.')
    else setError('')
    setFiles((fs) => [...fs, ...ok].slice(0, 5))
  }

  async function save() {
    setBusy(true)
    setError('')
    try {
      for (const c of claims) for (const f of files) await addPaymentDoc(c, f)
      await onPaid(claims)
      onClose()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title={voucher ? `Payment slip: top-up claim ${claimNo(claims[0], 0)}` : claims.length === 1 ? `Mark claim ${claimNo(claims[0], 0)} paid` : `Mark ${claims.length} claims paid`}
      wide
    >
      <div className="mb-4 rounded-xl bg-slate-50 px-4 py-3 text-sm">
        {claims.length === 1 ? (
          <p>
            <b className="text-slate-800">{nameOf(claims[0].claimant_id)}</b> · <b className="tabular-nums text-slate-900">{money(total)}</b>
          </p>
        ) : (
          <p>
            {claims.length} claims · <b className="tabular-nums text-slate-900">{money(total)}</b>
          </p>
        )}
      </div>

      <p className="mb-2 text-sm font-semibold text-slate-700">{voucher ? 'Payment slip' : 'Payment documents'}</p>
      {/* a drop area (not a <button>: some browsers do not let files drop on a button) */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), input.current?.click())}
        onDragEnter={(e) => (e.preventDefault(), setOver(true))}
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setOver(true)
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          add(e.dataTransfer.files)
        }}
        className={`flex w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-6 text-sm transition ${
          over ? 'border-brand bg-brand-light text-brand' : 'border-slate-300 bg-white text-slate-500 hover:border-brand hover:text-brand'
        }`}
      >
        <IconPaperclip width={22} height={22} />
        <span className="font-semibold">{over ? 'Drop the files here' : voucher ? 'Drag & drop the payment slip here' : 'Drag & drop the bank slip / payment proof here'}</span>
        <span className="text-xs text-slate-400">or click to choose · pictures or PDF, up to 5 files</span>
      </div>
      <input ref={input} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => (add(e.target.files), (e.target.value = ''))} />

      {files.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
          {files.map((f, i) => (
            <li key={i} className="flex items-center gap-2 px-3 py-2 text-sm">
              <IconPaperclip width={14} height={14} className="shrink-0 text-slate-400" />
              <span className="min-w-0 flex-1 truncate text-slate-700">{f.name}</span>
              <button type="button" disabled={busy} onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))} className="text-slate-400 hover:text-red-600" aria-label={`Remove ${f.name}`}>
                <IconTrash width={16} height={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {claims.length > 1 && files.length > 0 && <p className="mt-2 text-xs text-slate-500">The same documents are attached to each claim.</p>}
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={busy || (voucher && files.length === 0)} onClick={save}>
          {busy ? 'Saving…' : voucher ? 'Attach payment slip' : files.length ? 'Mark paid' : 'Mark paid without document'}
        </Button>
      </div>
    </Modal>
  )
}

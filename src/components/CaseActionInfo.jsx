import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconChat, IconMail, IconPlus, IconSend, IconUser, IconWrench } from './icons.jsx'
import { Spinner } from './ui.jsx'
import { caseNo, isRequest, jobMessage } from '../lib/cases.js'
import { setSupplierContact, supplierHandles } from '../lib/cmms.js'
import { formatSender, formatShort } from '../lib/whatsapp.js'

// The "who" of a case as icons in the Action column of Work Manage:
//   person  – who requested it and when
//   spanner – the workshop: assigned to / when, sent out how / when; assign a
//             workshop (+) and send the job out by e-mail or WhatsApp
// Mouse over shows the name; a click opens a small floating card.

const GAP = 6
const EDGE = 8

// A card next to its button, drawn on top of the page (the table clips its
// content). Opens above its button and grows upwards, so it stays in place when
// its content changes; below (`side="bottom"`, or no room above). Stays inside the screen.
export function Float({ anchor, side = 'top', onClose, className = '', role, label, children }) {
  const box = useRef(null)
  const [pos, setPos] = useState(null)

  useLayoutEffect(() => {
    const place = () => {
      if (!anchor.current || !box.current) return
      const a = anchor.current.getBoundingClientRect()
      const { offsetWidth: w, offsetHeight: h } = box.current
      const left = Math.max(EDGE, Math.min(a.left + a.width / 2 - w / 2, window.innerWidth - w - EDGE))
      const below = a.bottom + GAP
      const above = a.top - GAP - h
      const fits = side === 'top' ? above >= EDGE : below + h > window.innerHeight - EDGE && above >= EDGE
      const top = fits ? above : Math.min(below, Math.max(EDGE, window.innerHeight - EDGE - h))
      setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }))
    }
    place()
    const watch = new ResizeObserver(place)
    watch.observe(box.current)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      watch.disconnect()
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [anchor, side])

  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!close.current) return
    const down = (e) => !box.current?.contains(e.target) && !anchor.current?.contains(e.target) && close.current?.()
    const key = (e) => {
      if (e.key !== 'Escape') return
      close.current?.()
      anchor.current?.focus()
    }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key)
    }
  }, [anchor])

  // Events of a portal still reach the table row: a click here must not open the case.
  return createPortal(
    <div
      ref={box}
      role={role}
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      className={`fixed z-40 max-w-[calc(100vw-16px)] ${className}`}
    >
      {children}
    </div>,
    document.body
  )
}

function InfoIcon({ tip, label, open, setOpen, tone, badge, icon, children }) {
  const anchor = useRef(null)
  const [hover, setHover] = useState(false)
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-label={tip}
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(true)}
        onPointerLeave={() => setHover(false)}
        onClick={(e) => {
          e.stopPropagation()
          setHover(false)
          setOpen(!open)
        }}
        className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${open ? 'bg-slate-100' : ''} ${tone}`}
      >
        {icon}
        {badge}
      </button>
      {hover && !open && (
        <Float anchor={anchor} role="tooltip" className="pointer-events-none rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-white shadow-lg">
          {tip}
        </Float>
      )}
      {open && (
        <Float
          anchor={anchor}
          onClose={() => setOpen(false)}
          role="dialog"
          label={label}
          className="w-80 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-800 shadow-xl"
        >
          {children}
        </Float>
      )}
    </>
  )
}

export function RequestedBy({ c }) {
  const [open, setOpen] = useState(false)
  const name = c.sender_name || formatSender(c.wa_from)
  const verb = isRequest(c) ? 'Requested by' : 'Recorded by' // work done in house was not requested
  return (
    <InfoIcon tip={`${verb} ${name}`} label={verb} open={open} setOpen={setOpen} tone="text-slate-500 hover:text-brand" icon={<IconUser width={17} height={17} />}>
      <p className="font-bold text-slate-900">{verb}</p>
      <p className="font-medium text-slate-500">{name}</p>
      <p className="text-slate-500">
        on <span className="tabular-nums">{formatShort(c.opened_at)}</span>
      </p>
    </InfoIcon>
  )
}

const VIA = { whatsapp: 'WhatsApp', email: 'Email' }
/** wa.me needs the country code: a local 012-345 6789 becomes 60123456789. */
const waNumber = (phone) => String(phone || '').replace(/\D/g, '').replace(/^0/, '60')
const dayInMalaysia = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })

/**
 * `job` = the case that carries the workshop (the request, for a request's
 * record). `onAssign(supplierId)` and `onSent(via, message)` save and reload;
 * they throw when it did not work.
 */
export function WorkshopInfo({ job, machine, supplier, suppliers, company, ownMechanic, canEdit, open, setOpen, onAssign, onSent }) {
  const [step, setStep] = useState(null) // null | 'assign' | 'send' | 'whatsapp' | 'email' (opened: was it sent?)
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (open) return
    setStep(null)
    setError('')
  }, [open])

  const editable = canEdit && job.status === 'pending' && !ownMechanic
  const sent = Boolean(job.sent_at)
  const needsApproval = job.case_type === 'service_request' && !job.approved_at
  // The time belongs to the sent date unless the date was changed by hand.
  const sentTime = sent && job.sent_out_at && dayInMalaysia(job.sent_out_at) === job.sent_at
  const handles = (s) => (job.machine_id && (s.machine_ids || []).includes(job.machine_id)) || supplierHandles(s, machine)
  const sorted = [...suppliers].sort((a, b) => Number(Boolean(handles(b))) - Number(Boolean(handles(a))) || a.name.localeCompare(b.name))

  async function run(fn) {
    setBusy(true)
    setError('')
    try {
      await fn()
      setStep(null)
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  // Fill in the workshop's missing email / phone here: saved to the supplier list.
  const [, bump] = useState(0)
  async function addContact(field, value) {
    const row = await setSupplierContact(supplier.id, { [field]: value })
    Object.assign(supplier, row) // the list the page holds: every row of this workshop sees it
    bump((n) => n + 1)
  }

  const message = jobMessage(job, machine)
  const subject = `${company ? company + ' · ' : ''}Case ${caseNo(job)}${job.machine_name ? ` · ${job.machine_name}` : ''}`
  const phone = waNumber(supplier?.phone)
  const links = {
    whatsapp: phone.length >= 8 ? `https://wa.me/${phone}?text=${encodeURIComponent(`[${subject}]\n${message}`)}` : null,
    email: supplier?.email
      ? `mailto:${encodeURIComponent(supplier.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message.replace(/\n/g, '\r\n'))}`
      : null
  }

  const tip = ownMechanic
    ? 'Done by own mechanic'
    : supplier
      ? `${supplier.name}${sent ? ' · sent out' : ' · not sent out yet'}`
      : editable
        ? 'Assign a workshop'
        : 'No workshop assigned'
  const badge =
    !supplier && editable ? (
      <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-brand text-white ring-2 ring-white">
        <IconPlus width={10} height={10} strokeWidth={3.5} />
      </span>
    ) : supplier ? (
      <span className={`absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white ${sent ? 'bg-emerald-500' : 'bg-amber-500'}`} />
    ) : null

  let body
  if (ownMechanic) {
    body = <p>Done by our own mechanic. No workshop.</p>
  } else if (step === 'assign' || (!supplier && editable)) {
    body = (
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (choice) run(() => onAssign(choice))
        }}
      >
        <Title>Assign to</Title>
        {suppliers.length === 0 ? (
          <p className="text-slate-600">No workshops yet. Add one in Supplier / Workshop Profile List first.</p>
        ) : (
          <>
            <select
              autoFocus
              aria-label="Workshop"
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
              className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30"
            >
              <option value="">Choose a workshop…</option>
              {sorted.map((s) => (
                <option key={s.id} value={s.id}>
                  {handles(s) ? '★ ' : ''}
                  {s.name}
                </option>
              ))}
            </select>
            {sorted.some(handles) && <p className="mt-1 text-xs text-slate-500">★ = handles this machine</p>}
            {sent && supplier && <p className="mt-1 text-xs text-amber-700">Another workshop makes this case “not sent out” again.</p>}
          </>
        )}
        <div className="mt-3 flex justify-end gap-2">
          <Small onClick={() => (supplier ? setStep(null) : setOpen(false))}>Cancel</Small>
          <Small type="submit" primary disabled={busy || !choice || choice === supplier?.id}>
            {busy ? 'Saving…' : 'Assign'}
          </Small>
        </div>
      </form>
    )
  } else if (!supplier) {
    body = <p>No workshop assigned.</p>
  } else if (step === 'send') {
    body = (
      <>
        <Title>Send to {supplier.name} by</Title>
        <div className="space-y-2">
          <Way href={links.email} icon={<IconMail width={18} height={18} />} name="Email" to={supplier.email} missing="No email" field="email" onAdd={addContact} onOpen={() => setStep('email')} />
          <Way href={links.whatsapp} icon={<IconChat width={18} height={18} />} name="WhatsApp" to={supplier.phone} missing="No phone number" field="phone" onAdd={addContact} onOpen={() => setStep('whatsapp')} />
        </div>
        <div className="mt-3 flex justify-end">
          <Small onClick={() => setStep(null)}>Back</Small>
        </div>
      </>
    )
  } else if (step === 'whatsapp' || step === 'email') {
    body = (
      <>
        <Title>Did you send it?</Title>
        <p className="text-slate-600">
          The {step === 'email' ? 'email' : 'WhatsApp message'} to {supplier.name} is ready. Press Send there, then confirm here.
        </p>
        <a
          href={links[step]}
          target={step === 'whatsapp' ? '_blank' : undefined}
          rel="noopener noreferrer"
          className="mt-1 inline-block text-xs font-medium text-brand hover:underline"
        >
          Open {VIA[step]} again
        </a>
        <div className="mt-3 flex justify-end gap-2">
          <Small onClick={() => setStep('send')}>Not sent</Small>
          <Small primary disabled={busy} onClick={() => run(() => onSent(step, message))}>
            {busy ? 'Saving…' : 'Yes, sent'}
          </Small>
        </div>
      </>
    )
  } else {
    body = (
      <>
        <div className="flex items-start justify-between">
          <Title>Assigned to</Title>
          {editable && (
            <button
              type="button"
              onClick={() => {
                setChoice(supplier.id)
                setStep('assign')
              }}
              className="text-xs font-medium text-brand hover:underline"
            >
              Change
            </button>
          )}
        </div>
        <dl className="grid grid-cols-[112px_1fr] items-center gap-x-2 gap-y-2">
          <dt className="text-slate-500">Workshop Name</dt>
          <dd className="font-semibold">
            {supplier.name}
          </dd>
          <dt className="text-slate-500">Assigned date</dt>
          <dd className="tabular-nums">{job.assigned_at ? formatShort(job.assigned_at) : <span className="text-slate-500">Not recorded</span>}</dd>
          <dt className="text-slate-500">Sent by</dt>
          <dd>
            {sent ? (
              VIA[sentTime ? job.sent_via : ''] || <span className="text-slate-500">Not recorded</span>
            ) : editable && !needsApproval ? (
              <button
                type="button"
                title="Send out"
                aria-label="Send out"
                onClick={() => setStep('send')}
                className="btn-3d inline-flex h-10 w-11 items-center justify-center rounded-lg bg-brand text-white hover:bg-brand-dark [&>svg]:-translate-x-px [&>svg]:translate-y-px"
              >
                <IconSend width={18} height={18} />
              </button>
            ) : (
              <span className="text-slate-500">Not sent yet</span>
            )}
          </dd>
          {sent && (
            <>
              <dt className="text-slate-500">Sent out</dt>
              <dd className="tabular-nums">{sentTime ? formatShort(job.sent_out_at) : formatShort(job.sent_at + 'T00:00:00', false)}</dd>
            </>
          )}
        </dl>
        {!sent && editable && needsApproval && <p className="mt-3 text-xs text-amber-700">Approve this service request first (Approve & send).</p>}
      </>
    )
  }

  return (
    <InfoIcon
      tip={tip}
      label="Workshop"
      open={open}
      setOpen={setOpen}
      tone={supplier ? 'text-brand' : 'text-slate-500 hover:text-brand'}
      icon={busy ? <Spinner className="h-4 w-4" /> : <IconWrench width={17} height={17} />}
      badge={badge}
    >
      {body}
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-100 p-2 text-xs text-red-700">
          {error}
        </p>
      )}
    </InfoIcon>
  )
}

const Title = ({ children }) => <p className="mb-2 font-bold text-slate-900">{children}</p>

function Small({ primary, type = 'button', ...props }) {
  return (
    <button
      type={type}
      className={`h-9 rounded-lg px-3 text-[13px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
        primary ? 'bg-brand text-white hover:bg-brand-dark' : 'border border-slate-300 bg-white text-slate-800 hover:border-brand hover:text-brand'
      }`}
      {...props}
    />
  )
}

// One way to send. Nothing to send to yet: a + on the right opens a box to type it in;
// Save puts it in the supplier list (onAdd(field, value)).
function Way({ href, icon, name, to, missing, field, onAdd, onOpen }) {
  const [adding, setAdding] = useState(false)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const look = 'flex w-full items-center gap-3 rounded-lg border px-3 py-2'
  const text = (
    <span className="min-w-0 flex-1">
      <span className="block font-semibold">{name}</span>
      <span className="block truncate text-xs text-slate-500">{href ? to : missing}</span>
    </span>
  )
  async function save(e) {
    e.preventDefault()
    const v = value.trim()
    if (!v) return
    setBusy(true)
    setError('')
    try {
      await onAdd(field, v)
      setAdding(false)
    } catch (err) {
      setError(err.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }
  if (!href)
    return (
      <div className={`rounded-lg border border-slate-200 bg-slate-50 text-slate-500`}>
        <div className="flex w-full items-center gap-3 px-3 py-2">
          {icon}
          {text}
          {onAdd && !adding && (
            <button
              type="button"
              title={`Add ${field === 'email' ? 'an email' : 'a phone number'}`}
              aria-label={`Add ${field === 'email' ? 'an email' : 'a phone number'}`}
              onClick={() => setAdding(true)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-brand hover:border-brand"
            >
              <IconPlus width={16} height={16} />
            </button>
          )}
        </div>
        {adding && (
          <form onSubmit={save} className="flex gap-2 border-t border-slate-200 px-3 py-2">
            <input
              autoFocus
              type={field === 'email' ? 'email' : 'tel'}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={field === 'email' ? 'name@workshop.com' : '012-345 6789'}
              aria-label={field === 'email' ? 'Email' : 'Phone number'}
              className="h-9 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 text-slate-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30"
            />
            <Small type="submit" primary disabled={busy || !value.trim()}>
              {busy ? 'Saving…' : 'Save'}
            </Small>
          </form>
        )}
        {error && <p className="px-3 pb-2 text-xs text-red-600">{error}</p>}
      </div>
    )
  return (
    <a
      href={href}
      target={name === 'WhatsApp' ? '_blank' : undefined}
      rel="noopener noreferrer"
      onClick={onOpen}
      className={`${look} border-slate-300 hover:border-brand hover:bg-brand-light/40`}
    >
      {icon}
      {text}
    </a>
  )
}

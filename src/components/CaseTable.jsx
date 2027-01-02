import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { IconChat, IconChevron, IconImage, IconPencil, IconPushpin, IconTrash, IconUndo } from './icons.jsx'
import { Badge } from './ui.jsx'
import { Float, RequestedBy, WorkshopInfo } from './CaseActionInfo.jsx'
import { openCaseFile } from './CaseFiles.jsx'
import { CASE_TYPES, caseNo, casePhotos, caseStage, caseSummary, caseType, isStopped, serviceDateText, serviceGap } from '../lib/cases.js'
import { formatSender, formatShort, formatTime } from '../lib/whatsapp.js'

import { WORK_TAGS } from '../lib/cmms.js'
const TAG_TONE = { service: 'bg-sky-100 text-sky-700', minor: 'bg-amber-100 text-amber-800', major: 'bg-red-100 text-red-700' }
export const caseLink = (id) => `/cmms/work/case/${id}`

// Laptop: one row per case in columns. Smaller screens: the same row stacks.
const COLS =
  'xl:grid xl:grid-cols-[40px_84px_88px_112px_minmax(80px,1fr)_minmax(120px,2.4fr)_124px_168px] xl:items-center'
// the Solved list: no Pin column (nothing to pin there)
const COLS_NO_PIN = 'xl:grid xl:grid-cols-[84px_88px_112px_minmax(80px,1fr)_minmax(120px,2.4fr)_140px_168px] xl:items-center'

/** "Done in 3 days": request (or record) to case solved. */
function doneIn(c, head) {
  const from = new Date(head?.opened_at || c.opened_at)
  const to = new Date(c.solved_at)
  if (!c.solved_at || isNaN(from) || isNaN(to)) return ''
  const days = Math.round((to - from) / 86400000)
  return days < 1 ? 'in under 1 day' : `in ${days} day${days === 1 ? '' : 's'}`
}

/** `types` (a Set of case types, empty = all) and `onTypes` make the Type title a filter. */
export function CaseTableHeader({ types, onTypes, noPin }) {
  return (
    <div
      className={`hidden gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500 ${noPin ? COLS_NO_PIN : COLS}`}
    >
      {!noPin && <span className="text-center">Pin</span>}
      <span>Case</span>
      <span>Date</span>
      {onTypes ? <TypeFilter types={types} onTypes={onTypes} /> : <span>Type</span>}
      <span>Machine</span>
      <span>Problem</span>
      <span>Status</span>
      <span className="text-center">Action</span>
    </div>
  )
}

// The Type title: click to tick the case types to show (none ticked = all).
export function TypeFilter({ types, onTypes, className = '' }) {
  const anchor = useRef(null)
  const [open, setOpen] = useState(false)
  const toggle = (k) => {
    const next = new Set(types)
    if (!next.delete(k)) next.add(k)
    onTypes(next)
  }
  return (
    <span className={className}>
      <button
        ref={anchor}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Filter by type"
        title="Filter by type"
        onClick={() => setOpen(!open)}
        className={`-mx-1.5 -my-1 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-semibold uppercase tracking-wide hover:bg-slate-200/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${types.size ? 'text-brand' : ''}`}
      >
        Type
        {types.size > 0 && <span className="rounded-full bg-brand px-1.5 text-[10px] leading-4 text-white">{types.size}</span>}
        <IconChevron width={12} height={12} strokeWidth={2.5} className="rotate-90" />
      </button>
      {open && (
        <Float anchor={anchor} side="bottom" onClose={() => setOpen(false)} role="dialog" label="Filter by type" className="w-56 rounded-xl border border-slate-200 bg-white p-2 text-sm font-normal normal-case tracking-normal text-slate-800 shadow-xl">
          {Object.entries(CASE_TYPES).map(([k, t]) => (
            <label key={k} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2 hover:bg-slate-50">
              <input type="checkbox" className="h-4 w-4 accent-[#2563eb]" checked={types.has(k)} onChange={() => toggle(k)} />
              <Badge color={t.color}>{t.label}</Badge>
            </label>
          ))}
          <button
            type="button"
            disabled={!types.size}
            onClick={() => onTypes(new Set())}
            className="mt-1 h-9 w-full rounded-lg text-[13px] font-semibold text-brand hover:bg-brand-light/50 disabled:text-slate-500 disabled:hover:bg-transparent"
          >
            Show all types
          </button>
        </Float>
      )}
    </span>
  )
}

// "Send out" has no button of its own: it is in the workshop (spanner) card.
const NEXT = {
  approve: { label: 'Approve & send', primary: true, need: 'can_send' },
  solve: { label: 'Mark solved', need: 'can_solve' },
  cost: { label: 'Add cost & solve', need: 'can_solve' }
}

/**
 * One case. `access` = { can_solve, can_edit, can_send, can_delete } for this
 * company; buttons the user may not use are shown disabled. `onNext(action)`
 * runs the case's next step (approve / solve / cost). `supplier` = the case's
 * workshop, `onAssign` / `onSent` save from the workshop card.
 */
export function CaseTableRow({ c, urls, machine, supplier, suppliers = [], company, access = {}, busy, urgent, onNext, onReopen, onCost, onWork, onEdit, onDelete, onPin, noPin, onAssign, onSent, onOpen }) {
  const navigate = useNavigate()
  // Work Manage opens the case in a floating window (onOpen); elsewhere its own page
  const open = () => (onOpen ? onOpen(c.id) : navigate(caseLink(head.id)))
  const photos = casePhotos(c)
  const files = (c.attachments || []).length
  const solved = c.status === 'solved'
  const type = CASE_TYPES[caseType(c)]
  const stage = caseStage(c, machine)
  // early / late: the request's reading for a request's record, else the case's own
  const gap = serviceGap(c._request || c, machine)
  const next = NEXT[stage.action]
  // A request's record shows as the request: same case number, opens the request.
  const head = c._request || c
  // The case that carries the workshop: the request, for a request's record.
  const job = c._request && (!c.supplier_id || c.supplier_id === c._request.supplier_id) ? c._request : c
  const [workshopOpen, setWorkshopOpen] = useState(false)
  const stop = (fn) => (e) => {
    e.stopPropagation()
    fn?.()
  }
  const n = (v) => Math.abs(Number(v)).toLocaleString('en-MY', { maximumFractionDigits: 1 })
  const urgentTag = urgent && <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">Urgent</span>
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && open()}
      className={`block cursor-pointer gap-3 px-4 py-3.5 hover:bg-brand-light/40 ${noPin ? COLS_NO_PIN : COLS} ${c.pinned_at ? 'bg-amber-50/70' : ''}`}
    >
      {/* Pin: always there, at the far left; pressed = pinned to the top */}
      {!noPin && (
      <span className="float-left -ml-1 mr-1 flex justify-center xl:float-none xl:m-0">
        {!solved && onPin && (
          <IconButton
            title={!access.can_edit ? 'No edit access' : c.pinned_at ? 'Unpin' : 'Pin to the top (max 6)'}
            aria-pressed={Boolean(c.pinned_at)}
            disabled={!access.can_edit || busy}
            onClick={stop(onPin)}
            tone="amber"
            className={c.pinned_at ? 'bg-amber-100 text-amber-600' : ''}
          >
            <IconPushpin width={16} height={16} />
          </IconButton>
        )}
      </span>
      )}
      <span className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 whitespace-nowrap font-bold tabular-nums text-brand">
          {caseNo(head)}
        </span>
        <span className="contents xl:hidden">
          {urgentTag}
          <Badge color={solved ? 'slate' : type.color}>{type.label}</Badge>
        </span>
      </span>
      {/* Request date */}
      <span className="mt-1 block text-xs font-semibold tabular-nums text-slate-800 xl:mt-0">{formatShort(head.opened_at, false)}</span>
      <span className="hidden xl:block">
        {urgentTag && <span className="mb-1 block leading-none">{urgentTag}</span>}
        {/* a closed case's type is grey: red only while the request is still open */}
        <Badge color={solved ? 'slate' : type.color} className="whitespace-normal text-center leading-tight">
          {type.label}
        </Badge>
        {WORK_TAGS[c.work_tag] && <span className={`mt-1 block w-fit rounded-full px-2 py-0.5 text-[11px] font-bold ${TAG_TONE[c.work_tag]}`}>{WORK_TAGS[c.work_tag]}</span>}
      </span>
      <span className="mt-1 block min-w-0 font-semibold text-slate-800 xl:mt-0">
        <span className="line-clamp-2">{c.machine_name || <span className="font-normal text-slate-400">—</span>}</span>
      </span>
      <span className="mt-1 block min-w-0 xl:mt-0">
        <span className="line-clamp-2 text-sm text-slate-700">
          {caseSummary(c, machine) || <span className="italic text-slate-400">No description</span>}
          {/* why it is early / late: by the meter (SMU), or by the date */}
          {gap && gap.gap != null && (gap.early || (gap.late && gap.reason !== 'date')) && (
            <span className={gap.late ? 'font-semibold text-red-600' : 'font-semibold text-amber-700'}>
              {' · '}
              {n(gap.gap)} {gap.unit} {gap.early ? 'early' : 'late'} by SMU
              {c._request && ' at request'}
            </span>
          )}
          {gap?.date && <span className={gap.date.state === 'late' ? 'font-semibold text-red-600' : 'font-semibold text-amber-700'}> · {serviceDateText(gap.date)}</span>}
          {isStopped(c) && <span className="font-bold text-slate-900"> · stopped</span>}
        </span>
        {c._request && (
          <span className="mt-0.5 block text-xs text-slate-500">
            {CASE_TYPES[caseType(c._request)].label} sent {new Date(c._request.opened_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} · work recorded {new Date(c.opened_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
          </span>
        )}
        {(photos.length > 0 || files > 0) && (
          <span className="mt-1 flex items-center gap-1.5">
            {photos.slice(0, 2).map((m) => (
              <Thumb key={m.id} url={urls[m.storage_path]} size="h-7 w-7" />
            ))}
            {photos.length > 2 && <span className="text-xs font-medium text-slate-500">+{photos.length - 2}</span>}
            {files > 0 && (
              // one file: it opens; more: the case opens, with all its files
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  files === 1 ? openCaseFile(c.attachments, 0) : open()
                }}
                title={files === 1 ? 'Open the file' : 'Open the case to see its files'}
                className="inline-flex min-h-7 items-center gap-1 rounded-md px-1 text-xs text-brand hover:bg-brand-light hover:underline"
              >
                <IconImage width={13} height={13} /> {files} file{files === 1 ? '' : 's'}
              </button>
            )}
          </span>
        )}
      </span>
      <span className="mt-2 block xl:mt-0">
        {solved ? (
          <>
            <Badge color="green" className="whitespace-normal leading-tight">
              ✓ Completed
            </Badge>
            {doneIn(c, head) && <span className="mt-0.5 block text-xs text-slate-500">{doneIn(c, head)}</span>}
          </>
        ) : (
          <Badge color={stage.color} className="whitespace-normal leading-tight">
            {stage.label}
          </Badge>
        )}
        {solved && c.cost != null && <span className="mt-0.5 block text-xs text-slate-500">RM {Number(c.cost).toLocaleString('en-MY', { minimumFractionDigits: 2 })}</span>}
          {solved
            ? onCost && (
                <button
                  disabled={!(access.can_solve || access.can_edit) || busy}
                  title={access.can_solve || access.can_edit ? 'Cost of this case' : 'No access'}
                  onClick={stop(onCost)}
                  className="mt-1.5 min-h-8 w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-[13px] font-semibold leading-tight text-slate-800 transition hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {c.cost == null ? 'Add cost' : 'Edit cost'}
                </button>
              )
            : next && (
                <button
                  disabled={!access[next.need] || busy}
                  title={access[next.need] ? next.label : 'No access'}
                  onClick={stop(() => onNext?.(stage.action))}
                  className={`mt-1.5 min-h-8 w-full rounded-lg px-2 py-1 text-[13px] font-semibold leading-tight transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    next.primary ? 'bg-brand text-white hover:bg-brand-dark' : 'border border-slate-300 bg-white text-slate-800 hover:border-brand hover:text-brand'
                  }`}
                >
                  {next.label}
                </button>
              )}
      </span>
      {/* Action: who requested it, the workshop, then work / edit / delete (the next step is a button under Status) */}
      <span className="mt-2 flex items-center gap-0.5 xl:mt-0">
        <RequestedBy c={head} />
        <WorkshopInfo
          job={job}
          machine={machine}
          supplier={supplier}
          suppliers={suppliers}
          company={company}
          ownMechanic={!supplier && !c._request && ['repair_done', 'service_done'].includes(caseType(c))}
          canEdit={Boolean(access.can_edit)}
          open={workshopOpen}
          setOpen={setWorkshopOpen}
          onAssign={onAssign}
          onSent={onSent}
        />
        {solved && onReopen && (
          <IconButton title={access.can_solve ? 'Reopen case' : 'No solve access'} disabled={!access.can_solve || busy} onClick={stop(onReopen)} tone="green">
            <IconUndo width={17} height={17} />
          </IconButton>
        )}
        {onWork && !solved && (
          <IconButton title="Work on the case: supplier, notes, update to the worker" disabled={busy} onClick={stop(onWork)}>
            <IconChat width={16} height={16} />
          </IconButton>
        )}
        {/* Work Manage: the case opens in its window (update status, edit, close); no pencil here */}
        {!onOpen && (
          <IconButton title={access.can_edit ? 'Edit case' : 'No edit access'} disabled={!access.can_edit || busy} onClick={stop(onEdit)}>
            <IconPencil width={16} height={16} />
          </IconButton>
        )}
        <IconButton title={access.can_delete ? 'Delete case' : 'No delete access'} disabled={!access.can_delete || busy} onClick={stop(onDelete)} tone="red">
          <IconTrash width={16} height={16} />
        </IconButton>
      </span>
    </div>
  )
}

const TONES = {
  red: 'hover:bg-red-50 hover:text-red-600',
  green: 'hover:bg-emerald-50 hover:text-emerald-600',
  blue: 'hover:bg-slate-100 hover:text-brand',
  amber: 'hover:bg-amber-50 hover:text-amber-600'
}

function IconButton({ children, tone = 'blue', className = '', ...props }) {
  return (
    <button
      {...props}
      aria-label={props.title}
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition disabled:cursor-not-allowed disabled:opacity-30 ${TONES[tone]} ${className}`}
    >
      {children}
    </button>
  )
}

function Thumb({ url, size = 'h-11 w-11' }) {
  return (
    <span
      className={`flex ${size} shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 text-slate-400 ring-1 ring-slate-200`}
    >
      {url ? (
        <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <IconImage width={16} height={16} />
      )}
    </span>
  )
}

// Smaller row for the all-companies overview.
export function CaseCompactRow({ c, urls }) {
  const first = casePhotos(c)[0]
  return (
    <Link to={caseLink(c.id)} className="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50">
      {first ? (
        <Thumb url={urls[first.storage_path]} size="h-10 w-10" />
      ) : (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-light text-xs font-bold text-brand">
          {caseNo(c)}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-slate-800">
          {caseNo(c)}
          {c.machine_name ? ` · ${c.machine_name}` : ''}
        </span>
        <span className="block truncate text-sm text-slate-600">{c.problem || 'No description'}</span>
        <span className="block text-xs text-slate-400">
          {c.sender_name || formatSender(c.wa_from)} · {formatTime(c.opened_at)}
        </span>
      </span>
    </Link>
  )
}

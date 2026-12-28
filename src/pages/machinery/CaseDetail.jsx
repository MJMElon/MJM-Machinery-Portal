import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Button, Card, EmptyState, SectionTitle, Spinner } from '../../components/ui.jsx'
import { IconPencil, IconTrash } from '../../components/icons.jsx'
import { CASE_TYPES, appCompanyId, caseNo, caseSummary, caseType, fromApp, getCase, getDoneFor, isRequest, serviceDateText, serviceGap, setCaseSolved, smuUnit } from '../../lib/cases.js'
import { addCaseNote, deleteCase, listCaseActions, listMachines, listSuppliers, useCmmsAccess } from '../../lib/cmms.js'
import { CaseEditModal } from '../../components/CaseEditModal.jsx'
import { companyByNumber, listCompanies } from '../../lib/companies.js'
import { formatShort, formatSender, formatTime } from '../../lib/whatsapp.js'

// One maintenance case: type, machine stopped, problem, its time points
// (requested … solved), the workshop, and remarks kept with their date.
// As a page (/cmms/work/case/:id), or in a floating window over Work Manage
// (caseId given): then onClose closes it, onOpenCase shows a linked case in the
// same window and onChanged tells the list behind to load again.
export default function CaseDetail({ caseId, onClose, onOpenCase, onChanged }) {
  const params = useParams()
  const id = caseId || params.id
  const floating = Boolean(caseId)
  const navigate = useNavigate()
  const caseTo = (to) => (floating ? { to: '#', onClick: (e) => { e.preventDefault(); onOpenCase?.(to) } } : { to: `/cmms/work/case/${to}` })
  const [c, setC] = useState(null)
  const [company, setCompany] = useState(undefined) // undefined = loading, null = not linked
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [machines, setMachines] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [req, setReq] = useState(null) // the request this record was done for
  const [done, setDone] = useState(null) // the record of the work done for this request
  const [log, setLog] = useState([]) // actions of this case (and of its request / record)
  const [remark, setRemark] = useState('')
  const companyId = company?.id ?? null
  const access = useCmmsAccess(companyId)

  const load = useCallback(async () => {
    setError('')
    try {
      const row = await getCase(id)
      setC(row)
      if (row) {
        const [r, d] = await Promise.all([
          row.request_id ? getCase(row.request_id).catch(() => null) : null,
          isRequest(row) ? getDoneFor(row.id).catch(() => null) : null
        ])
        setReq(r)
        setDone(d)
        const ids = [row.id, r?.id, d?.id].filter(Boolean)
        Promise.all(ids.map((x) => listCaseActions(x).catch(() => [])))
          .then((lists) => setLog(lists.flat()))
          .catch(() => setLog([]))
        const appCo = appCompanyId(row.wa_from)
        listCompanies()
          .then((cos) => setCompany(appCo ? cos.find((x) => x.id === appCo) || null : companyByNumber(cos)(row.wa_from)))
          .catch(() => setCompany(null))
      }
    } catch (e) {
      setError(e.message || 'Could not load this case.')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    if (!companyId) return
    listMachines(companyId)
      .then(setMachines)
      .catch(() => setMachines([]))
    listSuppliers(companyId)
      .then(setSuppliers)
      .catch(() => setSuppliers([]))
  }, [companyId])

  async function run(fn) {
    setBusy(true)
    setError('')
    try {
      await fn()
      await load()
      return true
    } catch (e) {
      setError(e.message || 'Could not save.')
      return false
    } finally {
      setBusy(false)
    }
  }

  if (loading)
    return (
      <div className="flex justify-center py-12 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )
  if (!c)
    return (
      <div>
        {!floating && <PageHeader backTo="/cmms/work" backLabel="Back to Work Manage" />}
        <EmptyState title="Case not found" subtitle={error} />
      </div>
    )

  // a request's record keeps the workshop HQ chose for the request
  const supplier = suppliers.find((s) => s.id === (c.supplier_id || req?.supplier_id))
  const head = req || c // the case number the worker sees
  const solved = c.status === 'solved'
  const machine = machines.find((m) => m.id === c.machine_id)
  const unit = smuUnit(machine)
  const gap = serviceGap(c, machine)
  const num = (v) => Number(v).toLocaleString('en-MY', { maximumFractionDigits: 1 })
  const dmy = (d) => d && new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

  // The case's time points, in order: requested … solved.
  const job = req || c
  const points = [
    [isRequest(head) ? 'Requested' : 'Recorded', head.opened_at, head.sender_name || formatSender(head.wa_from)],
    ['Approved', head.approved_at],
    ['Assigned', job.supplier_id && job.assigned_at, supplier?.name],
    ['Sent out', job.sent_at && (job.sent_out_at || job.sent_at + 'T00:00:00'), job.sent_via === 'email' ? 'Email' : job.sent_via === 'whatsapp' ? 'WhatsApp' : ''],
    ['Work recorded', (req ? c : done)?.opened_at],
    ['Solved', solved && c.solved_at, c.solved_by_email]
  ].filter(([, at]) => at)
  const remarks = log.filter((a) => a.kind === 'note').sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)))
  const stopped =
    c.machine_stopped == null ? '' : c.machine_stopped ? `Yes${c.stopped_from ? `, from ${dmy(c.stopped_from)}` : ''}${c.fixed_on ? ` to ${dmy(c.fixed_on)}` : ' (not fixed yet)'}` : 'No, still working'

  return (
    <div>
      {!floating && <PageHeader backTo="/cmms/work" backLabel="Back to Work Manage" />}
      {/* Title: case number · machine, Urgent tag, and the status with its drop-down */}
      <div className={`mb-4 flex flex-wrap items-center justify-between gap-3 ${floating ? 'pr-10' : ''}`}>
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 font-display text-2xl font-bold tracking-tight text-slate-900">
            <span>
              Case {caseNo(head)}
              {req ? ' · work done' : ''}
              {c.machine_name ? ` · ${c.machine_name}` : ''}
            </span>
            {c.urgent && <span className="rounded bg-red-600 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-white">Urgent</span>}
          </h2>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium text-slate-500">
          Status
          <select
            value=""
            disabled={busy || !access.can_solve}
            title={access.can_solve ? undefined : 'No solve access'}
            onChange={(e) => e.target.value === 'toggle' && run(() => setCaseSolved(c.id, !solved)).then((ok) => ok && onChanged?.())}
            className={`h-10 rounded-lg border px-3 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-brand/30 ${
              solved ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-amber-300 bg-amber-50 text-amber-800'
            }`}
          >
            <option value="">{busy ? 'Saving…' : solved ? 'Solved' : 'Pending'}</option>
            <option value="toggle">{solved ? 'Reopen case' : 'Mark as solved'}</option>
          </select>
        </label>
      </div>

      {editing && (
        <CaseEditModal
          c={c}
          machines={machines}
          suppliers={suppliers}
          onClose={() => setEditing(false)}
          onSaved={() => {
            load()
            onChanged?.()
          }}
        />
      )}

      {error && <p className="mb-4 rounded-xl bg-red-100 p-3 text-sm text-red-700">{error}</p>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-5">
          <Card className="p-5">
            {/* Type on the left, edit / delete (icons only) on the same row */}
            <div className="mb-4 flex items-start justify-between gap-3">
              <dl className="min-w-0">
                <Info label="Type" value={`${CASE_TYPES[caseType(c)].label} · ${fromApp(c) ? 'Mobile app' : 'WhatsApp'}`} />
              </dl>
              <div className="flex shrink-0 gap-2">
              <Button size="sm" variant="secondary" className="w-11 px-0" aria-label="Edit case" disabled={!access.can_edit || busy} title={access.can_edit ? 'Edit case' : 'No edit access'} onClick={() => setEditing(true)}>
                <IconPencil width={17} height={17} />
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="w-11 px-0 text-red-600"
                aria-label="Delete case"
                disabled={!access.can_delete || busy}
                title={access.can_delete ? 'Delete case' : 'No delete access'}
                onClick={async () => {
                  if (!window.confirm(`Delete case ${caseNo(c)} and its WhatsApp messages? This cannot be undone.`)) return
                  setBusy(true)
                  try {
                    await deleteCase(c.id)
                    if (floating) {
                      onChanged?.()
                      onClose?.()
                    } else navigate('/cmms/work')
                  } catch (e) {
                    setError(e.message || 'Could not delete.')
                    setBusy(false)
                  }
                }}
              >
                <IconTrash width={17} height={17} />
              </Button>
              </div>
            </div>
            <dl className="space-y-4">
              {stopped && <Info label="Machine stopped" value={stopped} />}
              <Info label={caseType(c) === 'repair_done' ? 'Part · what was done' : caseType(c) === 'service_done' ? 'Job' : 'Problem'} value={[c.category, c.action_done, c.problem].filter(Boolean).join(' · ')} />
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Status</dt>
                <dd className="mt-1">
                  <ol className="space-y-1">
                    {points.map(([label, at, by]) => (
                      <li key={label} className="grid grid-cols-[110px_130px_1fr] gap-2 text-sm">
                        <span className="font-semibold text-slate-800">{label}</span>
                        <span className="tabular-nums text-slate-700">{formatShort(at)}</span>
                        <span className="min-w-0 break-words text-slate-500">{by || ''}</span>
                      </li>
                    ))}
                  </ol>
                </dd>
              </div>
            </dl>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2">
              {c.request_id && (
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Done for request</dt>
                  <dd className="mt-0.5 text-sm">
                    <Link {...caseTo(c.request_id)} className="font-semibold text-brand underline">
                      Open the request{req ? ` (${CASE_TYPES[caseType(req)].label.toLowerCase()} ${formatTime(req.opened_at)})` : ''}
                    </Link>
                  </dd>
                </div>
              )}
              {c.smu != null && <Info label="Meter (SMU)" value={`${num(c.smu)} ${unit}`} />}
              {c.service_due != null && (
                <Info
                  label="Service due at"
                  value={`${num(c.service_due)} ${unit}${gap && gap.gap != null ? (gap.early || (gap.late && gap.reason !== 'date') ? ` · ${num(Math.abs(gap.gap))} ${unit} ${gap.early ? 'early' : 'late'} by SMU` : gap.reason === 'date' ? ' · not yet by SMU' : ' · on time') : ''}`}
                />
              )}
              {gap?.date && <Info label="Service due by date" value={serviceDateText(gap.date).replace('due by date ', '')} />}
              {c.preferred_date && <Info label="Preferred date" value={dmy(c.preferred_date)} />}
              {(c.parts || []).some((p) => p?.name) && <Info label="Parts used" value={c.parts.filter((p) => p?.name).map((p) => `${p.name} ×${p.qty || 1}`).join(', ')} />}
              {c.cost != null && <Info label="Cost" value={`RM ${Number(c.cost).toLocaleString('en-MY', { minimumFractionDigits: 2 })}`} />}
            </dl>
          </Card>

          {done && (
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <SectionTitle>Work done</SectionTitle>
                <Link {...caseTo(done.id)} className="text-sm font-semibold text-brand underline">
                  Open the record
                </Link>
              </div>
              <dl className="grid gap-4 sm:grid-cols-2">
                <Info label="Type" value={CASE_TYPES[caseType(done)].label} />
                <Info label="Recorded" value={`${formatTime(done.opened_at)} by ${done.sender_name || formatSender(done.wa_from)}`} />
                <Info label={caseType(done) === 'repair_done' ? 'Part · what was done' : 'Job'} value={caseSummary(done, machine)} />
                {done.smu != null && <Info label="Meter (SMU)" value={`${num(done.smu)} ${unit}`} />}
                {done.cost != null && <Info label="Cost" value={`RM ${Number(done.cost).toLocaleString('en-MY', { minimumFractionDigits: 2 })}`} />}
              </dl>
            </Card>
          )}

          {/* Remarks: type, save; each is kept with its date */}
          <Card className="p-5">
            <SectionTitle>Remarks</SectionTitle>
            {remarks.length > 0 && (
              <ol className="mb-3 space-y-2">
                {remarks.map((a) => (
                  <li key={a.id} className="rounded-2xl rounded-tl-sm bg-slate-50 px-4 py-2.5 ring-1 ring-slate-100">
                    <p className="text-xs text-slate-500">
                      <span className="font-semibold tabular-nums text-slate-700">{formatShort(a.created_at)}</span>
                      {a.created_by_email ? ` · ${a.created_by_email}` : ''}
                    </p>
                    <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-slate-800">{a.body}</p>
                  </li>
                ))}
              </ol>
            )}
            <div className="flex items-end gap-2">
              <textarea
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                rows={2}
                placeholder="Type a remark…"
                aria-label="Remark"
                className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30"
              />
              <Button disabled={busy || !remark.trim()} onClick={async () => (await run(() => addCaseNote(c.id, remark.trim()))) && setRemark('')}>
                Save remark
              </Button>
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Card className="p-5">
            <SectionTitle>Workshop</SectionTitle>
            <dl className="space-y-2.5 text-sm">
              <Row label="Supplier" value={supplier?.name || '— Not assigned —'} />
              <Row label="Assigned" value={job.supplier_id && job.assigned_at ? formatShort(job.assigned_at) : '—'} />
              <Row label="Sent out" value={job.sent_at ? formatShort(job.sent_out_at || job.sent_at + 'T00:00:00', Boolean(job.sent_out_at)) : 'Not sent yet'} />
              {job.sent_at && job.sent_via && <Row label="Sent by" value={job.sent_via === 'email' ? 'Email' : 'WhatsApp'} />}
            </dl>
          </Card>
        </div>
      </div>
    </div>
  )
}

function Info({ label, value }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-wrap break-words text-slate-800">
        {value || <span className="text-slate-400">—</span>}
      </dd>
    </div>
  )
}

function Row({ label, value }) {
  return (
    <div className="grid grid-cols-[100px_1fr] gap-2">
      <dt className="text-slate-500">{label}</dt>
      <dd className="break-words text-slate-800">{value}</dd>
    </div>
  )
}

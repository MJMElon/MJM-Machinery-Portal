import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Badge, Button, Card, EmptyState, SectionTitle, Spinner } from '../../components/ui.jsx'
import { IconChat, IconExternal, IconPencil, IconTrash } from '../../components/icons.jsx'
import { CASE_TYPES, appCompanyId, caseNo, casePhotos, caseStage, caseSummary, caseType, fromApp, getCase, getDoneFor, isRequest, serviceGap, setCaseSolved, smuUnit } from '../../lib/cases.js'
import { benchmarkOf, deleteCase, hoursText, isVideo, jobHours, listBenchmarks, listCaseActions, listMachines, listSuppliers, setCaseBenchmark, signCaseFiles, useCmmsAccess } from '../../lib/cmms.js'
import { CaseEditModal } from '../../components/CaseEditModal.jsx'
import { companyByNumber, listCompanies } from '../../lib/companies.js'
import { formatSender, formatTime, signPaths } from '../../lib/whatsapp.js'

// One maintenance case: machine, problem, supplier and sent-out date (edit
// dialog), all its photos, and the WhatsApp messages in order.
export default function CaseDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [c, setC] = useState(null)
  const [urls, setUrls] = useState({})
  const [fileUrls, setFileUrls] = useState({}) // photos / videos sent from the mobile app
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
  const [bench, setBench] = useState([]) // Master setting → Benchmark
  useEffect(() => {
    listBenchmarks().then(setBench).catch(() => setBench([]))
  }, [])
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
        setUrls(await signPaths(casePhotos(row).map((m) => m.storage_path)))
        signCaseFiles((row.attachments || []).map((a) => a.path)).then(setFileUrls)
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
        <PageHeader backTo="/cmms/work" backLabel="Back to Work Manage" />
        <EmptyState title="Case not found" subtitle={error} />
      </div>
    )

  const photos = casePhotos(c)
  // a request's record keeps the workshop HQ chose for the request
  const supplier = suppliers.find((s) => s.id === (c.supplier_id || req?.supplier_id))
  const head = req || c // the case number the worker sees
  const solved = c.status === 'solved'
  const machine = machines.find((m) => m.id === c.machine_id)
  const unit = smuUnit(machine)
  const gap = serviceGap(c, machine)
  const files = c.attachments || []
  const num = (v) => Number(v).toLocaleString('en-MY', { maximumFractionDigits: 1 })
  const dmy = (d) => d && new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

  return (
    <div>
      <PageHeader
        backTo="/cmms/work"
        backLabel="Back to Work Manage"
        title={`Case ${caseNo(head)}${req ? ' · work done' : ''}${c.machine_name ? ` · ${c.machine_name}` : ''}`}
        subtitle={`Opened ${formatTime(c.opened_at)} by ${c.sender_name || formatSender(c.wa_from)}`}
      />

      {editing && (
        <CaseEditModal
          c={c}
          machines={machines}
          suppliers={suppliers}
          onClose={() => setEditing(false)}
          onSaved={load}
        />
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <SectionTitle>Case</SectionTitle>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!access.can_edit || busy}
                  title={access.can_edit ? 'Edit case' : 'No edit access'}
                  onClick={() => setEditing(true)}
                >
                  <IconPencil width={16} height={16} /> Edit
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="text-red-600"
                  disabled={!access.can_delete || busy}
                  title={access.can_delete ? 'Delete case' : 'No delete access'}
                  onClick={async () => {
                    if (!window.confirm(`Delete case ${caseNo(c)} and its WhatsApp messages? This cannot be undone.`))
                      return
                    setBusy(true)
                    try {
                      await deleteCase(c.id)
                      navigate('/cmms/work')
                    } catch (e) {
                      setError(e.message || 'Could not delete.')
                      setBusy(false)
                    }
                  }}
                >
                  <IconTrash width={16} height={16} /> Delete
                </Button>
              </div>
            </div>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Info label="Type" value={`${CASE_TYPES[caseType(c)].label} · ${fromApp(c) ? 'Mobile app' : 'WhatsApp'}`} />
              <Info label="Status" value={caseStage(c, machine).label} />
              <Info label="Machine" value={c.machine_name} />
              {isRequest(c) && bench.length > 0 && (
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Benchmark</dt>
                  <dd className="mt-0.5 text-sm">
                    <select
                      value={c.benchmark_id || ''}
                      disabled={!access.can_edit || busy}
                      onChange={async (e) => {
                        const v = e.target.value || null
                        setBusy(true)
                        try {
                          await setCaseBenchmark(c.id, v)
                          setC((x) => ({ ...x, benchmark_id: v }))
                        } catch (err) {
                          setError(err.message || 'Could not save the benchmark.')
                        } finally {
                          setBusy(false)
                        }
                      }}
                      className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm disabled:bg-slate-50"
                      title={access.can_edit ? 'The standard time this job is measured against (Master setting)' : 'No edit access'}
                    >
                      <option value="">Default{(() => { const d = benchmarkOf({ ...c, benchmark_id: null }, bench); return d ? ` (${d.name})` : '' })()}</option>
                      {bench.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} · {hoursText(Number(b.target_hours))}
                        </option>
                      ))}
                    </select>
                    {(() => {
                      const b = benchmarkOf(c, bench)
                      if (!b) return null
                      const h = jobHours(c)
                      const over = h > Number(b.target_hours)
                      return <span className={`ml-2 text-xs font-semibold ${over ? 'text-red-600' : 'text-emerald-600'}`}>{hoursText(h)} {over ? `· over by ${hoursText(h - Number(b.target_hours))}` : '· within'}</span>
                    })()}
                  </dd>
                </div>
              )}
              {c.urgent && <Info label="Urgent" value="Yes — marked urgent" />}
              {c.request_id && (
                <div>
                  <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">Done for request</dt>
                  <dd className="mt-0.5 text-sm">
                    <Link to={`/cmms/work/case/${c.request_id}`} className="font-semibold text-brand underline">
                      Open the request{req ? ` (${CASE_TYPES[caseType(req)].label.toLowerCase()} ${formatTime(req.opened_at)})` : ''}
                    </Link>
                  </dd>
                </div>
              )}
              <Info label="Supplier / workshop" value={supplier?.name} />
              <Info label={caseType(c) === 'repair_done' ? 'Part · what was done' : caseType(c) === 'service_done' ? 'Job' : 'Problem'} value={[c.category, c.action_done, c.problem].filter(Boolean).join(' · ')} />
              <Info
                label="Sent out on"
                value={
                  (c.sent_at || req?.sent_at) &&
                  new Date((c.sent_at || req?.sent_at) + 'T00:00:00').toLocaleDateString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric'
                  })
                }
              />
              {c.smu != null && <Info label="Meter (SMU)" value={`${num(c.smu)} ${unit}`} />}
              {c.service_due != null && (
                <Info
                  label="Service due at"
                  value={`${num(c.service_due)} ${unit}${gap ? (gap.early || gap.late ? ` · ${num(Math.abs(gap.gap))} ${unit} ${gap.early ? 'early' : 'late'}` : ' · on time') : ''}`}
                />
              )}
              {c.preferred_date && <Info label="Preferred date" value={dmy(c.preferred_date)} />}
              {c.machine_stopped != null && (
                <Info
                  label="Machine stopped"
                  value={c.machine_stopped ? `Yes${c.stopped_from ? `, from ${dmy(c.stopped_from)}` : ''}${c.fixed_on ? ` to ${dmy(c.fixed_on)}` : ' (not fixed yet)'}` : 'No, still working'}
                />
              )}
              {(c.parts || []).some((p) => p?.name) && <Info label="Parts used" value={c.parts.filter((p) => p?.name).map((p) => `${p.name} ×${p.qty || 1}`).join(', ')} />}
              {c.approved_at && <Info label="Approved" value={formatTime(c.approved_at)} />}
              {c.cost != null && <Info label="Cost" value={`RM ${Number(c.cost).toLocaleString('en-MY', { minimumFractionDigits: 2 })}`} />}
            </dl>
          </Card>

          {done && (
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between gap-3">
                <SectionTitle>Work done</SectionTitle>
                <Link to={`/cmms/work/case/${done.id}`} className="text-sm font-semibold text-brand underline">
                  Open the record
                </Link>
              </div>
              <dl className="grid gap-4 sm:grid-cols-2">
                <Info label="Type" value={CASE_TYPES[caseType(done)].label} />
                <Info label="Recorded" value={`${formatTime(done.opened_at)} by ${done.sender_name || formatSender(done.wa_from)}`} />
                <Info label={caseType(done) === 'repair_done' ? 'Part · what was done' : 'Job'} value={caseSummary(done, machine)} />
                {done.smu != null && <Info label="Meter (SMU)" value={`${num(done.smu)} ${unit}`} />}
                {done.cost != null && <Info label="Cost" value={`RM ${Number(done.cost).toLocaleString('en-MY', { minimumFractionDigits: 2 })}`} />}
                <Info label="Photos / files" value={String((done.attachments || []).length)} />
              </dl>
            </Card>
          )}

          {files.length > 0 && (
            <Card className="p-5">
              <SectionTitle>From the mobile app ({files.length})</SectionTitle>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {files.map((f) => (
                  <div key={f.path} className="overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200">
                    {isVideo(f.path) ? (
                      <video src={fileUrls[f.path]} controls preload="metadata" className="aspect-square w-full bg-black object-contain" />
                    ) : (
                      <a href={fileUrls[f.path]} target="_blank" rel="noopener noreferrer" className="block aspect-square">
                        {fileUrls[f.path] && <img src={fileUrls[f.path]} alt={f.kind || 'Photo'} className="h-full w-full object-cover" />}
                      </a>
                    )}
                    {f.kind && f.kind !== 'photo' && <p className="px-2 py-1 text-xs font-medium capitalize text-slate-600">{f.kind === 'meter' ? 'Meter photo' : f.kind}</p>}
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="p-5">
            <SectionTitle>Photos ({photos.length})</SectionTitle>
            {photos.length === 0 ? (
              <p className="text-sm text-slate-400">No photos yet. Staff can send photos with “#{head.case_no}”.</p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {photos.map((m) => (
                  <a
                    key={m.id}
                    href={urls[m.storage_path]}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group relative block aspect-square overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200"
                  >
                    {urls[m.storage_path] && (
                      <img
                        src={urls[m.storage_path]}
                        alt={m.caption || 'Case photo'}
                        className="h-full w-full object-cover"
                      />
                    )}
                    <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-2 pb-1.5 pt-6 text-xs text-white">
                      {formatTime(m.received_at)}
                    </span>
                    <IconExternal
                      width={16}
                      height={16}
                      className="absolute right-2 top-2 text-white opacity-0 drop-shadow group-hover:opacity-100"
                    />
                  </a>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5">
            <SectionTitle>WhatsApp messages ({c.messages.length})</SectionTitle>
            <ol className="space-y-3">
              {c.messages.map((m) => (
                <li key={m.id} className="flex gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-light text-brand">
                    <IconChat width={16} height={16} />
                  </span>
                  <div className="min-w-0 flex-1 rounded-2xl rounded-tl-sm bg-slate-50 px-4 py-2.5 ring-1 ring-slate-100">
                    <p className="text-xs text-slate-500">
                      <span className="font-semibold text-slate-700">{m.sender_name || formatSender(m.wa_from)}</span> ·{' '}
                      {formatTime(m.received_at)} · {m.message_type === 'image' ? 'Photo' : 'Text'}
                    </p>
                    {m.message_type === 'image' && urls[m.storage_path] && (
                      <img
                        src={urls[m.storage_path]}
                        alt=""
                        className="mt-2 max-h-48 rounded-lg object-cover ring-1 ring-slate-200"
                      />
                    )}
                    {m.caption && <p className="mt-1 whitespace-pre-wrap break-words text-slate-800">{m.caption}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-5">
          {error && <p className="rounded-xl bg-red-100 p-3 text-sm text-red-700">{error}</p>}

          <Card className="space-y-3 p-5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-500">Status</span>
              {solved ? <Badge color="green">Solved</Badge> : <Badge color="amber">Pending</Badge>}
            </div>
            <Button
              full
              variant={solved ? 'secondary' : 'primary'}
              disabled={busy || !access.can_solve}
              title={access.can_solve ? undefined : 'No solve access'}
              onClick={() => run(() => setCaseSolved(c.id, !solved))}
            >
              {busy ? 'Saving…' : solved ? 'Reopen case' : 'Mark Solved'}
            </Button>
            {solved && (
              <p className="text-xs text-slate-500">
                Solved {formatTime(c.solved_at)}
                {c.solved_by_email ? ` by ${c.solved_by_email}` : ''}
              </p>
            )}
          </Card>

          <CaseLog c={head} record={req ? c : done} actions={log} />

          <Card className="p-5">
            <SectionTitle>Details</SectionTitle>
            <dl className="space-y-2.5 text-sm">
              <Row label="Case No." value={caseNo(head)} />
              <Row
                label="Company"
                value={
                  company === undefined ? (
                    '…'
                  ) : company ? (
                    company.name + (company.cmms_enabled ? '' : ' (CMMS 2 off)')
                  ) : (
                    <span>
                      Not linked ·{' '}
                      <Link to="/settings" className="text-brand hover:underline">
                        add this number to a company
                      </Link>
                    </span>
                  )
                }
              />
              <Row label="Sent by" value={c.sender_name || '—'} />
              <Row label="Phone" value={formatSender(c.wa_from)} />
              <Row label="Opened" value={formatTime(c.opened_at)} />
              <Row label="Photos" value={String(photos.length)} />
              <Row label="Messages" value={String(c.messages.length)} />
            </dl>
            <p className="mt-4 rounded-xl bg-brand-light/60 p-3 text-xs leading-relaxed text-slate-600">
              To add to this case from WhatsApp, reply to the “Case #{head.case_no} created” message, or write{' '}
              <span className="font-semibold text-brand">#{head.case_no}</span> in the text or photo caption.
            </p>
          </Card>
        </div>
      </div>
    </div>
  )
}

function Info({ label, value }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">{label}</dt>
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

// Everything that happened to the case, oldest first: reported, approved, sent
// to the workshop, updates to the worker, notes, the work recorded, closed /
// reopened. For a request and its record, both cases' steps in one list.
function CaseLog({ c, record, actions }) {
  const ACT = {
    sent: (a) => ({ dot: a.delivery === 'failed' ? 'bg-red-500' : 'bg-brand', title: `${a.delivery === 'failed' ? 'Send failed' : 'Sent'} to ${a.supplier_name || 'supplier'}`, body: a.delivery === 'failed' ? a.error : a.body }),
    update: (a) => ({ dot: 'bg-amber-500', title: 'Update to worker', body: a.body }),
    note: (a) => ({ dot: 'bg-slate-400', title: 'Note', body: a.body }),
    closed: (a) => ({ dot: 'bg-emerald-500', title: 'Case closed', body: a.body }),
    reopened: (a) => ({ dot: 'bg-slate-400', title: 'Case reopened', body: a.body })
  }
  const steps = [
    { key: 'opened', at: c.opened_at, dot: 'bg-amber-500', title: 'Reported', by: c.sender_name || formatSender(c.wa_from) },
    ...(c.approved_at ? [{ key: 'approved', at: c.approved_at, dot: 'bg-emerald-500', title: 'Approved' }] : []),
    ...(record && record.id !== c.id
      ? [{ key: 'record', at: record.opened_at, dot: 'bg-emerald-600', title: `${CASE_TYPES[caseType(record)].label} recorded`, by: record.sender_name || formatSender(record.wa_from) }]
      : []),
    ...actions.filter((a) => ACT[a.kind]).map((a) => ({ key: a.id, at: a.created_at, by: a.created_by_email, ...ACT[a.kind](a) }))
  ]
  if (c.status === 'solved' && c.solved_at && !actions.some((a) => a.kind === 'closed')) steps.push({ key: 'solved', at: c.solved_at, dot: 'bg-emerald-500', title: 'Solved', by: c.solved_by_email })
  steps.sort((a, b) => String(a.at).localeCompare(String(b.at)))
  return (
    <Card className="p-5">
      <SectionTitle>Log</SectionTitle>
      <ol className="relative space-y-3 border-l-2 border-slate-200 pl-5">
        {steps.map((st) => (
          <li key={st.key} className="relative">
            <span className={`absolute -left-[27px] top-1 h-3 w-3 rounded-full ring-4 ring-white ${st.dot}`} />
            <p className="text-sm font-semibold text-slate-800">{st.title}</p>
            <p className="text-xs text-slate-500">
              {formatTime(st.at)}
              {st.by ? ` · ${st.by}` : ''}
            </p>
            {st.body && <p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 px-2.5 py-1.5 text-sm text-slate-700">{st.body}</p>}
          </li>
        ))}
      </ol>
    </Card>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Spinner } from '../../components/ui.jsx'
import { IconCheck, IconWarning, IconWrench } from '../../components/icons.jsx'
import { caseNo, caseType } from '../../lib/cases.js'
import { getMyCase, listCaseUpdates, useCmmsAccess } from '../../lib/cmms.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { useT } from '../worker/prefs.jsx'
import { myStatus } from './RepairMobile.jsx'

// One of the worker's requests (/app/request/:id): what was asked, where it
// stands, the updates from HQ (e.g. "The mechanic comes on Monday"), and —
// while it is pending — the button to record the service / repair done, which
// opens the In house form for this request and closes it.
const when = (iso) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const day = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const n = (v) => Number(v).toLocaleString('en-MY', { maximumFractionDigits: 1 })
const TONE = { amber: 'bg-amber-100 text-amber-800', green: 'bg-green-100 text-green-800', slate: 'bg-slate-200 text-slate-700' }

export default function RequestStatus() {
  const t = useT()
  const { id } = useParams()
  const navigate = useNavigate()
  const { current } = useCompany()
  const access = useCmmsAccess(current?.cmms_enabled ? current.id : null)
  const [c, setC] = useState(null)
  const [updates, setUpdates] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const [row, ups] = await Promise.all([getMyCase(id), listCaseUpdates(id).catch(() => [])])
      setC(row)
      setUpdates(ups)
      setError('')
    } catch (e) {
      setError(e.message || t('Could not load.'))
    } finally {
      setLoading(false)
    }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load()
  }, [load])

  if (loading)
    return (
      <div className="flex justify-center py-16 text-brand">
        <Spinner className="h-8 w-8" />
      </div>
    )
  if (error) return <p className="mx-auto max-w-md rounded-2xl bg-red-100 p-4 text-base font-medium text-red-800">{error}</p>
  if (!c) return <p className="mx-auto max-w-md rounded-2xl bg-amber-50 p-4 text-center text-amber-900">{t('This request was not found.')}</p>

  const service = caseType(c) === 'service_request'
  const pending = c.status === 'pending'
  const s = myStatus(c)
  // The timeline: sent, then what happened, newest last.
  const steps = [
    { key: 'opened', at: c.opened_at, title: t('Request sent'), body: null, tone: 'amber' },
    ...(c.approved_at ? [{ key: 'approved', at: c.approved_at, title: t('Approved by the office'), body: null, tone: 'green' }] : []),
    ...updates.map((a) => ({
      key: a.id,
      at: a.created_at,
      title: a.kind === 'update' ? t('Update from HQ') : a.kind === 'sent' ? t('Sent to workshop {name}', { name: a.supplier_name || '' }) : a.kind === 'closed' ? t('Done') : t('Reopened'),
      body: a.kind === 'update' || a.kind === 'closed' ? a.body : null,
      tone: a.kind === 'update' ? 'brand' : a.kind === 'closed' ? 'green' : 'slate'
    }))
  ].sort((a, b) => String(a.at).localeCompare(String(b.at)))

  return (
    <div className="mx-auto max-w-md space-y-4 pb-10">
      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-500">
              {t('Case')} {caseNo(c)} · {service ? t('Service request') : t('Repair request')}
            </p>
            <p className="mt-0.5 break-words font-display text-2xl font-extrabold tracking-tight text-slate-900">{c.machine_name || t('Machine')}</p>
          </div>
          <span className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold ${TONE[s.color] || TONE.slate}`}>{t(s.label)}</span>
        </div>
        {c.urgent && pending && (
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-2.5 py-1 text-sm font-bold text-white">
            <IconWarning width={16} height={16} /> {t('Urgent')}
          </p>
        )}
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-base">
          <dt className="text-slate-500">{t('Date')}</dt>
          <dd className="font-semibold text-slate-900">{day(c.opened_at)}</dd>
          {c.sender_name && (
            <>
              <dt className="text-slate-500">{t('Sent by')}</dt>
              <dd className="font-semibold text-slate-900">{c.sender_name}</dd>
            </>
          )}
          {!service && (c.category || c.problem) && (
            <>
              <dt className="text-slate-500">{t('Problem')}</dt>
              <dd className="font-semibold text-slate-900">{[c.category, c.problem].filter(Boolean).join(' · ')}</dd>
            </>
          )}
          {c.smu != null && (
            <>
              <dt className="text-slate-500">{t('Hour meter (SMU)')}</dt>
              <dd className="font-semibold text-slate-900">{n(c.smu)}</dd>
            </>
          )}
          {c.machine_stopped && (
            <>
              <dt className="text-slate-500">{t('Machine')}</dt>
              <dd className="font-semibold text-red-700">{t('No, stopped')}</dd>
            </>
          )}
        </dl>
      </div>

      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <p className="mb-3 text-sm font-semibold text-slate-600">{t('Status updates')}</p>
        <ol className="relative space-y-4 border-l-2 border-slate-200 pl-5">
          {steps.map((st) => (
            <li key={st.key} className="relative">
              <span
                className={`absolute -left-[27px] top-1 h-3 w-3 rounded-full ring-4 ring-white ${
                  st.tone === 'green' ? 'bg-green-600' : st.tone === 'brand' ? 'bg-brand' : st.tone === 'amber' ? 'bg-amber-500' : 'bg-slate-400'
                }`}
              />
              <p className="text-base font-bold text-slate-900">{st.title}</p>
              <p className="text-xs text-slate-500">{when(st.at)}</p>
              {st.body && <p className={`mt-1 whitespace-pre-wrap rounded-xl px-3 py-2 text-base ${st.tone === 'brand' ? 'bg-brand-light text-slate-900' : 'bg-slate-50 text-slate-700'}`}>{st.body}</p>}
            </li>
          ))}
        </ol>
        {pending && updates.every((a) => a.kind !== 'update') && <p className="mt-3 text-sm text-slate-500">{t('No update from HQ yet.')}</p>}
      </div>

      {pending &&
        (access.can_add ? (
          <button
            onClick={() => navigate(`/app/repair/inhouse?request=${c.id}`)}
            className="flex min-h-16 w-full items-center justify-center gap-2 rounded-2xl bg-brand px-4 py-3 text-lg font-bold leading-tight text-white active:bg-brand-dark"
          >
            {service ? <IconCheck width={24} height={24} /> : <IconWrench width={24} height={24} />}
            {service ? t('Record service done') : t('Record repair done')}
          </button>
        ) : null)}
      {pending && <p className="text-center text-sm text-slate-500">{t('When the work is finished, record it here. The request then closes.')}</p>}
    </div>
  )
}

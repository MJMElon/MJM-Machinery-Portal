import { useEffect, useState } from 'react'
import { Button, Modal } from '../ui.jsx'
import { adminLineCandidates, adminMatchLine, adminMatchLines, adminUnmatchLine, adminUnmatchedSuggestions, adminUpdateClaimLine } from '../../lib/diesel.js'
import { day, money, num } from '../../lib/format.js'

// Admin tools (Fuel Manage admin of the company, or super admin) for fleet card fill-up rows on anyone's
// claim (migrations 20270215130000, 20270216120000):
// correct the row (any status, with a reason), match it with a Fuel Records fill-up by hand,
// unmatch it, and in Fuel Records fix a card's unmatched rows of the month in one go.
// Every change is kept in machinery_claim_line_audit (shown under the claim: ClaimLineAudit).

const box = 'h-10 w-full rounded-xl border border-slate-300 px-3 text-sm tabular-nums outline-none focus:border-brand focus:ring-2 focus:ring-brand/20'
const label = 'mb-1 block text-xs font-semibold text-slate-600'
const linkBtn = 'rounded px-1.5 py-0.5 text-[11px] font-semibold text-brand-dark ring-1 ring-brand/30 hover:bg-brand/10 disabled:opacity-40'
const r2 = (v) => Math.round(Number(v) * 100) / 100

function Reason({ value, onChange, required = true, hint }) {
  return (
    <label className="block">
      <span className={label}>
        Reason {required ? <span className="text-red-600">(required)</span> : <span className="font-normal text-slate-400">(optional)</span>}
      </span>
      <textarea rows={2} maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} placeholder={hint} className={`${box} h-auto py-2`} />
    </label>
  )
}

function Err({ children }) {
  return children ? <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{children}</p> : null
}

// The buttons under a fleet card row's Fuel Records check (ClaimView, Fuel Manage admin / super admin).
export function AdminLineActions({ claim, line, check, onEdit, onMatch, onUnmatch, onUseRecordRm }) {
  const active = !['draft', 'rejected'].includes(claim.status) && !claim.cancelled_at
  const paired = !!check?.usage_id
  const diff = paired && Math.abs(Number(check.usage_amount) - Number(line.amount)) >= 0.01
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      <button type="button" className={linkBtn} onClick={onEdit} title="Admin: correct this row (reason required)">
        Edit
      </button>
      {active && !paired && (
        <button type="button" className={linkBtn} onClick={onMatch} title="Admin: pick the Fuel Records fill-up of this receipt">
          Match manually
        </button>
      )}
      {active && diff && (
        <button type="button" className={linkBtn} onClick={onUseRecordRm} title="Admin: change the claim RM to the Fuel Records RM">
          Use Fuel Records RM
        </button>
      )}
      {active && paired && (
        <button type="button" className={`${linkBtn} !text-red-600 !ring-red-200 hover:!bg-red-50`} onClick={onUnmatch} title="Admin: let this row go of its Fuel Records fill-up">
          Unmatch
        </button>
      )}
    </span>
  )
}

const FIELDS = [
  ['fill_date', 'Date', (v) => day(v)],
  ['litres', 'Litres', (v) => `${num(v, 2)} L`],
  ['amount', 'RM', (v) => money(v)],
  ['receipt_no', 'Receipt no.', (v) => v || '—'],
  ['remark', 'Remark', (v) => v || '—']
]
const same = (k, a, b) => (k === 'litres' || k === 'amount' ? r2(a) === r2(b) : (a || '') === (b || ''))

// Correct a row: date, litres, RM, receipt no., remark + reason; a second step confirms the changes.
export function EditLineModal({ claim, line, initial, onClose, onDone }) {
  const [f, setF] = useState(() => ({
    fill_date: line.fill_date || '',
    litres: line.litres ?? '',
    amount: line.amount ?? '',
    receipt_no: line.receipt_no || '',
    remark: line.remark || '',
    ...initial
  }))
  const [reason, setReason] = useState(initial?.reason || '')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const changes = FIELDS.filter(([k]) => !same(k, line[k], f[k]))
  const ready = f.fill_date && Number(f.litres) > 0 && Number(f.amount) >= 0 && f.amount !== '' && reason.trim() && changes.length > 0
  const locked = ['approved', 'paid', 'recorded'].includes(claim.status)

  async function save() {
    setBusy(true)
    setError('')
    try {
      await adminUpdateClaimLine(line.id, { ...f, litres: r2(f.litres), amount: r2(f.amount) }, reason.trim())
      onDone()
    } catch (e) {
      setError(e.message)
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="Edit claim row (Admin)">
      <Err>{error}</Err>
      {!confirming ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) setConfirming(true)
          }}
        >
          {locked && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              This claim is <b>{claim.status}</b>. The change goes in anyway and is kept in the claim's change history.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className={label}>Date</span>
              <input type="date" required value={f.fill_date} onChange={set('fill_date')} className={box} />
            </label>
            <label className="block">
              <span className={label}>Receipt no.</span>
              <input maxLength={60} value={f.receipt_no} onChange={set('receipt_no')} className={box} />
            </label>
            <label className="block">
              <span className={label}>Litres</span>
              <input type="number" min="0.01" step="0.01" required inputMode="decimal" value={f.litres} onChange={set('litres')} className={`${box} text-right`} />
            </label>
            <label className="block">
              <span className={label}>RM</span>
              <input type="number" min="0" step="0.01" required inputMode="decimal" value={f.amount} onChange={set('amount')} className={`${box} text-right`} />
            </label>
          </div>
          <label className="block">
            <span className={label}>Remark</span>
            <input maxLength={300} value={f.remark} onChange={set('remark')} className={box} />
          </label>
          <Reason value={reason} onChange={setReason} hint="e.g. RM typed at pump price; Fuel Records shows the subsidised RM" />
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready}>
              Next
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">
            Change this row of claim <b>#{String(claim.claim_no ?? '').padStart(3, '0')}</b>?
          </p>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100">
              {changes.map(([k, name, show]) => (
                <tr key={k}>
                  <td className="py-1.5 pr-3 text-slate-500">{name}</td>
                  <td className="py-1.5 pr-2 text-slate-500 line-through">{show(line[k])}</td>
                  <td className="py-1.5 font-semibold text-slate-900">{show(f[k])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">Reason: {reason.trim()}</p>
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
              Back
            </Button>
            <Button disabled={busy} onClick={save}>
              {busy ? 'Saving…' : 'Confirm change'}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}

// Match by hand: the free Fuel Records fill-ups near the receipt; pick one, then confirm
// (optionally taking the Fuel Records RM into the claim).
export function MatchLineModal({ line, onClose, onDone }) {
  const [list, setList] = useState(undefined)
  const [pick, setPick] = useState(null)
  const [copy, setCopy] = useState(true)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    adminLineCandidates(line.id).then(setList, (e) => {
      setError(e.message)
      setList([])
    })
  }, [line.id])
  const chosen = (list || []).find((u) => u.usage_id === pick)
  const rmDiff = chosen && Math.abs(Number(chosen.amount) - Number(line.amount)) >= 0.01

  async function save() {
    setBusy(true)
    setError('')
    try {
      await adminMatchLine(line.id, pick, rmDiff && copy, reason.trim())
      onDone()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} wide title="Match with Fuel Records (Admin)">
      <Err>{error}</Err>
      <p className="mb-3 text-sm text-slate-600">
        Receipt: <b>{day(line.fill_date)}</b> · {num(line.litres, 2)} L · <b>{money(line.amount)}</b>
        {line.receipt_no ? ` · ${line.receipt_no}` : ''}. Fill-ups not matched yet, on this card or another card the claimant drives, 3 days either side:
      </p>
      {list === undefined ? (
        <p className="py-6 text-center text-sm text-slate-400">Loading…</p>
      ) : list.length === 0 ? (
        <p className="rounded-lg bg-slate-50 py-6 text-center text-sm text-slate-500">No free fill-up in Fuel Records 3 days either side.</p>
      ) : (
        <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="w-8 px-2 py-2" />
                <th className="px-2 py-2">Date</th>
                <th className="px-2 py-2">Card</th>
                <th className="px-2 py-2">Driver</th>
                <th className="px-2 py-2 text-right">Litres</th>
                <th className="px-2 py-2 text-right">RM</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((u) => (
                <tr key={u.usage_id} onClick={() => setPick(u.usage_id)} className={`cursor-pointer ${pick === u.usage_id ? 'bg-brand/10' : 'hover:bg-slate-50'}`}>
                  <td className="px-2 py-2 text-center">
                    <input type="radio" name="usage" checked={pick === u.usage_id} onChange={() => setPick(u.usage_id)} aria-label={`Fill-up ${u.fill_date}`} />
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 tabular-nums">
                    {day(u.fill_date)}
                    {u.fill_time ? <span className="text-xs text-slate-400"> {u.fill_time}</span> : null}
                    {u.day_diff !== 0 && <span className="ml-1 text-[10px] text-slate-400">({u.day_diff > 0 ? '+' : ''}{u.day_diff} d)</span>}
                  </td>
                  <td className="px-2 py-2">
                    {u.card_no}
                    {!u.same_card && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-800">other card</span>}
                  </td>
                  <td className="px-2 py-2">{u.driver || '—'}</td>
                  <td className={`px-2 py-2 text-right tabular-nums ${Math.abs(Number(u.litres) - Number(line.litres)) <= 0.05 ? 'font-semibold text-emerald-700' : ''}`}>{num(u.litres, 2)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{money(u.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {chosen && (
        <div className="mt-3 space-y-3 rounded-xl border border-slate-200 p-3">
          <p className="text-sm text-slate-700">
            Match this receipt with the fill-up of <b>{day(chosen.fill_date)}</b> ({num(chosen.litres, 2)} L, {money(chosen.amount)}){!chosen.same_card && <> — the row moves to card <b>{chosen.card_no}</b></>}?
          </p>
          {rmDiff && (
            <label className="flex items-start gap-2 text-sm text-slate-800">
              <input type="checkbox" className="mt-0.5" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
              <span>
                Also change the claim RM to the Fuel Records RM: <span className="line-through text-slate-500">{money(line.amount)}</span> → <b>{money(chosen.amount)}</b>
              </span>
            </label>
          )}
          <Reason value={reason} onChange={setReason} required={false} hint="e.g. receipt date was a day off" />
        </div>
      )}
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!chosen || busy} onClick={save}>
          {busy ? 'Matching…' : 'Confirm match'}
        </Button>
      </div>
    </Modal>
  )
}

export function UnmatchModal({ line, check, onClose, onDone }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    setBusy(true)
    setError('')
    try {
      await adminUnmatchLine(line.id, reason.trim())
      onDone()
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }
  return (
    <Modal open onClose={onClose} title="Unmatch from Fuel Records (Admin)">
      <Err>{error}</Err>
      <p className="mb-3 text-sm text-slate-700">
        Let this receipt ({day(line.fill_date)}, {money(line.amount)}) go of its Fuel Records fill-up ({num(check?.usage_litres, 2)} L, {money(check?.usage_amount)})? Both show as not matched until matched again.
      </p>
      <Reason value={reason} onChange={setReason} hint="e.g. matched with the wrong fill-up" />
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button className="!bg-red-600 hover:!bg-red-700" disabled={!reason.trim() || busy} onClick={save}>
          {busy ? 'Unmatching…' : 'Unmatch'}
        </Button>
      </div>
    </Modal>
  )
}

const FIELD_NAME = { fill_date: 'Date', litres: 'Litres', amount: 'RM', receipt_no: 'Receipt no.', remark: 'Remark', card_id: 'Fleet card', fuel_record: 'Fuel Records fill-up' }
const ACTION = { edit: 'Edited', match: 'Matched', unmatch: 'Unmatched' }

// Under the claim (Fuel Manage admin / super admin): every change made with these tools — who, when, what, why.
export function ClaimLineAudit({ rows, lineNo, nameOf, cardNo }) {
  if (!rows?.length) return null
  const show = (r, v) => (v == null || v === '' ? '—' : r.field === 'amount' ? money(v) : r.field === 'card_id' ? cardNo(v) : r.field === 'fill_date' ? day(v) : v)
  return (
    <div className="border-t border-slate-200 px-4 py-3">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Changes by admin</p>
      <ul className="space-y-1 text-xs text-slate-700">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap gap-x-2">
            <span className="tabular-nums text-slate-400">{new Date(r.changed_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}</span>
            <b>{nameOf(r.changed_by) || 'Admin'}</b>
            <span>
              {ACTION[r.action]} row {lineNo(r.line_id)} · {FIELD_NAME[r.field] || r.field}: {r.old_value != null && <span className="text-slate-400 line-through">{show(r, r.old_value)}</span>}
              {r.old_value != null && r.new_value != null && ' → '}
              {r.new_value != null && <b>{show(r, r.new_value)}</b>}
            </span>
            <span className="text-slate-500">— {r.reason}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// Fuel Records (Fleet Card Manage) → Fix unmatched claims: the card's rows of the month with no
// fill-up, each with the likely one (same driver, date ±1, litres within 0.05); tick and confirm once:
// the claim RM becomes the Fuel Records RM and the two are matched.
export function FixUnmatchedModal({ card, title, month, onClose, onDone }) {
  const [list, setList] = useState(undefined)
  const [ticked, setTicked] = useState(new Set())
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    adminUnmatchedSuggestions(card.id, month).then(
      (d) => {
        setList(d)
        setTicked(new Set(d.filter((r) => r.usage).map((r) => r.line_id)))
      },
      (e) => {
        setError(e.message)
        setList([])
      }
    )
  }, [card.id, month])
  const pairs = (list || []).filter((r) => r.usage && ticked.has(r.line_id))
  const toggle = (id) =>
    setTicked((s) => {
      const n = new Set(s)
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
  const before = pairs.reduce((s, r) => s + Number(r.amount), 0)
  const after = pairs.reduce((s, r) => s + Number(r.usage.amount), 0)

  async function save() {
    setBusy(true)
    setError('')
    try {
      await adminMatchLines(pairs.map((r) => ({ line_id: r.line_id, usage_id: r.usage.usage_id })))
      onDone()
    } catch (e) {
      setError(e.message)
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <Modal open onClose={onClose} wide="xl" title={`Fix unmatched claims · ${title} · ${month}`}>
      <Err>{error}</Err>
      <p className="mb-3 text-sm text-slate-600">
        Fleet card rows on submitted claims this month that have no Fuel Records fill-up yet. Suggested fill-up: same driver, date a day either side, litres within 0.05.
      </p>
      {list === undefined ? (
        <p className="py-8 text-center text-sm text-slate-400">Loading…</p>
      ) : list.length === 0 ? (
        <p className="rounded-lg bg-emerald-50 py-8 text-center text-sm font-medium text-emerald-800">Every claim row of this card this month is matched.</p>
      ) : (
        <div className="max-h-[55vh] overflow-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="sticky top-0 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="w-8 px-2 py-2" />
                <th className="px-2 py-2">Claim</th>
                <th className="px-2 py-2">Claimant</th>
                <th className="px-2 py-2">Receipt date</th>
                <th className="px-2 py-2 text-right">Litres</th>
                <th className="px-2 py-2 text-right">Claim RM</th>
                <th className="px-2 py-2">Fuel Records</th>
                <th className="px-2 py-2 text-right">Litres</th>
                <th className="px-2 py-2 text-right">Fuel Records RM</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((r) => (
                <tr key={r.line_id} className={r.usage ? '' : 'text-slate-400'}>
                  <td className="px-2 py-2 text-center">
                    <input type="checkbox" disabled={!r.usage} checked={ticked.has(r.line_id) && !!r.usage} onChange={() => toggle(r.line_id)} aria-label={`Match claim ${r.claim_no} ${r.fill_date}`} />
                  </td>
                  <td className="px-2 py-2 tabular-nums">#{String(r.claim_no).padStart(3, '0')}</td>
                  <td className="px-2 py-2">{r.claimant || '—'}</td>
                  <td className="whitespace-nowrap px-2 py-2 tabular-nums">{day(r.fill_date)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{num(r.litres, 2)}</td>
                  <td className={`px-2 py-2 text-right tabular-nums ${r.usage && Math.abs(r.usage.amount - r.amount) >= 0.01 ? 'text-red-600 line-through' : ''}`}>{money(r.amount)}</td>
                  {r.usage ? (
                    <>
                      <td className="whitespace-nowrap px-2 py-2 tabular-nums">
                        {day(r.usage.fill_date)}
                        {r.usage.fill_time ? <span className="text-xs text-slate-400"> {r.usage.fill_time}</span> : null}
                        <span className="block text-xs text-slate-500">{r.usage.driver || ''}</span>
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{num(r.usage.litres, 2)}</td>
                      <td className="px-2 py-2 text-right font-semibold tabular-nums text-emerald-700">{money(r.usage.amount)}</td>
                    </>
                  ) : (
                    <td colSpan={3} className="px-2 py-2 text-xs">
                      No fill-up fits (match it by hand on the claim)
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {confirming ? (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Change {pairs.length} claim row{pairs.length === 1 ? '' : 's'} to the Fuel Records RM and match them? Claim RM {money(before)} → <b>{money(after)}</b>. Each change is kept in the claim's change history.
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
              Back
            </Button>
            <Button disabled={busy} onClick={save}>
              {busy ? 'Matching…' : 'Confirm'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button disabled={!pairs.length} onClick={() => setConfirming(true)}>
            Change to Fuel Records RM and match ({pairs.length})
          </Button>
        </div>
      )}
    </Modal>
  )
}

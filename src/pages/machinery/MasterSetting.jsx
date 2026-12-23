import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { Button, Card, Modal, Spinner } from '../../components/ui.jsx'
import { IconPencil, IconTrash } from '../../components/icons.jsx'
import { CASE_STATUS_DEFAULT, MACHINE_TYPES, RENEWAL_DUE_DEFAULT, RENEWAL_KINDS, canEditBenchmarks, deleteInsurer, fillMachineCatalog, getMachineCatalog, saveMachineCatalog, getMasterSetting, listBenchmarks, listInsurers, saveBenchmarks, saveInsurer, saveMasterSetting } from '../../lib/cmms.js'

// Machinery Manage → Master Setting. A side tab on the left with its categories:
//   Repair Case Master Setting   Benchmark (the kinds of repair work and the standard time of
//                                each) and the case status presets.
//   Insurance Master Setting     the countdown days at which insurance / road tax / Puspakom
//                                move into Pending renewal, and the insurance companies
//                                (with the kinds of machine each is mainly for).
//   Benchmark  the standard time for each kind of work (Service Request, Minor repair, Major
//              repair, …): add, rename, change the hours, remove, and move up / down. "Default
//              for" makes it the benchmark of every case of that type that has none chosen
//              (the first one in the list wins). One list for all companies.
//   Insurance company  the insurance companies the machines are insured with, and who to
//              contact at each. Chosen on an insurance renewal (Machinery Renewal). One list
//              for all companies.
// Benchmark changes stay on the page until Save.
const TYPES = [
  ['', '—'],
  ['repair_request', 'Repair requests'],
  ['service_request', 'Service requests']
]
const blank = () => ({ key: Math.random().toString(36).slice(2), id: null, name: '', target: '', unit: 'h', applies_to: '' })
// shown in days when it is whole days of 24 h or more
const toRow = (b) => {
  const h = Number(b.target_hours)
  const days = h >= 24 && h % 24 === 0
  return { key: b.id, id: b.id, name: b.name, target: String(days ? h / 24 : h), unit: days ? 'd' : 'h', applies_to: b.applies_to || '' }
}

const CATEGORIES = [
  ['repair', 'Repair Case Master Setting'],
  ['insurance', 'Insurance Master Setting'],
  ['machinery', 'Machinery Type Master Setting'],
  ['piece_rate', 'Piece Rate Master Setting']
]
export default function MasterSetting() {
  const [params, setParams] = useSearchParams()
  const tab = ['insurance', 'machinery', 'piece_rate'].includes(params.get('tab')) ? params.get('tab') : 'repair'
  const [admin, setAdmin] = useState(false)
  useEffect(() => {
    canEditBenchmarks().then(setAdmin)
  }, [])
  return (
    <div className="lg:flex lg:items-start lg:gap-6">
      <nav aria-label="Master Setting categories" className="mb-5 flex gap-1.5 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm lg:sticky lg:top-[100px] lg:mb-0 lg:w-[16.5rem] lg:shrink-0 lg:flex-col lg:p-2">
        {CATEGORIES.map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-current={tab === k ? 'page' : undefined}
            onClick={() => setParams(k === 'repair' ? {} : { tab: k }, { replace: true })}
            className={`flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-xl px-3 py-1.5 text-left text-sm font-semibold leading-tight focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 lg:whitespace-normal ${
              tab === k ? 'bg-brand-light text-brand-dark' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="min-w-0 max-w-4xl flex-1 space-y-5">
        {tab === 'repair' ? (
          <>
            <Benchmarks admin={admin} />
            <CaseStatuses admin={admin} />
          </>
        ) : tab === 'machinery' ? (
          <MachineCatalog admin={admin} />
        ) : tab === 'piece_rate' ? (
          <PieceRateUnits admin={admin} />
        ) : (
          <>
            <RenewalDays admin={admin} />
          </>
        )}
      </div>
    </div>
  )
}

const INPUT = 'h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-50'
function SaveBar({ show, busy, disabled, onCancel, onSave }) {
  if (!show) return null
  return (
    <div className="flex gap-2">
      <Button variant="secondary" size="sm" onClick={onCancel} disabled={busy}>
        Cancel
      </Button>
      <Button size="sm" onClick={onSave} disabled={busy || disabled}>
        {busy ? 'Saving…' : 'Save'}
      </Button>
    </div>
  )
}

// Case status presets: the names a case can stand at. Three are worked out by CMMS 2 itself
// ("Set by"): just requested, a workshop is on it, completed. More can be added or removed.
const WHEN = [
  ['', 'Not automatic'],
  ['new', 'Just requested'],
  ['handling', 'A workshop is on it'],
  ['complete', 'Case completed']
]
function CaseStatuses({ admin }) {
  const [rows, setRows] = useState(null)
  const [saved, setSaved] = useState('[]')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = () =>
    getMasterSetting('case_statuses').then((v) => {
      const r = (Array.isArray(v) ? v : CASE_STATUS_DEFAULT).map((x) => ({ name: x.name || '', when: x.when || '' }))
      setRows(r)
      setSaved(JSON.stringify(r))
    })
  useEffect(() => {
    load()
  }, [])
  const set = (i, patch) => setRows((rs) => rs.map((r, n) => (n === i ? { ...r, ...patch } : r)))
  const changed = rows && JSON.stringify(rows) !== saved
  const bad = (rows || []).some((r) => !r.name.trim())
  const twice = WHEN.slice(1).find(([k]) => (rows || []).filter((r) => r.when === k).length > 1)
  async function save() {
    setBusy(true)
    setError('')
    try {
      await saveMasterSetting('case_statuses', rows.map((r) => ({ name: r.name.trim(), when: r.when })))
      await load()
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">Case status</h2>
        {admin && <SaveBar show={changed} busy={busy} disabled={bad || Boolean(twice)} onCancel={() => setRows(JSON.parse(saved))} onSave={save} />}
      </div>
      {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {rows == null ? (
        <div className="flex justify-center py-8 text-brand">
          <Spinner className="h-6 w-6" />
        </div>
      ) : (
        <>
          <div className="hidden grid-cols-[2rem_1fr_13rem_2.75rem] gap-2 px-1 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500 sm:grid">
            <span />
            <span>Status</span>
            <span>Set by</span>
            <span />
          </div>
          <ul className="space-y-2">
            {rows.map((r, i) => (
              <li key={i} className="grid grid-cols-[2rem_1fr] items-center gap-2 sm:grid-cols-[2rem_1fr_13rem_2.75rem]">
                <span className="text-center text-sm font-semibold tabular-nums text-slate-500">{i + 1}</span>
                <input value={r.name} disabled={!admin} onChange={(e) => set(i, { name: e.target.value })} placeholder="e.g. Waiting for parts" maxLength={40} className={INPUT} />
                <select value={r.when} disabled={!admin} onChange={(e) => set(i, { when: e.target.value })} className={`${INPUT} col-start-2 sm:col-start-auto`}>
                  {WHEN.map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
                {admin && (
                  <button type="button" onClick={() => setRows((rs) => rs.filter((_, n) => n !== i))} className="col-start-2 flex h-11 w-11 items-center justify-center justify-self-end rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600 sm:col-start-auto" aria-label={`Remove ${r.name || 'status'}`}>
                    <IconTrash width={16} height={16} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {admin && (
            <button type="button" onClick={() => setRows((rs) => [...rs, { name: '', when: '' }])} className="mt-3 text-sm font-semibold text-brand hover:underline">
              + Add status
            </button>
          )}
          {admin && changed && twice && <p className="mt-2 text-xs text-red-600">“{twice[1]}” is chosen on two statuses.</p>}
        </>
      )}
    </Card>
  )
}

// Piece rate units: the units a piece rate may be paid by (m, trip, pokok, …). Chosen on a rate
// in Machinery Piece Rate. One list for all companies.
function PieceRateUnits({ admin }) {
  const [rows, setRows] = useState(null)
  const [saved, setSaved] = useState('[]')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = () =>
    getMasterSetting('piece_rate_units').then((v) => {
      const r = (Array.isArray(v) ? v : []).map(String)
      setRows(r)
      setSaved(JSON.stringify(r))
    })
  useEffect(() => {
    load()
  }, [])
  const changed = rows && JSON.stringify(rows) !== saved
  const clean = (rows || []).map((r) => r.trim())
  const bad = clean.some((r) => !r) || new Set(clean.map((r) => r.toLowerCase())).size !== clean.length
  async function save() {
    setBusy(true)
    setError('')
    try {
      await saveMasterSetting('piece_rate_units', clean)
      await load()
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">Piece rate unit</h2>
        {admin && <SaveBar show={changed} busy={busy} disabled={bad} onCancel={() => setRows(JSON.parse(saved))} onSave={save} />}
      </div>
      {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {rows == null ? (
        <div className="flex justify-center py-8 text-brand">
          <Spinner className="h-6 w-6" />
        </div>
      ) : (
        <>
          <ul className="space-y-2">
            {rows.map((r, i) => (
              <li key={i} className="grid grid-cols-[2rem_minmax(0,16rem)_2.75rem] items-center gap-2">
                <span className="text-center text-sm font-semibold tabular-nums text-slate-500">{i + 1}</span>
                <input value={r} disabled={!admin} onChange={(e) => setRows((rs) => rs.map((x, n) => (n === i ? e.target.value : x)))} placeholder="e.g. trip" maxLength={20} aria-label={`Unit ${i + 1}`} className={INPUT} />
                {admin && (
                  <button type="button" onClick={() => setRows((rs) => rs.filter((_, n) => n !== i))} className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${r || 'unit'}`}>
                    <IconTrash width={16} height={16} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {admin && (
            <button type="button" onClick={() => setRows((rs) => [...rs, ''])} className="mt-3 text-sm font-semibold text-brand hover:underline">
              + Add unit
            </button>
          )}
          {admin && changed && bad && <p className="mt-2 text-xs text-red-600">Every unit needs a name, and no unit twice.</p>}
          <p className="mt-3 text-xs text-slate-500">Removing a unit here does not change the rates that already use it.</p>
        </>
      )}
    </Card>
  )
}

// How many days before expiry a machine moves into Pending renewal: one figure each for
// insurance, road tax and Puspakom.
// Machinery type: the types, the brands of each type and the models of each brand. A row's
// arrow leads to the next list: a type to its brands, a brand to its models. Machinery Profile
// and the supplier form choose from these lists, and the lists are linked to the machines: a
// name changed here is changed on every machine that uses it (`o` = the name as it was loaded).
function MachineCatalog({ admin }) {
  const { current } = useCompany() // each company keeps its own list
  const [rows, setRows] = useState(null)
  const [saved, setSaved] = useState('')
  const [ti, setTi] = useState(0)
  const [bi, setBi] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const load = () =>
    getMachineCatalog(current.id).then((v) => {
      const r = v.map((t) => ({ type: t.type || '', o: t.type || '', brands: (t.brands || []).map((b) => ({ name: b.name || '', o: b.name || '', models: (b.models || []).map((m) => ({ name: m, o: m })) })) }))
      setRows(r)
      setSaved(JSON.stringify(r))
    })
  useEffect(() => {
    setRows(null)
    setTi(0)
    setBi(0)
    setNote('')
    if (current) load()
  }, [current?.id])
  const changed = rows && JSON.stringify(rows) !== saved
  const type = rows?.[ti]
  const brand = type?.brands[bi]
  const edit = (fn) =>
    setRows((r) => {
      const c = JSON.parse(JSON.stringify(r))
      fn(c)
      return c
    })
  const clean = (s) => String(s || '').trim()
  // The names changed since loading, deepest first, each with the names as they were.
  const renames = () => {
    const out = { model: [], brand: [], type: [] }
    for (const t of rows || []) {
      if (t.o && clean(t.type) && clean(t.type) !== t.o) out.type.push({ level: 'type', from: t.o, to: clean(t.type) })
      for (const b of t.brands) {
        if (t.o && b.o && clean(b.name) && clean(b.name) !== b.o) out.brand.push({ level: 'brand', type: t.o, from: b.o, to: clean(b.name) })
        for (const m of b.models) if (t.o && b.o && m.o && clean(m.name) && clean(m.name) !== m.o) out.model.push({ level: 'model', type: t.o, brand: b.o, from: m.o, to: clean(m.name) })
      }
    }
    return [...out.model, ...out.brand, ...out.type]
  }
  async function save() {
    setBusy(true)
    setError('')
    setNote('')
    try {
      const out = rows
        .filter((t) => clean(t.type))
        .map((t) => ({ type: clean(t.type), brands: t.brands.filter((b) => clean(b.name)).map((b) => ({ name: clean(b.name), models: b.models.map((m) => clean(m.name)).filter(Boolean) })) }))
      const r = renames()
      await saveMachineCatalog(current.id, out, r)
      await load()
      setNote(r.length ? `Saved. ${r.length} name${r.length === 1 ? '' : 's'} changed on this company's machines that use ${r.length === 1 ? 'it' : 'them'}.` : 'Saved.')
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }
  async function fill() {
    setBusy(true)
    setError('')
    setNote('')
    try {
      await fillMachineCatalog(current.id)
      await load()
      setNote('Added what this company\'s machines in Machinery Profile carry.')
    } catch (e) {
      setError(e.message || 'Could not fill the list.')
    } finally {
      setBusy(false)
    }
  }
  // `next`: what a row's arrow leads to ('brands' | 'models'); none on the last list
  const column = (title, hint, items, picked, onPick, onName, onAdd, onDel, addLabel, next) => (
    <div className="flex min-h-[18rem] min-w-0 flex-1 flex-col rounded-xl border border-slate-200">
      <p className="border-b border-slate-200 bg-slate-100 px-3 py-2 text-xs font-bold uppercase tracking-wide text-slate-600">
        {title}
        {hint && <span className="ml-1 font-semibold normal-case tracking-normal text-slate-500">{hint}</span>}
      </p>
      <div className="flex-1 space-y-1 p-2">
        {items == null ? (
          <p className="px-1 py-2 text-sm text-slate-500">Choose one on the left first.</p>
        ) : (
          <>
            {items.map((name, i) => (
              <div key={i} className={`flex items-center gap-1 rounded-lg p-1 ${picked === i ? 'bg-brand-light' : ''}`} onClick={() => onPick?.(i)}>
                <input value={name} disabled={!admin} onChange={(e) => onName(i, e.target.value)} onFocus={() => onPick?.(i)} maxLength={60} className={`${INPUT} h-9 min-w-0 flex-1`} aria-label={title} />
                {admin && (
                  <button type="button" onClick={(e) => (e.stopPropagation(), onDel(i))} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${name || title}`}>
                    <IconTrash width={16} height={16} />
                  </button>
                )}
                {next && (
                  <button
                    type="button"
                    onClick={() => onPick(i)}
                    aria-label={`Show the ${next} of ${name || 'this one'}`}
                    title={`Show its ${next}`}
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${picked === i ? 'bg-brand text-white' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'}`}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12h14M13 6l6 6-6 6" />
                    </svg>
                  </button>
                )}
              </div>
            ))}
            {items.length === 0 && !admin && <p className="px-1 py-2 text-sm text-slate-500">None yet.</p>}
            {admin && (
              <button type="button" onClick={onAdd} className="mt-1 w-full rounded-lg border border-dashed border-slate-300 px-3 py-2 text-left text-sm font-semibold text-slate-600 hover:border-brand hover:text-brand">
                + {addLabel}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  )
  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">Machinery type, brand & model · {current?.short_name || current?.name}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {admin && !changed && rows != null && (
            <Button variant="secondary" size="sm" onClick={fill} disabled={busy} title="Add every type, brand and model the machines in Machinery Profile already carry. Nothing is removed.">
              Fill from Machinery Profile
            </Button>
          )}
          {admin && <SaveBar show={changed} busy={busy} onCancel={() => setRows(JSON.parse(saved))} onSave={save} />}
        </div>
      </div>
      {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {note && !changed && <p className="mb-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{note}</p>}
      {rows == null ? (
        <div className="flex justify-center py-8 text-brand">
          <Spinner className="h-6 w-6" />
        </div>
      ) : (
        <div className="flex flex-col gap-3 md:flex-row md:items-start">
          {column(
            'Type',
            '',
            rows.map((t) => t.type),
            ti,
            (i) => (setTi(i), setBi(0)),
            (i, v) => edit((c) => (c[i].type = v)),
            () => (edit((c) => c.push({ type: '', o: '', brands: [] })), setTi(rows.length), setBi(0)),
            (i) => (edit((c) => c.splice(i, 1)), setTi(0), setBi(0)),
            'Add type',
            'brands'
          )}
          {column(
            'Brand',
            type?.type ? `of ${type.type}` : '',
            type ? type.brands.map((b) => b.name) : null,
            bi,
            setBi,
            (i, v) => edit((c) => (c[ti].brands[i].name = v)),
            () => (edit((c) => c[ti].brands.push({ name: '', o: '', models: [] })), setBi(type.brands.length)),
            (i) => (edit((c) => c[ti].brands.splice(i, 1)), setBi(0)),
            'Add brand',
            'models'
          )}
          {column(
            'Model',
            brand?.name ? `of ${brand.name}` : '',
            brand ? brand.models.map((m) => m.name) : null,
            -1,
            null,
            (i, v) => edit((c) => (c[ti].brands[bi].models[i].name = v)),
            () => edit((c) => c[ti].brands[bi].models.push({ name: '', o: '' })),
            (i) => edit((c) => c[ti].brands[bi].models.splice(i, 1)),
            'Add model'
          )}
        </div>
      )}
    </Card>
  )
}

function RenewalDays({ admin }) {
  const [v, setV] = useState(null)
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = () =>
    getMasterSetting('renewal_due_days').then((x) => {
      const r = Object.fromEntries(RENEWAL_KINDS.map((k) => [k.key, String(x?.[k.key] ?? RENEWAL_DUE_DEFAULT[k.key])]))
      setV(r)
      setSaved(JSON.stringify(r))
    })
  useEffect(() => {
    load()
  }, [])
  const changed = v && JSON.stringify(v) !== saved
  const bad = v && RENEWAL_KINDS.some((k) => !(Number(v[k.key]) >= 1 && Number(v[k.key]) <= 365))
  async function save() {
    setBusy(true)
    setError('')
    try {
      await saveMasterSetting('renewal_due_days', Object.fromEntries(RENEWAL_KINDS.map((k) => [k.key, Math.round(Number(v[k.key]))])))
      await load()
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">Pending renewal countdown</h2>
        {admin && <SaveBar show={changed} busy={busy} disabled={bad} onCancel={() => setV(JSON.parse(saved))} onSave={save} />}
      </div>
      {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {v == null ? (
        <div className="flex justify-center py-8 text-brand">
          <Spinner className="h-6 w-6" />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {RENEWAL_KINDS.map((k) => (
            <label key={k.key} className="block">
              <span className="mb-1 block text-sm font-semibold text-slate-700">{k.label}</span>
              <span className="flex items-center gap-2">
                <input value={v[k.key]} disabled={!admin} onChange={(e) => setV((x) => ({ ...x, [k.key]: e.target.value.replace(/\D/g, '').slice(0, 3) }))} inputMode="numeric" className={`${INPUT} w-24 text-center tabular-nums`} aria-label={`${k.label}: days before expiry`} />
                <span className="text-sm text-slate-600">days before expiry</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {changed && bad && <p className="mt-2 text-xs text-red-600">Enter 1 to 365 days for each.</p>}
    </Card>
  )
}

function Benchmarks({ admin }) {
  const [rows, setRows] = useState(null)
  const [saved, setSaved] = useState('[]')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  const load = () =>
    listBenchmarks()
      .then((list) => {
        const r = list.map(toRow)
        setRows(r)
        setSaved(JSON.stringify(r))
      })
      .catch((e) => (setError(e.message), setRows([])))
  useEffect(() => {
    load()
  }, [])

  const set = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const move = (i, d) =>
    setRows((rs) => {
      const n = [...rs]
      const [x] = n.splice(i, 1)
      n.splice(i + d, 0, x)
      return n
    })
  const changed = rows && JSON.stringify(rows) !== saved
  const bad = (rows || []).find((r) => !r.name.trim() || !(Number(r.target) > 0))
  const dupe = (rows || []).find((r, i) => rows.findIndex((x) => x.name.trim().toLowerCase() === r.name.trim().toLowerCase()) !== i)

  async function save() {
    setBusy(true)
    setError('')
    setNote('')
    try {
      await saveBenchmarks(rows.map((r) => ({ id: r.id, name: r.name.trim(), target_hours: Number(r.target) * (r.unit === 'd' ? 24 : 1), applies_to: r.applies_to || null })))
      await load()
      setNote('Saved.')
    } catch (e) {
      setError(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  const input = 'h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-50'
  return (
      <Card className="p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">Type of repair work & standard time</h2>
          {admin && changed && (
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => setRows(JSON.parse(saved))} disabled={busy}>
                Cancel
              </Button>
              <Button size="sm" onClick={save} disabled={busy || Boolean(bad) || Boolean(dupe)}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          )}
        </div>
        {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {note && !changed && <p className="mb-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{note}</p>}
        {rows == null ? (
          <div className="flex justify-center py-8 text-brand">
            <Spinner className="h-6 w-6" />
          </div>
        ) : (
          <>
            <div className="hidden grid-cols-[2rem_1fr_9rem_10rem_4.5rem] gap-2 px-1 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400 sm:grid">
              <span />
              <span>Work</span>
              <span>Standard time</span>
              <span>Default for</span>
              <span />
            </div>
            <ul className="space-y-2">
              {rows.map((r, i) => (
                <li key={r.key} className="grid grid-cols-[2rem_1fr] gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-2 sm:grid-cols-[2rem_1fr_9rem_10rem_4.5rem] sm:items-center sm:border-0 sm:bg-transparent sm:p-1">
                  <span className="text-center text-sm font-semibold tabular-nums text-slate-400">{i + 1}</span>
                  <input value={r.name} disabled={!admin} onChange={(e) => set(r.key, { name: e.target.value })} placeholder="e.g. Minor repair" maxLength={60} className={input} />
                  <div className="col-start-2 flex sm:col-start-auto">
                    <input value={r.target} disabled={!admin} onChange={(e) => set(r.key, { target: e.target.value.replace(/[^\d.]/g, '') })} inputMode="decimal" placeholder="72" className={`${input} w-full min-w-0 rounded-r-none text-right tabular-nums`} />
                    <select value={r.unit} disabled={!admin} onChange={(e) => set(r.key, { unit: e.target.value })} className={`${input} -ml-px rounded-l-none px-2`}>
                      <option value="h">hours</option>
                      <option value="d">days</option>
                    </select>
                  </div>
                  <select value={r.applies_to} disabled={!admin} onChange={(e) => set(r.key, { applies_to: e.target.value })} className={`${input} col-start-2 sm:col-start-auto`} title="Cases of this type with no benchmark chosen use the first one set as their default">
                    {TYPES.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                  {admin && (
                    <div className="col-start-2 flex justify-end gap-0.5 sm:col-start-auto">
                      <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="rounded-md px-1.5 py-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30" aria-label="Move up">
                        ↑
                      </button>
                      <button type="button" disabled={i === rows.length - 1} onClick={() => move(i, 1)} className="rounded-md px-1.5 py-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30" aria-label="Move down">
                        ↓
                      </button>
                      <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${r.name || 'row'}`}>
                        <IconTrash width={15} height={15} />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {rows.length === 0 && <p className="py-4 text-center text-sm text-slate-500">No benchmark yet.</p>}
            {admin && (
              <button type="button" onClick={() => setRows((rs) => [...rs, blank()])} className="mt-3 text-sm font-semibold text-brand hover:underline">
                + Add work
              </button>
            )}
            {admin && changed && dupe && <p className="mt-2 text-xs text-red-600">“{dupe.name.trim()}” is in the list twice.</p>}
            {!admin && <p className="mt-3 text-xs text-slate-400">Only a super admin or a Machinery Manage admin can change the benchmarks.</p>}
          </>
        )}
      </Card>
  )
}

const BLANK = { name: '', contact_person: '', phone: '', email: '', address: '', notes: '', machine_types: [] }
const FIELDS = [
  ['name', 'Company name', 120],
  ['contact_person', 'Contact person / agent', 120],
  ['phone', 'Phone / WhatsApp', 60],
  ['email', 'E-mail', 160],
  ['address', 'Address', 500],
  ['notes', 'Notes', 500]
]

// Shown in Supplier List → Insurance Company (moved there from Master Setting).
export function Insurers({ admin }) {
  const [list, setList] = useState(null)
  const [edit, setEdit] = useState(null) // null | a row (BLANK = new)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')

  const load = () =>
    listInsurers()
      .then(setList)
      .catch((e) => (setError(e.message), setList([])))
  useEffect(() => {
    load()
  }, [])

  async function save(e) {
    e.preventDefault()
    if (!edit.name.trim()) return setFormError('Enter the name of the insurance company.')
    setBusy(true)
    setFormError('')
    try {
      const row = { id: edit.id }
      for (const [k] of FIELDS) row[k] = String(edit[k] || '').trim() || null
      row.machine_types = edit.machine_types || []
      await saveInsurer(row)
      await load()
      setEdit(null)
    } catch (e2) {
      setFormError(e2.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }
  async function remove(i) {
    if (!window.confirm(`Remove ${i.name}? Renewals recorded with it stay, without the company name.`)) return
    setError('')
    try {
      await deleteInsurer(i.id)
      await load()
    } catch (e) {
      setError(e.message || 'Could not remove.')
    }
  }

  const input = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20'
  return (
    <Card className="p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">Insurance company</h2>
        {admin && (
          <Button size="sm" onClick={() => (setFormError(''), setEdit({ ...BLANK }))}>
            + Add insurance company
          </Button>
        )}
      </div>
      {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {list == null ? (
        <div className="flex justify-center py-8 text-brand">
          <Spinner className="h-6 w-6" />
        </div>
      ) : list.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">No insurance company yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {list.map((i) => (
            <li key={i.id} className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-slate-900">{i.name}</p>
                <p className="text-sm text-slate-600">{[i.contact_person, i.phone, i.email].filter(Boolean).join(' · ') || 'No contact details yet'}</p>
                {(i.machine_types || []).length > 0 && (
                  <p className="mt-1 flex flex-wrap gap-1">
                    {i.machine_types.map((t) => (
                      <span key={t} className="rounded-full bg-brand-light px-2 py-0.5 text-xs font-semibold text-brand-dark">
                        {t}
                      </span>
                    ))}
                  </p>
                )}
                {i.address && <p className="whitespace-pre-line text-xs text-slate-500">{i.address}</p>}
                {i.notes && <p className="whitespace-pre-line text-xs text-slate-500">{i.notes}</p>}
              </div>
              {admin && (
                <div className="flex shrink-0 gap-1">
                  <button type="button" onClick={() => (setFormError(''), setEdit({ ...BLANK, ...i }))} className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800" aria-label={`Edit ${i.name}`}>
                    <IconPencil width={17} height={17} />
                  </button>
                  <button type="button" onClick={() => remove(i)} className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${i.name}`}>
                    <IconTrash width={17} height={17} />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!admin && <p className="mt-3 text-xs text-slate-500">Only a super admin or a Machinery Manage admin can change this list here. New companies can also be added from a renewal in Machinery Renewal.</p>}

      {edit && (
        <Modal open wide onClose={() => !busy && setEdit(null)} title={edit.id ? `Edit ${edit.name}` : 'Add insurance company'}>
          <form onSubmit={save} className="space-y-3">
            {formError && <p className="rounded-lg bg-red-100 p-2.5 text-sm text-red-700">{formError}</p>}
            {FIELDS.map(([k, label, max]) => (
              <label key={k} className="block">
                <span className="mb-1 block text-sm font-semibold text-slate-700">{label}</span>
                {k === 'address' || k === 'notes' ? (
                  <textarea rows={2} value={edit[k] || ''} maxLength={max} onChange={(e) => setEdit((x) => ({ ...x, [k]: e.target.value }))} className={input} />
                ) : (
                  <input type={k === 'email' ? 'email' : 'text'} value={edit[k] || ''} maxLength={max} onChange={(e) => setEdit((x) => ({ ...x, [k]: e.target.value }))} className={`${input} h-11`} autoFocus={k === 'name'} />
                )}
              </label>
            ))}
            <fieldset>
              <legend className="mb-1 block text-sm font-semibold text-slate-700">Mainly for (type of machine)</legend>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                {[...new Set([...MACHINE_TYPES, ...(edit.machine_types || [])])].map((t) => {
                  const on = (edit.machine_types || []).includes(t)
                  return (
                    <label key={t} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-slate-700">
                      <input type="checkbox" className="h-4 w-4" checked={on} onChange={() => setEdit((x) => ({ ...x, machine_types: on ? x.machine_types.filter((y) => y !== t) : [...(x.machine_types || []), t] }))} />
                      {t}
                    </label>
                  )
                })}
              </div>
            </fieldset>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={() => setEdit(null)} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </Card>
  )
}

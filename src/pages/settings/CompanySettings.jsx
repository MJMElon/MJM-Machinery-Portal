import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import { Badge, Button, Card, EmptyState, Field, SectionTitle, Spinner, TextArea, TextInput } from '../../components/ui.jsx'
import { IconPlus, IconRefresh, IconTrash } from '../../components/icons.jsx'
import {
  createBlock,
  createLocation,
  deleteBlock,
  deleteLocation,
  fromIntranet,
  listBlocks,
  syncPortBlocks,
  listLocations,
  parseNumbers,
  syncFromIntranet,
  updateBlock,
  updateCompany,
  updateLocation
} from '../../lib/companies.js'
import { listMachines } from '../../lib/cmms.js'
import { useAuth } from '../../auth/AuthContext.jsx'
import { useCompany } from '../../lib/CompanyContext.jsx'

const fmtHa = (n) =>
  n == null || n === '' ? '—' : `${Number(n).toLocaleString('en-MY', { maximumFractionDigits: 2 })} ha`
const toNum = (v) => (String(v).trim() === '' ? null : Number(v))

// Settings of the selected company: profile, its locations and its blocks.
export default function CompanySettings() {
  const { current, reload: reloadCompanies, loaded, businessesOf } = useCompany()
  const { isSuperAdmin } = useAuth()
  const [blocks, setBlocks] = useState([])
  const [locations, setLocations] = useState([])
  const [machines, setMachines] = useState([])
  const [syncing, setSyncing] = useState(false)
  const [syncNote, setSyncNote] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    if (!current) return
    setError('')
    try {
      // Machines only for the count per location; people without access to them see no count.
      const [b, l, m] = await Promise.all([listBlocks(current.id), listLocations(current.id), listMachines(current.id).catch(() => [])])
      setBlocks(b)
      setLocations(l)
      setMachines(m)
    } catch (e) {
      setError(e.message || 'Could not load the company settings.')
    } finally {
      setLoading(false)
    }
  }, [current])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  if (!loaded) return <Loading />
  if (!current)
    return (
      <div>
        <PageHeader backTo="/" backLabel="Back to main page" />
        <EmptyState
          title="No company yet"
          subtitle="Companies come from MJM Intranet. A super admin presses “Sync from MJM Intranet” below."
          action={isSuperAdmin && <SyncButton onDone={reloadCompanies} />}
        />
      </div>
    )

  const blockTotal = blocks.reduce((n, b) => n + (Number(b.area_ha) || 0), 0)
  // Blocks from Plantation Operation → Estate Info (read only here)
  const fromPort = blocks.some((b) => b.source === 'port')
  const hasDiv = blocks.some((b) => b.division)
  const hasPhase = blocks.some((b) => b.phase)
  const locName = new Map(locations.map((l) => [l.id, l.short_name || l.name]))
  async function syncBlocks() {
    setSyncing(true)
    setSyncNote('')
    try {
      const r = await syncPortBlocks()
      setSyncNote(`Synced: ${r.blocks} blocks of ${r.companies} compan${r.companies === 1 ? 'y' : 'ies'}${r.skipped ? ` · ${r.skipped} skipped (their company is not in CMMS 2)` : ''}.`)
      await load()
    } catch (e) {
      setSyncNote(e.message || 'Could not sync.')
    } finally {
      setSyncing(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        backTo="/"
        backLabel="Back to CMMS main page"
        title={current.name}
        subtitle={[current.code, businessesOf(current).map((b) => b.name).join(', ')].filter(Boolean).join(' · ') || 'Company profile and blocks'}
        right={isSuperAdmin && <SyncButton onDone={reloadCompanies} />}
      />

      {error && <p className="rounded-xl bg-red-100 p-3 text-sm text-red-700">{error}</p>}

      <div className="grid gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
        <div className="space-y-5">
          <ProfileCard
            key={current.id}
            company={current}
            blockTotal={blockTotal}
            blockCount={blocks.length}
            onSaved={reloadCompanies}
          />
          <UsersCard />
          <ModulesCard company={current} />
          {isSuperAdmin && <WhatsAppCard key={`wa-${current.id}`} company={current} onSaved={reloadCompanies} />}
        </div>

        <div className="space-y-5">
        {fromIntranet(current) ? (
          <IntranetLocations locations={locations} machines={machines} loading={loading} />
        ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4">
            <p className="font-semibold text-slate-800">Locations</p>
            <p className="text-sm text-slate-500">
              {locations.length} location{locations.length === 1 ? '' : 's'} · plantations, estates or sites under this company. Machines in
              Machinery Profile can be put under a location.
            </p>
          </div>
          <AddLocation companyId={current.id} onAdded={load} onError={setError} />
          {loading ? (
            <Loading />
          ) : locations.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-slate-400">No locations yet. Add the first one above.</p>
          ) : (
            <div>
              <div className={`hidden ${LOCATION_GRID} gap-3 border-y border-slate-200 bg-slate-50/80 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500 md:grid`}>
                <span>Location</span>
                <span>Notes</span>
                <span>Machines</span>
                <span />
              </div>
              <div className="divide-y divide-slate-100">
                {locations.map((l) => (
                  <LocationRow
                    key={l.id}
                    location={l}
                    machineCount={machines.filter((m) => m.location_id === l.id).length}
                    onChanged={load}
                    onError={setError}
                  />
                ))}
              </div>
            </div>
          )}
        </Card>
        )}

        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <p className="font-semibold text-slate-800">Blocks</p>
              <p className="text-sm text-slate-500">
                {blocks.length} block{blocks.length === 1 ? '' : 's'} · {fmtHa(blockTotal)}
                {fromPort && ' · from Plantation Operation (Estate Info)'}
              </p>
            </div>
            <Button variant="secondary" size="sm" disabled={syncing} onClick={syncBlocks} title="Bring the latest blocks from Plantation Operation → Estate Info">
              {syncing ? 'Syncing…' : 'Sync from Plantation Operation'}
            </Button>
          </div>
          {syncNote && <p className="border-b border-slate-200 bg-slate-50 px-5 py-2 text-sm text-slate-600">{syncNote}</p>}
          {!fromPort && <AddBlock companyId={current.id} onAdded={load} onError={setError} />}
          {loading ? (
            <Loading />
          ) : blocks.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-slate-400">No blocks yet. Blocks come from Plantation Operation → Estate Info: press Sync.</p>
          ) : fromPort ? (
            // from Plantation Operation: read only here, changed there
            <div className="max-h-[32rem] overflow-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-5 py-2.5">Location</th>
                    {hasDiv && <th className="px-3 py-2.5">Division</th>}
                    {hasPhase && <th className="px-3 py-2.5">Phase</th>}
                    <th className="px-3 py-2.5">Block</th>
                    <th className="px-3 py-2.5 text-right">Area (ha)</th>
                    <th className="px-3 py-2.5 text-right">Palms</th>
                    <th className="px-5 py-2.5 text-right">Year planted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {blocks.map((b) => (
                    <tr key={b.id}>
                      <td className="px-5 py-2 text-slate-700">{locName.get(b.location_id) || b.estate || '—'}</td>
                      {hasDiv && <td className="px-3 py-2 text-slate-700">{b.division || '—'}</td>}
                      {hasPhase && <td className="px-3 py-2 text-slate-700">{b.phase || '—'}</td>}
                      <td className="px-3 py-2 font-semibold text-slate-800">
                        {b.name}
                        {b.source !== 'port' && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500">typed here</span>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-700">{b.area_ha ?? '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-700">{b.palm_count ?? '—'}</td>
                      <td className="px-5 py-2 text-right tabular-nums text-slate-700">{b.year_planted ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div>
              <div className="hidden grid-cols-[minmax(0,1fr)_140px_minmax(0,1.4fr)_96px] gap-3 border-y border-slate-200 bg-slate-50/80 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500 md:grid">
                <span>Block</span>
                <span>Area (ha)</span>
                <span>Notes</span>
                <span />
              </div>
              <div className="divide-y divide-slate-100">
                {blocks.map((b) => (
                  <BlockRow key={b.id} block={b} onChanged={load} onError={setError} />
                ))}
              </div>
            </div>
          )}
        </Card>
        </div>
      </div>
    </div>
  )
}

function ProfileCard({ company, blockTotal, blockCount, onSaved }) {
  const [area, setArea] = useState(company.area_ha ?? '')
  const [head, setHead] = useState({ address: company.address || '', phone: company.phone || '', fax: company.fax || '', email: company.email || '' })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  // Billing details of an Intranet company are kept in the Intranet company
  // profile (Master Manage → Company → Billing details) and arrive by sync.
  const synced = fromIntranet(company)
  const dirty =
    String(area ?? '') !== String(company.area_ha ?? '') ||
    (!synced && ['address', 'phone', 'fax', 'email'].some((k) => (head[k] || '') !== (company[k] || '')))
  const setHeadField = (k) => (e) => setHead((h) => ({ ...h, [k]: e.target.value }))

  async function save() {
    setBusy(true)
    setMsg('')
    try {
      const letterhead = synced ? {} : { address: head.address.trim() || null, phone: head.phone.trim() || null, fax: head.fax.trim() || null, email: head.email.trim() || null }
      await updateCompany(company.id, { area_ha: toNum(area), ...letterhead })
      await onSaved()
      setMsg('Saved')
    } catch (e) {
      setMsg(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-4 self-start p-5">
      <SectionTitle>Company profile</SectionTitle>
      <Field label="Company name">
        <TextInput value={company.name} disabled />
      </Field>
      <Field label="Registration no.">
        <TextInput value={company.registration_no || ''} disabled />
      </Field>
      {synced && (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
          Billing address, tel, fax and email are set in MJM Intranet (Master Manage → Company → Billing details) and arrive here with the sync.
        </p>
      )}
      <Field label="Billing address (printed on claim forms)">
        <TextArea rows={2} value={synced ? company.address || '' : head.address} onChange={setHeadField('address')} disabled={synced} placeholder="2nd Floor, Lot 1180, Bangunan Bei, Jalan Krokop 2, 98000 Miri, Sarawak." />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Tel">
          <TextInput value={synced ? company.phone || '' : head.phone} onChange={setHeadField('phone')} disabled={synced} placeholder="085-419907" />
        </Field>
        <Field label="Fax">
          <TextInput value={synced ? company.fax || '' : head.fax} onChange={setHeadField('fax')} disabled={synced} placeholder="085-413264" />
        </Field>
      </div>
      <Field label="Email">
        <TextInput type="email" value={synced ? company.email || '' : head.email} onChange={setHeadField('email')} disabled={synced} placeholder="company@outlook.com" />
      </Field>
      <Field label="Total area (ha)">
        <TextInput
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          value={area}
          onChange={(e) => setArea(e.target.value)}
        />
      </Field>
      <dl className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-sm">
        <div>
          <dt className="text-slate-500">Blocks</dt>
          <dd className="font-semibold text-slate-800">{blockCount}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Sum of blocks</dt>
          <dd className="font-semibold text-slate-800">{fmtHa(blockTotal)}</dd>
        </div>
      </dl>
      <div className="flex items-center justify-end gap-3">
        {msg && <span className={`text-sm ${msg === 'Saved' ? 'text-green-700' : 'text-red-700'}`}>{msg}</span>}
        <Button size="sm" disabled={busy || !dirty} onClick={save}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </Card>
  )
}

function UsersCard() {
  return (
    <Card className="flex items-center justify-between gap-3 p-5">
      <div>
        <SectionTitle>Role setup</SectionTitle>
        <p className="text-sm text-slate-600">Who may do what in Machinery Manage and Fuel Manage for this company: pages, claim options, approvers.</p>
      </div>
      <Link
        to="/settings/users"
        className="inline-flex h-11 shrink-0 items-center rounded-xl bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-dark"
      >
        Open
      </Link>
    </Card>
  )
}

// Which modules this company has: decided in MJM Intranet by tagging the
// CMMS 2 / Fuel Manage Icons with the business or company.
function ModulesCard({ company }) {
  const rows = [
    ['Machinery Manage', company.cmms_enabled],
    ['Fuel Manage', company.diesel_enabled]
  ]
  return (
    <Card className="space-y-3 p-5">
      <SectionTitle>Modules</SectionTitle>
      <ul className="space-y-2">
        {rows.map(([label, on]) => (
          <li key={label} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm">
            <span className="font-medium text-slate-800">{label}</span>
            <Badge color={on ? 'green' : 'slate'}>{on ? 'On' : 'Off'}</Badge>
          </li>
        ))}
      </ul>
      <p className="text-xs text-slate-500">
        Set in MJM Intranet: Master Manage → Module → tag the “CMMS 2” / “Fuel Manage” icon with this company or its
        business. Refreshed on every sign-in and with “Sync from MJM Intranet”.
      </p>
    </Card>
  )
}

// Staff WhatsApp numbers: a maintenance message belongs to the company whose
// numbers include the sender (super admins only; portal setting, not Intranet).
function WhatsAppCard({ company, onSaved }) {
  const [numbers, setNumbers] = useState((company.whatsapp_numbers || []).join('\n'))
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const dirty = parseNumbers(numbers).join(',') !== (company.whatsapp_numbers || []).join(',')
  async function save() {
    setBusy(true)
    setMsg('')
    try {
      await updateCompany(company.id, { whatsapp_numbers: parseNumbers(numbers) })
      await onSaved()
      setMsg('Saved')
    } catch (e) {
      setMsg(e.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="space-y-3 p-5">
      <SectionTitle>WhatsApp numbers</SectionTitle>
      <Field hint="Staff numbers that send maintenance messages, one per line, with country code (e.g. 60123456789). Messages from these numbers become this company’s cases.">
        <TextArea rows={4} value={numbers} onChange={(e) => setNumbers(e.target.value)} placeholder="60123456789" />
      </Field>
      <div className="flex items-center justify-end gap-3">
        {msg && <span className={`text-sm ${msg === 'Saved' ? 'text-green-700' : 'text-red-700'}`}>{msg}</span>}
        <Button size="sm" disabled={busy || !dirty} onClick={save}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </Card>
  )
}

function SyncButton({ onDone }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  async function sync() {
    setBusy(true)
    setMsg('')
    try {
      const r = await syncFromIntranet()
      setMsg(`Synced: ${r.businesses} businesses, ${r.companies} companies.`)
      await onDone()
    } catch (e) {
      setMsg(e.message || 'Sync failed.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="secondary" onClick={sync} disabled={busy}>
        <IconRefresh width={18} height={18} className={busy ? 'animate-spin' : ''} /> {busy ? 'Syncing…' : 'Sync from MJM Intranet'}
      </Button>
      {msg && <span className={`text-xs ${/failed|not|error/i.test(msg) ? 'text-red-700' : 'text-green-700'}`}>{msg}</span>}
    </div>
  )
}

// Locations of a company from MJM Intranet: read-only, by business.
function IntranetLocations({ locations, machines, loading }) {
  const groups = []
  for (const l of locations) {
    const g = groups.find((x) => x.business === l.business)
    if (g) g.items.push(l)
    else groups.push({ business: l.business, items: [l] })
  }
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-slate-200 px-5 py-4">
        <p className="font-semibold text-slate-800">Locations</p>
        <p className="text-sm text-slate-500">
          From MJM Intranet → Master Manage → Company → Locations (changed there; refreshed with “Sync from MJM Intranet” and at sign-in). Machines in
          Machinery Profile can be put under a location.
        </p>
      </div>
      {loading ? (
        <Loading />
      ) : locations.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-slate-400">
          No locations yet. Add them in MJM Intranet (Master Manage → Company → Locations), then press “Sync from MJM Intranet”.
        </p>
      ) : (
        groups.map((g) => (
          <div key={g.business || 'none'}>
            <p className="border-y border-slate-200 bg-slate-50/80 px-5 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{g.business || 'No business'}</p>
            <div className="divide-y divide-slate-100">
              {g.items.map((l) => {
                const n = machines.filter((m) => m.location_id === l.id).length
                return (
                  <div key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-4 px-5 py-2.5 text-sm">
                    <span className="min-w-0">
                      <span className="font-semibold text-slate-800">{l.name}</span>
                      {l.short_name && <span className="ml-2 text-xs text-slate-500">{l.short_name}</span>}
                    </span>
                    <span className="tabular-nums text-slate-600">{l.area_ha != null ? fmtHa(l.area_ha) : ''}</span>
                    <span className="w-24 text-right tabular-nums text-slate-600">
                      {n} machine{n === 1 ? '' : 's'}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        ))
      )}
    </Card>
  )
}

const LOCATION_GRID = 'md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_96px_96px]'

function AddLocation({ companyId, onAdded, onError }) {
  const [name, setName] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)

  async function add(e) {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    onError('')
    try {
      await createLocation(companyId, { name: name.trim(), notes: notes.trim() || null })
      setName('')
      setNotes('')
      await onAdded()
    } catch (err) {
      onError(err.message || 'Could not add location.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={add} className="grid gap-3 bg-brand-light/30 px-5 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_96px] md:items-end">
      <Field label="Location name">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Estate 1" maxLength={120} />
      </Field>
      <Field label="Notes">
        <TextInput value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" maxLength={400} />
      </Field>
      <Button type="submit" disabled={busy || !name.trim()}>
        <IconPlus width={18} height={18} /> Add
      </Button>
    </form>
  )
}

function LocationRow({ location, machineCount, onChanged, onError }) {
  const [name, setName] = useState(location.name)
  const [notes, setNotes] = useState(location.notes ?? '')
  const [busy, setBusy] = useState(false)
  const dirty = name.trim() !== location.name || (notes || '') !== (location.notes || '')

  async function run(fn) {
    setBusy(true)
    onError('')
    try {
      await fn()
      await onChanged()
    } catch (e) {
      onError(e.message || 'Could not save location.')
    } finally {
      setBusy(false)
    }
  }
  const confirmDelete = () =>
    window.confirm(
      machineCount
        ? `Delete location "${location.name}"? Its ${machineCount} machine${machineCount === 1 ? '' : 's'} will have no location.`
        : `Delete location "${location.name}"?`
    )

  const cell = 'h-10 rounded-lg border-transparent bg-transparent px-2 hover:border-slate-200 focus:bg-white'
  return (
    <div className={`grid gap-2 px-5 py-2.5 ${LOCATION_GRID} md:items-center md:gap-3`}>
      <TextInput className={`${cell} font-semibold`} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Location name" />
      <TextInput className={cell} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="—" maxLength={400} aria-label="Notes" />
      <span className="px-2 text-sm tabular-nums text-slate-600">
        {machineCount}
        <span className="md:hidden"> machine{machineCount === 1 ? '' : 's'}</span>
      </span>
      <div className="flex items-center justify-end gap-1">
        {dirty && (
          <Button size="sm" disabled={busy || !name.trim()} onClick={() => run(() => updateLocation(location.id, { name: name.trim(), notes: notes.trim() || null }))}>
            Save
          </Button>
        )}
        <button
          disabled={busy}
          onClick={() => confirmDelete() && run(() => deleteLocation(location.id))}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
          aria-label={`Delete ${location.name}`}
        >
          <IconTrash width={18} height={18} />
        </button>
      </div>
    </div>
  )
}

function AddBlock({ companyId, onAdded, onError }) {
  const [name, setName] = useState('')
  const [area, setArea] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)

  async function add(e) {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    onError('')
    try {
      await createBlock(companyId, { name: name.trim(), area_ha: toNum(area), notes: notes.trim() || null })
      setName('')
      setArea('')
      setNotes('')
      await onAdded()
    } catch (err) {
      onError(err.message || 'Could not add block.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={add}
      className="grid gap-3 bg-brand-light/30 px-5 py-4 md:grid-cols-[minmax(0,1fr)_140px_minmax(0,1.4fr)_96px] md:items-end"
    >
      <Field label="Block name">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Block A1" />
      </Field>
      <Field label="Area (ha)">
        <TextInput
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          value={area}
          onChange={(e) => setArea(e.target.value)}
        />
      </Field>
      <Field label="Notes">
        <TextInput value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
      </Field>
      <Button type="submit" disabled={busy || !name.trim()}>
        <IconPlus width={18} height={18} /> Add
      </Button>
    </form>
  )
}

function BlockRow({ block, onChanged, onError }) {
  const [name, setName] = useState(block.name)
  const [area, setArea] = useState(block.area_ha ?? '')
  const [notes, setNotes] = useState(block.notes ?? '')
  const [busy, setBusy] = useState(false)
  const dirty =
    name.trim() !== block.name ||
    String(area ?? '') !== String(block.area_ha ?? '') ||
    (notes || '') !== (block.notes || '')

  async function run(fn) {
    setBusy(true)
    onError('')
    try {
      await fn()
      await onChanged()
    } catch (e) {
      onError(e.message || 'Could not save block.')
    } finally {
      setBusy(false)
    }
  }

  const cell = 'h-10 rounded-lg border-transparent bg-transparent px-2 hover:border-slate-200 focus:bg-white'
  return (
    <div className="grid gap-2 px-5 py-2.5 md:grid-cols-[minmax(0,1fr)_140px_minmax(0,1.4fr)_96px] md:items-center md:gap-3">
      <TextInput
        className={`${cell} font-semibold`}
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-label="Block name"
      />
      <TextInput
        className={cell}
        type="number"
        inputMode="decimal"
        min="0"
        step="0.01"
        value={area}
        onChange={(e) => setArea(e.target.value)}
        aria-label="Area (ha)"
      />
      <TextInput
        className={cell}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="—"
        aria-label="Notes"
      />
      <div className="flex items-center justify-end gap-1">
        {dirty && (
          <Button
            size="sm"
            disabled={busy || !name.trim()}
            onClick={() =>
              run(() => updateBlock(block.id, { name: name.trim(), area_ha: toNum(area), notes: notes.trim() || null }))
            }
          >
            Save
          </Button>
        )}
        <button
          disabled={busy}
          onClick={() => window.confirm(`Delete block "${block.name}"?`) && run(() => deleteBlock(block.id))}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
          aria-label={`Delete ${block.name}`}
        >
          <IconTrash width={18} height={18} />
        </button>
      </div>
    </div>
  )
}

function Loading() {
  return (
    <div className="flex justify-center py-12 text-brand">
      <Spinner className="h-7 w-7" />
    </div>
  )
}

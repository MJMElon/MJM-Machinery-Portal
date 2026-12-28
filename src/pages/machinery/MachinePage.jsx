import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Badge, Button, Card, Modal, Spinner } from '../../components/ui.jsx'
import { IconImage, IconPencil, IconTrash, IconUsers, IconWarning, IconX } from '../../components/icons.jsx'
import {
  MACHINE_STATUS,
  MACHINE_TYPES,
  catalogChoices,
  getMachineCatalog,
  SERVICE_UNITS,
  machineStatus,
  coverState,
  deleteMachine,
  getMachine,
  isPdf,
  listPortalPeople,
  listMantapWorkers,
  machineFileUrl,
  machineNo,
  openMachineFile,
  removeMachineFile,
  saveMachine,
  uploadMachineFile,
  useCmmsAccess,
  userLabel
} from '../../lib/cmms.js'
import { listCompanyPerms } from '../../lib/perms.js'
import { printMachineLabels } from '../../lib/machineMatch.js'
import { listLocations } from '../../lib/companies.js'
import { useCompany } from '../../lib/CompanyContext.jsx'
import { day, money, today } from '../../lib/format.js'
import { serviceDate } from '../../lib/cases.js'

// One machine / vehicle: the full particulars (same as the old CMMS "Machine
// Particular" screen) in two columns, then the fuel details and the drivers.
// /cmms/machines/new and /cmms/machines/:id/edit edit; /cmms/machines/:id views.
const EMPTY = {
  name: '',
  machine_type: '',
  brand: '',
  model: '',
  reg_no: '',
  is_active: true,
  location_id: '',
  status: 'active',
  serial_no: '',
  chassis_no: '',
  engine_no: '',
  market_value: '',
  ideal_fuel_consumption: '',
  possible_working_units: '',
  service_unit: 'Liter/Km',
  service_interval: '',
  service_months: '',
  last_service_smu: '',
  last_service_date: '',
  acc_code: '',
  year_made: '',
  purchase_date: '',
  purchase_price: '',
  notes: '',
  insurance_from: '',
  insurance_to: '',
  road_tax_from: '',
  road_tax_to: '',
  puspakom_from: '',
  puspakom_to: '',
  photos: [],
  reg_card_path: '',
  resolution_path: '',
  fuel_type: 'diesel',
  tank_capacity_l: '',
  kpdn_subsidy: false,
  general_use: false,
  general_company_ids: [],
  hq_vehicle: false,
  daily_status: false,
  driver_ids: []
}
const NUMBER_FIELDS = ['market_value', 'ideal_fuel_consumption', 'possible_working_units', 'year_made', 'purchase_price', 'tank_capacity_l', 'service_interval', 'service_months', 'last_service_smu']
// Service schedule (used by the worker app's "Request a service"); only sent once the database has these columns.
const SERVICE_FIELDS = ['service_interval', 'service_months', 'last_service_smu', 'last_service_date']
const DATE_FIELDS = ['last_service_date', 'purchase_date', 'insurance_from', 'insurance_to', 'road_tax_from', 'road_tax_to', 'puspakom_from', 'puspakom_to']
const TEXT_FIELDS = ['name', 'machine_type', 'brand', 'model', 'reg_no', 'serial_no', 'chassis_no', 'engine_no', 'service_unit', 'acc_code', 'notes', 'reg_card_path', 'resolution_path']

// As a page (/cmms/machines/:id …), or inside a floating window over the listing
// (`float` given): then `machineId` is the machine and float(path) takes the place of a page change.
export default function MachinePage({ mode, machineId, float }) {
  const { current, companies } = useCompany()
  const params = useParams()
  const id = float ? machineId : params.id
  const go = useNavigate()
  const navigate = (to, opts) => (float ? float(to) : go(to, opts))
  const access = useCmmsAccess(current?.id)
  const editing = mode === 'edit' || mode === 'new'
  const [form, setForm] = useState(EMPTY)
  const [machine, setMachine] = useState(null)
  const [people, setPeople] = useState([])
  const [catalog, setCatalog] = useState([])
  useEffect(() => {
    if (current) getMachineCatalog(current.id).then(setCatalog)
  }, [current?.id])
  const [locations, setLocations] = useState([])
  const [loading, setLoading] = useState(mode !== 'new')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [urls, setUrls] = useState({})
  const uploaded = useRef([]) // files put up during this edit; removed again on Cancel

  const load = useCallback(async () => {
    if (!current) return
    try {
      const [m, pp, perms, locs, workers] = await Promise.all([
        id ? getMachine(id) : null,
        listPortalPeople().catch(() => []),
        listCompanyPerms(current.id).catch(() => []),
        listLocations(current.id).catch(() => []),
        // Mantap worker logins of this company: a machine's driver is its MachTrek operator
        listMantapWorkers(current.id)
      ])
      setLocations(locs)
      if (id && (!m || m.company_id !== current.id)) throw new Error('Machine not found in this company.')
      // Drivers: the users who have CMMS 2 access (Intranet icon or a role here).
      const withRole = new Set(perms.filter((p) => Object.keys(p.perms || {}).length).map((p) => p.user_id))
      const office = pp.filter((p) => p.is_super_admin || p.intranet_cmms || p.intranet_fuel || withRole.has(p.user_id) || m?.driver_ids?.includes(p.user_id))
      const seen = new Set(office.map((p) => p.user_id))
      setPeople([...office, ...workers.filter((w) => !seen.has(w.user_id))])
      setMachine(m)
      if (m) {
        const f = { ...EMPTY }
        for (const k of Object.keys(EMPTY)) if (m[k] != null) f[k] = m[k]
        f.is_active = m.is_active !== false
        f.status = machineStatus(m)
        f.driver_ids = m.driver_ids?.length ? m.driver_ids : m.driver_id ? [m.driver_id] : []
        f.photos = m.photos || []
        setForm(f)
        const u = {}
        for (const p of [...f.photos, f.reg_card_path, f.resolution_path]) if (p && !isPdf(p)) u[p] = await machineFileUrl(p)
        setUrls(u)
      }
      setError('')
    } catch (e) {
      setError(e.message || 'Could not load.')
    } finally {
      setLoading(false)
    }
  }, [current, id])

  useEffect(() => {
    load()
  }, [load])

  const choices = catalogChoices(catalog, form.machine_type, form.brand)
  // a drop-down when Master Setting has choices (the value saved before stays choosable), else a text box
  const pick = (list, value, onPick, onType, text) =>
    catalog.length && list.length
      ? { type: 'select', onChange: (e) => onPick(e.target.value), options: [['', '— Choose —'], ...[...new Set([...(value ? [value] : []), ...list])].map((x) => [x, x])] }
      : { onChange: onType, ...text }
  // Next service: by the meter (last service at + service every) and by the date (last service date + months)
  const nextSmu = form.service_interval !== '' && form.service_interval != null && form.last_service_smu !== '' && form.last_service_smu != null ? Number(form.last_service_smu) + Number(form.service_interval) : null
  const nextDate = serviceDate({ service_months: form.service_months, last_service_date: form.last_service_date })
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e }))
  const person = useMemo(() => new Map(people.map((p) => [p.user_id, p])), [people])

  async function putFile(file, { image } = {}) {
    const path = await uploadMachineFile(current.id, file, { image })
    uploaded.current.push(path)
    if (!isPdf(path)) setUrls((u) => ({ ...u, [path]: URL.createObjectURL(file) }))
    return path
  }
  // One or more photos (picked or dropped), up to 4 in all.
  const addPhotos = async (files) => {
    const list = [...(files || [])].filter((x) => x.type.startsWith('image/')).slice(0, Math.max(0, 4 - form.photos.length))
    if (!list.length) return files?.length ? setError('Photos must be image files (JPG, PNG…).') : undefined
    setBusy(true)
    try {
      for (const file of list) {
        const path = await putFile(file, { image: true })
        setForm((f) => ({ ...f, photos: [...f.photos, path].slice(0, 4) }))
      }
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  const setDoc = (key) => async (file) => {
    if (!file) return
    if (!file.type.startsWith('image/') && file.type !== 'application/pdf') return setError('Upload a PDF or a photo.')
    setBusy(true)
    try {
      const path = await putFile(file)
      setForm((f) => ({ ...f, [key]: path }))
      setError('')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  // A document (reg card, director circular resolution) can be uploaded straight from the profile:
  // while viewing it is saved at once; while editing it waits for Save.
  const docProps = (key) => {
    const canUpload = editing // upload after pressing Edit
    return {
      path: form[key],
      url: urls[form[key]],
      ro: !canUpload,
      busy,
      onPick: async (file) => {
        if (editing) return setDoc(key)(file)
        if (!file) return
        if (!file.type.startsWith('image/') && file.type !== 'application/pdf') return setError('Upload a PDF or a photo.')
        setBusy(true)
        try {
          const path = await putFile(file)
          uploaded.current = uploaded.current.filter((x) => x !== path)
          await quickSave({ [key]: path })
        } catch (e) {
          setError(e.message)
          setBusy(false)
        }
      },
      onClear: () => {
        if (editing) return setForm((f) => ({ ...f, [key]: '' }))
        if (!window.confirm('Remove this file?')) return
        const old = form[key]
        quickSave({ [key]: null }).then(() => old && removeMachineFile(old))
      }
    }
  }

  async function save(e) {
    e.preventDefault()
    if (!form.name.trim()) return setError('Code / name is required.')
    setBusy(true)
    setError('')
    try {
      const row = { id: id || undefined }
      for (const k of TEXT_FIELDS) row[k] = form[k]?.trim?.() ? form[k].trim() : null
      for (const k of NUMBER_FIELDS) row[k] = form[k] === '' || form[k] == null ? null : Number(form[k])
      for (const k of DATE_FIELDS) row[k] = form[k] || null
      row.status = form.status || 'active'
      row.is_active = row.status === 'active'
      row.fuel_type = form.fuel_type || 'diesel'
      row.kpdn_subsidy = Boolean(form.kpdn_subsidy)
      row.general_use = Boolean(form.general_use)
      // the other companies whose fuel claims may also use this general car (database with migration 20270202)
      if (machine ? 'general_company_ids' in machine : form.general_company_ids.length) row.general_company_ids = row.general_use ? form.general_company_ids : []
      row.hq_vehicle = Boolean(form.hq_vehicle)
      // Daily status update in Mantap (estate phones); sent once the database has the column (migration 20270204)
      if (machine ? 'daily_status' in machine : form.daily_status) row.daily_status = Boolean(form.daily_status)
      row.driver_ids = form.driver_ids
      row.photos = form.photos
      for (const k of SERVICE_FIELDS) if (machine ? !(k in machine) : row[k] == null) delete row[k]
      // Only sent when the company has locations (so saving still works before the locations migration).
      if (locations.length) row.location_id = locations.some((l) => l.id === form.location_id) ? form.location_id : null
      const savedId = await saveMachine(current.id, row)
      uploaded.current = []
      navigate(`/cmms/machines/${savedId}`, { replace: true })
    } catch (e2) {
      setError(e2.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }
  // Status and driver are changed from the title. While viewing they are saved at once; while
  // editing they wait for Save with the rest.
  async function quickSave(patch) {
    setForm((f) => ({ ...f, ...patch }))
    if (editing) return
    setBusy(true)
    setError('')
    try {
      await saveMachine(current.id, { id, ...patch })
      setMachine((m) => ({ ...m, ...patch }))
    } catch (e) {
      setError(e.message || 'Could not save.')
      setForm((f) => ({ ...f, ...Object.fromEntries(Object.keys(patch).map((k) => [k, machine?.[k]])) }))
    } finally {
      setBusy(false)
    }
  }
  // Moving to Inactive asks why first (sold to whom, at what price, when); the answer is kept in
  // Purchase & value → Remarks.
  const [leaving, setLeaving] = useState(null) // the reason form, while it is open
  const changeStatus = (v) => (v === 'inactive' && form.status !== 'inactive' ? setLeaving({ reason: '', sold_to: '', price: '', date: today() }) : quickSave({ status: v, is_active: v === 'active' }))
  function confirmInactive(e) {
    e.preventDefault()
    const l = leaving
    const line = [`Inactive: ${l.reason.trim()}`, l.sold_to.trim() && `Sold to ${l.sold_to.trim()}`, l.price !== '' && `Sold price ${money(l.price)}`, l.date && `Date ${day(l.date)}`].filter(Boolean).join(' · ')
    const notes = [String(form.notes || '').trim(), line].filter(Boolean).join('\n')
    setLeaving(null)
    setForm((f) => ({ ...f, notes }))
    quickSave({ status: 'inactive', is_active: false, notes })
  }
  const changeDriver = (ids) => quickSave({ driver_ids: ids })
  function cancel() {
    uploaded.current.forEach(removeMachineFile)
    uploaded.current = []
    navigate(id ? `/cmms/machines/${id}` : '/cmms/machines')
  }
  async function remove() {
    if (!window.confirm(`Delete ${form.name}? This cannot be undone.`)) return
    setBusy(true)
    try {
      await deleteMachine(id)
      ;[...form.photos, form.reg_card_path, form.resolution_path].forEach(removeMachineFile)
      navigate('/cmms/machines', { replace: true })
    } catch (e) {
      setError(e.message)
      setBusy(false)
    }
  }

  if (loading)
    return (
      <div className="flex justify-center py-12 text-brand">
        <Spinner className="h-7 w-7" />
      </div>
    )

  const ro = !editing
  const hourly = /hour/i.test(form.service_unit || '')
  const smu = hourly ? 'hr' : 'km'
  const title = mode === 'new' ? 'New machine / vehicle' : `${machineNo(machine)} · ${form.name || 'Machine'}`

  return (
    <>
    {leaving && (
      <Modal open onClose={() => setLeaving(null)} title={`Move ${form.name} to Inactive`}>
        <form onSubmit={confirmInactive} className="space-y-3">
          {[
            ['reason', 'Reason', 'text', true, 'e.g. Sold, scrapped, written off'],
            ['sold_to', 'Sold to', 'text', false, 'Buyer (if sold)'],
            ['price', 'Sold price (RM)', 'number', false, ''],
            ['date', 'Date', 'date', false, '']
          ].map(([k, label, type, required, hint]) => (
            <label key={k} className="block">
              <span className="mb-1 block text-sm font-semibold text-slate-700">{label}</span>
              <input
                type={type}
                step={type === 'number' ? '0.01' : undefined}
                min={type === 'number' ? '0' : undefined}
                required={required}
                autoFocus={k === 'reason'}
                maxLength={type === 'text' ? 200 : undefined}
                value={leaving[k]}
                placeholder={hint}
                onChange={(e) => setLeaving((x) => ({ ...x, [k]: e.target.value }))}
                className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </label>
          ))}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" onClick={() => setLeaving(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!leaving.reason.trim()}>
              Move to Inactive
            </Button>
          </div>
        </form>
      </Modal>
    )}
    <form onSubmit={save} className="space-y-4">
      {error && <p className="rounded-xl bg-red-100 p-3 text-sm text-red-700">{error}</p>}

      <Card className="p-4 sm:p-5">
        {/* the title inside the box: machine no. · name, its status (click to change), the driver, and the buttons */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="truncate font-display text-2xl font-bold tracking-tight text-slate-900">{title}</h2>
            <StatusPick value={form.status} disabled={busy || (ro && !access.can('machines', 'edit'))} onChange={changeStatus} />
            {ro && form.hq_vehicle && <Badge color="violet">HQ vehicle</Badge>}
            {ro && form.general_use && <Badge color="blue">General-use car</Badge>}
            <DriverChip value={form.driver_ids} people={people} nameOf={(id) => userLabel(person.get(id))} canEdit={!busy && (!ro || access.can('machines', 'edit'))} onChange={changeDriver} />
          </div>
          {editing ? (
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={cancel} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => {
                try {
                  printMachineLabels([machine], current.name)
                } catch (e) {
                  setError(e.message)
                }
              }} title="Code label to stick next to the fuel filler (machines without a number plate); Worker CMMS reads it when diesel is taken">
                Label
              </Button>
              {access.can('machines', 'edit') && (
                <Button type="button" variant="secondary" className="w-11 px-0" aria-label="Edit" title="Edit" onClick={() => navigate(`/cmms/machines/${id}/edit`)}>
                  <IconPencil width={18} height={18} />
                </Button>
              )}
              {access.can('machines', 'delete') && (
                <Button type="button" variant="secondary" className="w-11 px-0 text-red-600" aria-label="Delete" title="Delete" onClick={remove} disabled={busy}>
                  <IconTrash width={18} height={18} />
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="gap-x-8 lg:columns-2 xl:columns-3">
          <Section title="Machine particular">
            <Row ro={ro} label="Code / name" required value={form.name} onChange={set('name')} placeholder="e.g. VNL1234 or EX-03" />
            <Row ro={ro} label="Car plate no." value={form.reg_no} onChange={set('reg_no')} placeholder="e.g. QM 1275 J (blank if none)" />
            {/* Type → its brands → its models, from Master Setting (typed freely until a list is set up there) */}
            <Row ro={ro} label="Type" value={form.machine_type} {...pick(choices.types, form.machine_type, (v) => setForm((f) => ({ ...f, machine_type: v, brand: '', model: '' })), set('machine_type'), { list: 'machine-types', placeholder: 'Light vehicle, Lorry, Excavator…' })} />
            <Row ro={ro} label="Brand" value={form.brand} {...pick(choices.brands, form.brand, (v) => setForm((f) => ({ ...f, brand: v, model: '' })), set('brand'), { placeholder: 'Toyota' })} />
            <Row ro={ro} label="Model" value={form.model} {...pick(choices.models, form.model, (v) => setForm((f) => ({ ...f, model: v })), set('model'), { placeholder: 'Hilux 2 cabs' })} />
            <Row ro={ro} label="Serial no." value={form.serial_no} onChange={set('serial_no')} />
            <Row ro={ro} label="Chassis no." value={form.chassis_no} onChange={set('chassis_no')} />
            <Row ro={ro} label="Engine no." value={form.engine_no} onChange={set('engine_no')} />
            {/* one choice in place of the two ticks (HQ vehicle / General-use car); kept as the same two fields */}
            <Row
              ro={ro}
              label="Vehicle use type"
              type="select"
              value={USE_TYPE(form)}
              onChange={(e) => setForm((f) => ({ ...f, hq_vehicle: e.target.value.includes('hq'), general_use: e.target.value.includes('general') }))}
              options={USE_TYPES}
              show={form.hq_vehicle || form.general_use ? USE_TYPES.find(([k]) => k === USE_TYPE(form))[1] : ''}
            />
            {form.general_use && (!machine || 'general_company_ids' in machine) && (
              <ShareCompanies
                ro={ro}
                companies={(companies || []).filter((c) => c.id !== current?.id && c.is_active !== false)}
                value={form.general_company_ids}
                onChange={(ids) => setForm((f) => ({ ...f, general_company_ids: ids }))}
              />
            )}
            {/* HQ is a place of its own here: choosing it tags the machine HQ vehicle, and an HQ
                vehicle with no other location shows HQ. */}
            <Row
              ro={ro}
              label="Location"
              type="select"
              value={form.location_id || (form.hq_vehicle ? 'hq' : '')}
              onChange={(e) => {
                const v = e.target.value
                setForm((f) => (v === 'hq' ? { ...f, location_id: '', hq_vehicle: true } : { ...f, location_id: v, hq_vehicle: !f.location_id && f.hq_vehicle && !v ? false : f.hq_vehicle }))
              }}
              options={[['', '— Not set —'], ['hq', 'HQ'], ...locations.map((l) => [l.id, l.name])]}
              show={locations.find((l) => l.id === form.location_id)?.name || (form.hq_vehicle ? 'HQ' : '')}
            />
            {(!machine || 'daily_status' in machine) && (
              <Tick
                label="Daily status update (Mantap)"
                checked={form.daily_status}
                onChange={set('daily_status')}
                ro={ro}
                hint="Ticked: the estate reports this machine's status every day in Mantap (Daily update → Machinery breakdown)"
              />
            )}
            <FileRow label="Reg card" {...docProps('reg_card_path')} />
          </Section>
          <Section title="Fuel">
            <Row ro={ro} label="Fuel" type="select" value={form.fuel_type} onChange={set('fuel_type')} options={[['diesel', 'Diesel'], ['petrol', 'Petrol'], ['none', 'None']]} show={{ diesel: 'Diesel', petrol: 'Petrol', none: 'None' }[form.fuel_type]} />
            <Row ro={ro} label="Tank capacity (L)" type="number" step="1" value={form.tank_capacity_l} onChange={set('tank_capacity_l')} />
            <Row ro={ro} label="Ideal fuel consumption" type="number" step="0.001" value={form.ideal_fuel_consumption} onChange={set('ideal_fuel_consumption')} />
            <Tick label="KPDN diesel subsidy" checked={form.kpdn_subsidy} onChange={set('kpdn_subsidy')} ro={ro} />
          </Section>
          <Section title="Purchase & value">
            <Row ro={ro} label="ACC code" value={form.acc_code} onChange={set('acc_code')} placeholder="machinery00086" />
            <Row ro={ro} label="Year made" type="number" step="1" min="1950" max="2100" value={form.year_made} onChange={set('year_made')} />
            <Row ro={ro} label="Date purchase" type="date" value={form.purchase_date} onChange={set('purchase_date')} show={form.purchase_date ? day(form.purchase_date) : ''} />
            <Row ro={ro} label="Purchase price" type="number" step="0.01" value={form.purchase_price} onChange={set('purchase_price')} show={form.purchase_price !== '' ? money(form.purchase_price) : ''} />
            <FileRow label="Director circular resolution" {...docProps('resolution_path')} />
            <Row ro={ro} label="Remarks" type="textarea" value={form.notes} onChange={set('notes')} />
            <Row ro={ro} label="Market value" type="number" step="0.01" value={form.market_value} onChange={set('market_value')} show={form.market_value !== '' ? money(form.market_value) : ''} />
          </Section>
          <Section title="Service">
            <Row ro={ro} label="Possible working units" type="number" step="0.01" value={form.possible_working_units} onChange={set('possible_working_units')} />
            <Row ro={ro} label="Service unit" type="select" value={form.service_unit} onChange={set('service_unit')} options={SERVICE_UNITS} show={SERVICE_UNITS.find((o) => o[0] === form.service_unit)?.[1] || form.service_unit} />
            <Row ro={ro} label="Service every" type="number" step="1" min="1" value={form.service_interval} onChange={set('service_interval')} placeholder={`e.g. ${hourly ? '500' : '10000'}`} show={form.service_interval !== '' ? `${Number(form.service_interval).toLocaleString('en-MY')} ${smu}` : ''} hint={`In ${smu} (from the service unit above). Workers can request a service ${hourly ? '50 hr' : '500 km'} before it is due.`} />
            {/* by date too: every N months, whichever comes first (only once the database has the column) */}
            {(!machine || 'service_months' in machine) && (
              <Row ro={ro} label="Or every … months" type="number" step="1" min="1" max="120" value={form.service_months} onChange={set('service_months')} placeholder="e.g. 3, 6, 12" show={form.service_months !== '' && form.service_months != null ? `${Number(form.service_months)} month${Number(form.service_months) === 1 ? '' : 's'}` : ''} hint="Service by date as well: this many months after the last service date. Whichever comes first is due, the meter reading or the date. Empty: by the meter only." />
            )}
            <Row ro={ro} label="Last service at" type="number" step="0.1" min="0" value={form.last_service_smu} onChange={set('last_service_smu')} placeholder={`Meter reading (${smu})`} show={form.last_service_smu !== '' ? `${Number(form.last_service_smu).toLocaleString('en-MY')} ${smu}` : ''} hint="Follows the service records by itself: the newest one. Delete it and this goes back to the one before." />
            <Row ro={ro} label="Last service date" type="date" value={form.last_service_date} onChange={set('last_service_date')} show={form.last_service_date ? day(form.last_service_date) : ''} />
            {/* the next service: by the meter and by the date; whichever comes first is due */}
            {(nextSmu != null || nextDate) && (
              <div className="grid grid-cols-[150px_minmax(0,1fr)] items-start gap-2 border-b border-slate-100 py-1">
                <span className="pt-1.5 text-sm font-semibold text-slate-700">Next service</span>
                <div className="py-1.5 text-sm text-slate-800">
                  {nextSmu != null && (
                    <p>
                      At {nextSmu.toLocaleString('en-MY')} {smu} <span className="text-xs text-slate-400">(by SMU)</span>
                    </p>
                  )}
                  {nextDate && (
                    <p>
                      On {day(nextDate.date)} <span className="text-xs text-slate-400">(by date)</span>
                      {nextDate.state !== 'ok' && (
                        <Badge color={nextDate.state === 'late' ? 'red' : 'amber'} className="ml-2">
                          {nextDate.state === 'late' ? `Overdue by ${Math.abs(nextDate.days)} day${Math.abs(nextDate.days) === 1 ? '' : 's'}` : nextDate.days === 0 ? 'Due today' : `Due in ${nextDate.days} day${nextDate.days === 1 ? '' : 's'}`}
                        </Badge>
                      )}
                    </p>
                  )}
                  {nextSmu != null && nextDate && <p className="text-xs text-slate-400">Whichever comes first.</p>}
                </div>
              </div>
            )}
          </Section>
          <Section title="Renewal">
            <Period label="Insurance" from={form.insurance_from} to={form.insurance_to} ro={ro} onFrom={set('insurance_from')} onTo={set('insurance_to')} refNo={machine?.insurance_no} />
            <Period label="Road tax" from={form.road_tax_from} to={form.road_tax_to} ro={ro} onFrom={set('road_tax_from')} onTo={set('road_tax_to')} refNo={machine?.road_tax_no} />
            <Period label="Puspakom" from={form.puspakom_from} to={form.puspakom_to} ro={ro} onFrom={set('puspakom_from')} onTo={set('puspakom_to')} refNo={machine?.puspakom_no} />
          </Section>
          <Section title="Photos">
            <Photos photos={form.photos} urls={urls} ro={ro} busy={busy} onAdd={addPhotos} onRemove={(p) => setForm((f) => ({ ...f, photos: f.photos.filter((x) => x !== p) }))} />
          </Section>
        </div>
        <datalist id="machine-types">
          {MACHINE_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </Card>

      {editing && (
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={cancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      )}
    </form>
    </>
  )
}

const box = 'h-8 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30'

// Label on the left, value / input on the right (the old CMMS layout).
// A titled group of rows inside the machine box.
function Section({ title, children }) {
  // a box per section: the title bar spans the whole box and the rows sit inside it
  return (
    <section className="mb-5 break-inside-avoid overflow-hidden rounded-xl border border-slate-200 bg-white">
      <h3 className="border-b border-slate-200 bg-slate-100 px-4 py-2 text-sm font-bold uppercase tracking-wide text-slate-700">{title}</h3>
      <div className="px-4 pb-1 pt-0.5 [&>*:last-child]:border-b-0">{children}</div>
    </section>
  )
}

// The status beside the title: looks like the badge; click it to choose another.
function StatusPick({ value, onChange, disabled }) {
  const tone = { green: 'bg-emerald-100 text-emerald-700', slate: 'bg-slate-200 text-slate-700', amber: 'bg-amber-100 text-amber-700' }[MACHINE_STATUS[value]?.color] || 'bg-slate-200 text-slate-700'
  return (
    <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} title={disabled ? 'Status' : 'Click to change the status'} className={`h-7 !w-[8.5rem] shrink-0 cursor-pointer rounded-full border-0 py-0 pl-3 pr-7 text-xs font-bold focus:ring-2 focus:ring-brand/30 disabled:cursor-default disabled:opacity-100 ${tone}`}>
      {Object.entries(MACHINE_STATUS).map(([k, v]) => (
        <option key={k} value={k}>
          {v.label}
        </option>
      ))}
    </select>
  )
}

// The drivers beside the title: a person icon (with how many). Click it for a small window with
// the drivers, one name a row (× to remove), and a search box to add another.
function DriverChip({ value, people, nameOf, canEdit, onChange }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return
    const out = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', out)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', out)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  if (!value.length && !canEdit) return null
  const names = value.map((id) => nameOf(id) || 'Driver')
  return (
    <span ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title={names.length ? `Driver: ${names.join(', ')}` : 'Add a driver'}
        aria-label="Drivers"
        aria-expanded={open}
        className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-semibold ${names.length ? 'bg-brand-light text-brand-dark hover:bg-brand/20' : 'border border-dashed border-slate-300 text-slate-500 hover:border-brand hover:text-brand'}`}
      >
        <IconUsers width={14} height={14} />
        {names.length ? names.length : '+'}
      </button>
      {open && (
        <div className="absolute left-0 top-9 z-20 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
          <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-400">Driver ({names.length})</p>
          {names.length === 0 && <p className="mb-2 text-sm text-slate-400">No driver yet.</p>}
          <ul className="mb-2 space-y-0.5">
            {value.map((id, i) => (
              <li key={id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-800 hover:bg-slate-50">
                <span className="min-w-0 truncate">{names[i]}</span>
                {canEdit && (
                  <button type="button" onClick={() => onChange(value.filter((x) => x !== id))} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${names[i]}`}>
                    <IconX width={13} height={13} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {canEdit && <DriverPicker value="" people={people.filter((p) => !value.includes(p.user_id))} autoFocus={!names.length} onChange={(uid) => uid && onChange([...value, uid])} />}
        </div>
      )}
    </span>
  )
}

const USE_TYPES = [
  ['', '— Normal —'],
  ['hq', 'HQ vehicle'],
  ['general', 'General-use car'],
  ['hq+general', 'HQ vehicle + general-use car']
]
const USE_TYPE = (f) => [f.hq_vehicle && 'hq', f.general_use && 'general'].filter(Boolean).join('+')

function Row({ label, required, type = 'text', value, onChange, options, show, hint, ro, list, ...rest }) {
  let control
  if (ro) {
    const text = show ?? (value === '' || value == null ? '' : String(value))
    control = <p className="min-h-8 whitespace-pre-wrap py-1.5 text-sm text-slate-800">{text || <span className="text-slate-400">—</span>}</p>
  } else if (type === 'select') {
    control = (
      <select value={value} onChange={onChange} className={box}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    )
  } else if (type === 'textarea') {
    control = <textarea rows={1} value={value} onChange={onChange} className={`${box} min-h-8 resize-y py-1`} {...rest} />
  } else {
    control = <input type={type} value={value} onChange={onChange} list={list} className={box} {...rest} />
  }
  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] items-start gap-2 border-b border-slate-100 py-1" title={!ro && hint ? hint : undefined}>
      <span className="pt-1.5 text-sm font-semibold text-slate-700">
        {label} {required && !ro && <span className="text-red-500">*</span>}
      </span>
      <div>
        {control}
      </div>
    </div>
  )
}

function Tick({ label, checked, onChange, ro, hint }) {
  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] items-start gap-2 border-b border-slate-100 py-1">
      <span className="pt-1.5 text-sm font-semibold text-slate-700">{label}</span>
      <div className="pt-2">
        <input type="checkbox" checked={Boolean(checked)} onChange={onChange} disabled={ro} className="h-5 w-5 rounded border-slate-300 text-brand disabled:opacity-100" title={hint} />
      </div>
    </div>
  )
}

// A general-use car: the OTHER companies whose fuel claims may also use it (it then shows
// under "General car" in their New fuel claim → Ref No.). Companies the editor cannot see
// stay ticked as they are.
function ShareCompanies({ companies, value, onChange, ro }) {
  const on = new Set(value || [])
  const toggle = (id) => onChange(on.has(id) ? (value || []).filter((x) => x !== id) : [...(value || []), id])
  const label = (c) => c.short_name || c.name
  const picked = companies.filter((c) => on.has(c.id))
  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] items-start gap-2 border-b border-slate-100 py-1">
      <span className="pt-1.5 text-sm font-semibold text-slate-700">
        Also for fuel claims of
        <span className="block text-xs font-normal text-slate-500">Other companies that may claim fuel for this general car</span>
      </span>
      {ro ? (
        <p className="py-2 text-sm text-slate-800">{picked.length ? picked.map(label).join(', ') : <span className="text-slate-400">This company only</span>}</p>
      ) : companies.length ? (
        <div className="flex flex-wrap gap-x-5 gap-y-2 pt-2">
          {companies.map((c) => (
            <label key={c.id} className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-800" title={c.name}>
              <input type="checkbox" checked={on.has(c.id)} onChange={() => toggle(c.id)} className="h-4 w-4 rounded border-slate-300 text-brand" />
              {label(c)}
            </label>
          ))}
        </div>
      ) : (
        <p className="py-2 text-sm text-slate-400">No other company in your list.</p>
      )}
    </div>
  )
}

// From / To dates in one row, with an expiry chip.
function Period({ label, from, to, ro, onFrom, onTo, refNo }) {
  const s = coverState(to)
  const chip = s && (
    <Badge color={s === 'expired' ? 'red' : s === 'soon' ? 'amber' : 'green'} className="ml-2">
      {s === 'expired' ? 'Expired' : s === 'soon' ? 'Expiring soon' : 'Valid'}
    </Badge>
  )
  return (
    <div className="grid grid-cols-[90px_minmax(0,1fr)] items-start gap-2 border-b border-slate-100 py-1">
      <span className="pt-1.5 text-sm font-semibold text-slate-700">{label}</span>
      {ro ? (
        <p className="min-h-8 py-1.5 text-sm text-slate-800">
          {from || to ? <span className="whitespace-nowrap">{from ? day(from) : '—'} – {to ? day(to) : '—'}</span> : <span className="text-slate-400">—</span>}
          {chip}
          {refNo && <span className="block text-xs text-slate-500">{refNo}</span>}
        </p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 text-sm text-slate-500">
          <input type="date" value={from} onChange={onFrom} className={box.replace('px-3', 'px-1.5') + ' min-w-0'} />
          <span>to</span>
          <input type="date" value={to} onChange={onTo} className={box.replace('px-3', 'px-1.5') + ' min-w-0'} />
        </div>
      )}
    </div>
  )
}

// A document slot: shows the file (opens it), or a chooser.
// Drag & drop of files onto a box; `over` while files are held above it.
function useDrop(onFiles, off) {
  const [over, setOver] = useState(false)
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files')
  const props = off
    ? {}
    : {
        onDragOver: (e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setOver(true)
        },
        onDragLeave: (e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setOver(false)
        },
        onDrop: (e) => {
          if (!hasFiles(e)) return
          e.preventDefault()
          setOver(false)
          onFiles(e.dataTransfer.files)
        },
      }
  return [over, props]
}

function FileRow({ label, path, url, ro, busy, onPick, onClear }) {
  // Dropping a file replaces the one there.
  const [over, drop] = useDrop((files) => onPick(files?.[0]), ro || busy)
  return (
    <div {...drop} className={`grid grid-cols-[150px_minmax(0,1fr)] items-start gap-2 border-b border-slate-100 py-1 ${over ? 'rounded-lg bg-brand/5 ring-2 ring-brand' : ''}`}>
      <span className="pt-1.5 text-sm font-semibold text-slate-700">{label}</span>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {path ? (
          <>
            <button type="button" onClick={() => openMachineFile(path).catch((e) => window.alert(e.message))} className="inline-flex h-8 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-sm text-brand hover:border-brand">
              {url ? <img src={url} alt="" className="h-6 w-6 rounded object-cover" /> : <IconImage width={16} height={16} />}
              {isPdf(path) ? 'Open PDF' : 'Open photo'}
            </button>
            {!ro && (
              <button type="button" onClick={onClear} className="text-xs text-slate-500 hover:text-red-600">
                Remove
              </button>
            )}
          </>
        ) : ro ? (
          <span className="inline-flex items-center gap-1.5 text-sm text-slate-500">
            No attachment is found. <IconWarning width={16} height={16} className="text-red-500" />
          </span>
        ) : null}
        {!ro && !path && (
          <label className={`inline-flex h-8 cursor-pointer items-center truncate rounded-lg border border-dashed px-2.5 text-sm hover:border-brand hover:text-brand ${over ? 'border-brand text-brand' : 'border-slate-300 text-slate-600'}`}>
            {busy ? 'Uploading…' : over ? 'Drop to upload' : 'Upload / drag a file'}
            <input type="file" accept="image/*,application/pdf" className="hidden" disabled={busy} onChange={(e) => onPick(e.target.files?.[0])} />
          </label>
        )}
      </div>
    </div>
  )
}

// Up to 4 photos in a row, like the old screen.
function Photos({ photos, urls, ro, busy, onAdd, onRemove }) {
  const slots = [...photos, ...Array(Math.max(0, 4 - photos.length)).fill(null)].slice(0, 4)
  const [over, drop] = useDrop(onAdd, ro || busy || photos.length >= 4)
  return (
    <div {...drop} className={`grid grid-cols-[150px_minmax(0,1fr)] items-start gap-2 border-b border-slate-100 py-1 ${over ? 'rounded-lg bg-brand/5 ring-2 ring-brand' : ''}`}>
      <span className="pt-1.5 text-sm font-semibold text-slate-700">
        Photos
      </span>
      <div className="flex flex-wrap gap-2">
        {slots.map((p, i) =>
          p ? (
            <div key={p} className="flex flex-col items-center gap-1">
              <button type="button" onClick={() => openMachineFile(p).catch((e) => window.alert(e.message))} className="flex h-20 w-24 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 hover:border-brand" title="View photo">
                {urls[p] ? <img src={urls[p]} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" /> : <IconImage width={22} height={22} className="text-slate-400" />}
              </button>
              {ro ? (
                <button type="button" onClick={() => openMachineFile(p).catch((e) => window.alert(e.message))} className="text-xs text-red-600 hover:underline">
                  View
                </button>
              ) : (
                <button type="button" onClick={() => onRemove(p)} className="text-xs text-slate-500 hover:text-red-600">
                  Remove
                </button>
              )}
            </div>
          ) : ro ? (
            <div key={`e${i}`} className="flex h-20 w-24 items-center justify-center rounded-lg border border-dashed border-slate-200 text-slate-300">
              <IconImage width={22} height={22} />
            </div>
          ) : (
            <label key={`e${i}`} className="flex h-20 w-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 text-xs text-slate-500 hover:border-brand hover:text-brand">
              <IconImage width={20} height={20} />
              {busy ? 'Uploading…' : over ? 'Drop' : 'Add photo'}
              <input type="file" accept="image/*" multiple className="hidden" disabled={busy} onChange={(e) => onAdd(e.target.files)} />
            </label>
          )
        )}
      </div>
    </div>
  )
}

// Searchable driver list: type part of a name or e-mail, pick from the matches.
function DriverPicker({ value, people, onChange, autoFocus }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const chosen = people.find((p) => p.user_id === value)
  const t = q.trim().toLowerCase()
  const matches = people.filter((p) => !t || [p.full_name, p.email].some((v) => String(v || '').toLowerCase().includes(t))).slice(0, 12)
  return (
    <div className="relative">
      {chosen && !open ? (
        <div className="flex items-center gap-2">
          <span className="inline-flex h-10 items-center rounded-lg bg-brand-light px-3 text-sm font-medium text-brand-dark">{userLabel(chosen)}</span>
          <button type="button" onClick={() => onChange('')} className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-red-600" aria-label="Remove driver">
            <IconX width={16} height={16} />
          </button>
        </div>
      ) : (
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder="Type a name to search…"
          autoFocus={autoFocus}
          className={box}
        />
      )}
      {open && !chosen && (
        <ul className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {matches.length === 0 && <li className="px-3 py-2 text-sm text-slate-400">No match</li>}
          {matches.map((p) => (
            <li key={p.user_id}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(p.user_id)
                  setQ('')
                  setOpen(false)
                }}
                className="flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-slate-50"
              >
                <span className="font-medium text-slate-800">{p.full_name || p.email}</span>
                {p.full_name && <span className="text-xs text-slate-400">{p.email}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

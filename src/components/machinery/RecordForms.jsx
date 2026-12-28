import { useState } from 'react'
import { Button, Modal, Select } from '../ui.jsx'
import { ErrorBox, F, inputCls } from '../diesel/shared.jsx'
import { tankLitres, vehicleLabel } from '../../lib/diesel.js'
import { chartLitres } from '../../lib/machineryRecords.js'
import { num, today } from '../../lib/format.js'

// Machinery Record: the windows to add / edit / delete a meter reading and a
// tank dipping record.

function Actions({ saving, onClose, onDelete, canDelete }) {
  return (
    <div className="flex items-center justify-between gap-2 pt-1">
      <div>
        {onDelete && canDelete && (
          <Button type="button" variant="secondary" onClick={onDelete} disabled={saving} className="text-red-600">
            Delete
          </Button>
        )}
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  )
}

function useSubmit(onSave, onClose) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn) => {
    setSaving(true)
    setError('')
    try {
      await fn()
      onClose()
    } catch (e) {
      setError(e.message || 'Could not save.')
      setSaving(false)
    }
  }
  return { saving, error, run }
}

/** Add / edit a meter reading. `record`: { id?, machine_id?, reading_date? , reading?, note? }. */
export function MeterReadingForm({ record, machines, lastBefore, canDelete, onSave, onDelete, onClose }) {
  const [f, setF] = useState({ id: record.id, machine_id: record.machine_id || '', reading_date: record.reading_date || today(), reading: record.reading ?? '', note: record.note || '' })
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const { saving, error, run } = useSubmit(onSave, onClose)
  const prev = f.machine_id && f.reading_date ? lastBefore(f.machine_id, f.reading_date, f.id) : null
  const low = prev && f.reading !== '' && Number(f.reading) < Number(prev.reading)
  return (
    <Modal open onClose={onClose} title={f.id ? 'Edit meter reading' : 'New meter reading'}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          run(() => onSave(f))
        }}
      >
        <F label="Machine *">
          <Select value={f.machine_id} onChange={(e) => set('machine_id', e.target.value)} className="h-10" required autoFocus={!f.machine_id}>
            <option value="">Choose…</option>
            {machines.map((m) => (
              <option key={m.id} value={m.id}>
                {vehicleLabel(m)}
              </option>
            ))}
          </Select>
        </F>
        <div className="grid grid-cols-2 gap-3">
          <F label="Date *">
            <input className={inputCls} type="date" value={f.reading_date} max={today()} onChange={(e) => set('reading_date', e.target.value)} required />
          </F>
          <F label="Meter reading (SMU) *" hint={prev ? `Before: ${num(prev.reading, 1)} on ${prev.reading_date}` : undefined}>
            <input className={inputCls + (low ? ' border-amber-500' : '')} type="number" inputMode="decimal" min="0" step="0.1" value={f.reading} onChange={(e) => set('reading', e.target.value)} required autoFocus={!!f.machine_id} />
          </F>
        </div>
        {low && <p className="text-sm text-amber-700">Lower than the reading before. Check the number (or the meter was changed).</p>}
        <F label="Note">
          <input className={inputCls} value={f.note} onChange={(e) => set('note', e.target.value)} maxLength={400} />
        </F>
        <ErrorBox>{error}</ErrorBox>
        <Actions saving={saving} onClose={onClose} canDelete={canDelete} onDelete={f.id ? () => window.confirm('Delete this meter reading?') && run(() => onDelete(f.id)) : null} />
      </form>
    </Modal>
  )
}

/** Add / edit a tank dipping record. `record`: { id?, tank_id?, dip_date?, height_cm?, litres?, dipped_by?, note? }. */
export function DipRecordForm({ record, tanks, canDelete, onSave, onDelete, onClose }) {
  const [f, setF] = useState({
    id: record.id,
    tank_id: record.tank_id || (tanks.length === 1 ? tanks[0].id : ''),
    dip_date: record.dip_date || today(),
    height_cm: record.height_cm ?? '',
    litres: record.litres ?? '',
    dipped_by: record.dipped_by || '',
    note: record.note || ''
  })
  // Litres follow the tank chart until typed over.
  const [ownLitres, setOwnLitres] = useState(() => {
    if (record.litres == null || record.litres === '') return false
    const t = tanks.find((x) => x.id === record.tank_id)
    return Number(record.litres) !== chartLitres(t, record.height_cm, tankLitres)
  })
  const tank = tanks.find((t) => t.id === f.tank_id)
  const fromChart = f.height_cm !== '' ? chartLitres(tank, f.height_cm, tankLitres) : null
  const litres = ownLitres ? f.litres : fromChart ?? ''
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const { saving, error, run } = useSubmit(onSave, onClose)
  const over = tank?.diameter_cm && f.height_cm !== '' && Number(f.height_cm) > Number(tank.diameter_cm)
  return (
    <Modal open onClose={onClose} title={f.id ? 'Edit dipping record' : 'New dipping record'}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          run(() => onSave({ ...f, litres }))
        }}
      >
        <F label="Diesel tank *">
          <Select value={f.tank_id} onChange={(e) => set('tank_id', e.target.value)} className="h-10" required>
            <option value="">Choose…</option>
            {tanks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </F>
        <div className="grid grid-cols-2 gap-3">
          <F label="Date *">
            <input className={inputCls} type="date" value={f.dip_date} max={today()} onChange={(e) => set('dip_date', e.target.value)} required />
          </F>
          <F label="Dip height (cm) *" hint={tank?.diameter_cm ? `Tank Ø ${num(tank.diameter_cm, 0)} cm` : undefined}>
            <input className={inputCls + (over ? ' border-amber-500' : '')} type="number" inputMode="decimal" min="0" step="any" value={f.height_cm} onChange={(e) => set('height_cm', e.target.value)} required autoFocus />
          </F>
        </div>
        <F
          label="Litres in the tank"
          hint={ownLitres ? (fromChart != null ? `Typed by hand. The tank chart gives ${num(fromChart, 0)} L.` : 'Typed by hand.') : fromChart != null ? 'From the tank chart.' : tank && !(tank.chart || []).length && !tank.diameter_cm ? 'This tank has no tank chart yet (Fuel Manage → System master setting): type the litres.' : undefined}
        >
          <div className="flex items-center gap-2">
            <input
              className={inputCls + (ownLitres ? ' !bg-amber-50' : '')}
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={litres}
              onChange={(e) => {
                setOwnLitres(true)
                set('litres', e.target.value)
              }}
            />
            {ownLitres && fromChart != null && (
              <button type="button" className="shrink-0 text-sm font-medium text-brand hover:underline" onClick={() => setOwnLitres(false)}>
                ↺ Chart
              </button>
            )}
          </div>
        </F>
        {over && <p className="text-sm text-amber-700">Higher than the tank. Check the dip height.</p>}
        <div className="grid grid-cols-2 gap-3">
          <F label="Dipped by">
            <input className={inputCls} value={f.dipped_by} onChange={(e) => set('dipped_by', e.target.value)} maxLength={120} />
          </F>
          <F label="Note">
            <input className={inputCls} value={f.note} onChange={(e) => set('note', e.target.value)} maxLength={400} />
          </F>
        </div>
        <ErrorBox>{error}</ErrorBox>
        <Actions saving={saving} onClose={onClose} canDelete={canDelete} onDelete={f.id ? () => window.confirm('Delete this dipping record?') && run(() => onDelete(f.id)) : null} />
      </form>
    </Modal>
  )
}

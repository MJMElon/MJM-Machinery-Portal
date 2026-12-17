import { supabase } from './supabase.js'

// Machinery Manage → Machinery Record: each machine's SMU / meter readings
// and the diesel tanks' dipping records (migration 20270222120000_machinery_records.sql).
// A meter reading is { machine_id, reading_date: 'YYYY-MM-DD', reading, note?, source? }
// and a dipping record { tank_id, dip_date, height_cm, litres?, dipped_by?, note? }.
// Access: section "records" (view / add / edit / delete).

const READINGS = 'machinery_meter_readings'
const DIPS = 'machinery_dip_records'
const SETUP = 'Machinery Record is not set up yet. Run supabase/migrations/20270222120000_machinery_records.sql in Supabase.'

function friendly(error) {
  if (['42P01', 'PGRST205', 'PGRST204', '42703'].includes(error?.code)) return new Error(SETUP)
  if (error?.code === '42501') return new Error('You do not have access to do this.')
  return new Error(error?.message || 'Could not save.')
}
const missing = (error) => ['42P01', 'PGRST205'].includes(error?.code)
const n = (v) => (v === '' || v == null ? null : Number(v))
const text = (v) => String(v || '').trim() || null

/** A company's meter readings (SMU / hour meter / km), oldest first; [] before the migration. */
export async function listMeterReadings(companyId) {
  const { data, error } = await supabase.from(READINGS).select('*').eq('company_id', companyId).order('reading_date').order('created_at')
  if (error) {
    if (missing(error)) return []
    throw friendly(error)
  }
  return (data || []).map((r) => ({ ...r, at: r.created_at, reading: Number(r.reading) }))
}

export async function saveMeterReading(companyId, { id, machine_id, reading_date, reading, note }) {
  if (!machine_id) throw new Error('Choose the machine.')
  if (!reading_date) throw new Error('Give the date.')
  const v = n(reading)
  if (v == null || !Number.isFinite(v) || v < 0) throw new Error('Give the meter reading.')
  const row = { machine_id, reading_date, reading: Math.round(v * 10) / 10, note: text(note) }
  const { error } = id ? await supabase.from(READINGS).update(row).eq('id', id) : await supabase.from(READINGS).insert({ company_id: companyId, ...row })
  if (error) throw friendly(error)
}

export async function deleteMeterReading(id) {
  const { error } = await supabase.from(READINGS).delete().eq('id', id)
  if (error) throw friendly(error)
}

/** A company's tank dipping records, oldest first; [] before the migration. */
export async function listDipRecords(companyId) {
  const { data, error } = await supabase.from(DIPS).select('*').eq('company_id', companyId).order('dip_date').order('created_at')
  if (error) {
    if (missing(error)) return []
    throw friendly(error)
  }
  return (data || []).map((d) => ({ ...d, at: d.created_at, by: d.dipped_by, height_cm: Number(d.height_cm), litres: d.litres == null ? null : Number(d.litres) }))
}

export async function saveDipRecord(companyId, { id, tank_id, dip_date, height_cm, litres, dipped_by, note }) {
  if (!tank_id) throw new Error('Choose the tank.')
  if (!dip_date) throw new Error('Give the date.')
  const h = n(height_cm)
  if (h == null || !Number.isFinite(h) || h < 0) throw new Error('Give the dip height (cm).')
  const l = n(litres)
  if (l != null && (!Number.isFinite(l) || l < 0)) throw new Error('The litres are not a number.')
  const row = { tank_id, dip_date, height_cm: h, litres: l, dipped_by: text(dipped_by), note: text(note) }
  const { error } = id ? await supabase.from(DIPS).update(row).eq('id', id) : await supabase.from(DIPS).insert({ company_id: companyId, ...row })
  if (error) throw friendly(error)
}

export async function deleteDipRecord(id) {
  const { error } = await supabase.from(DIPS).delete().eq('id', id)
  if (error) throw friendly(error)
}

const order = (a, b) => (a.reading_date === b.reading_date ? String(a.at || '').localeCompare(String(b.at || '')) : a.reading_date < b.reading_date ? -1 : 1)

/**
 * One machine's month: the reading of each day (the last of the day), the
 * reading of the 1st day of the month, the latest reading of the month and
 * the usage = latest − 1st day.
 * When there is no reading on the 1st, the month starts from the last reading
 * before the month; failing that, from the first reading of the month
 * (`start.from` says which).
 */
export function meterMonth(readings, month) {
  const list = readings.filter((r) => r.reading != null && r.reading !== '' && Number.isFinite(Number(r.reading))).sort(order)
  const inMonth = list.filter((r) => r.reading_date.startsWith(month))
  const days = new Map() // day number → last reading of the day
  for (const r of inMonth) days.set(Number(r.reading_date.slice(8, 10)), r)
  const first = `${month}-01`
  let start = null
  const onFirst = inMonth.filter((r) => r.reading_date === first)
  if (onFirst.length) start = { ...onFirst[0], from: 'first' }
  else {
    const before = list.filter((r) => r.reading_date < first)
    if (before.length) start = { ...before[before.length - 1], from: 'before' }
    else if (inMonth.length) start = { ...inMonth[0], from: 'month' }
  }
  const latest = inMonth.length ? inMonth[inMonth.length - 1] : null
  const usage = start && latest ? Math.round((Number(latest.reading) - Number(start.reading)) * 10) / 10 : null
  return { days, start, latest, usage, count: inMonth.length }
}

/**
 * Litres in a tank at a dip height: from the tank's chart (the row of that
 * height, or in between the rows round it), else worked out from the tank's
 * size. Null when unknown.
 */
export function chartLitres(tank, h, tankLitres) {
  h = Number(h)
  if (!tank || !Number.isFinite(h)) return null
  const rows = (tank.chart || []).filter((r) => r.v != null && Number.isFinite(Number(r.h))).map((r) => ({ h: Number(r.h), v: Number(r.v) })).sort((a, b) => a.h - b.h)
  const same = rows.find((r) => r.h === h)
  if (same) return same.v
  const lo = [...rows].reverse().find((r) => r.h < h)
  const hi = rows.find((r) => r.h > h)
  if (lo && hi) return Math.round(lo.v + ((hi.v - lo.v) * (h - lo.h)) / (hi.h - lo.h))
  const v = tankLitres(tank.length_cm, tank.diameter_cm, h)
  return v == null ? null : Math.round(v)
}

/** Litres of a dipping record: as recorded, else from the tank's chart (see chartLitres). */
export function dipLitres(dip, tank, tankLitres) {
  if (dip.litres != null && dip.litres !== '') return Number(dip.litres)
  return chartLitres(tank, dip.height_cm, tankLitres)
}

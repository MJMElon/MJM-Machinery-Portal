// Machinery Manage → Machinery Record: each machine's SMU / meter readings
// and the diesel tanks' dipping records.
//
// Where the readings come from is not connected yet: the lists below are
// where the source is plugged in. A meter reading is
//   { machine_id, reading_date: 'YYYY-MM-DD', reading: number, at?: ISO time, source?, note? }
// and a dipping record { tank_id, dip_date, height_cm, litres, at?, by?, note? }.

/** A company's meter readings (SMU / hour meter / km), oldest first. */
export async function listMeterReadings(/* companyId */) {
  return []
}

/** A company's tank dipping records, oldest first. */
export async function listDipRecords(/* companyId */) {
  return []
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
 * Litres of a dipping record: as recorded, else from the tank's chart (the row
 * of that height), else worked out from the tank's size. Null when unknown.
 */
export function dipLitres(dip, tank, tankLitres) {
  if (dip.litres != null && dip.litres !== '') return Number(dip.litres)
  const h = Number(dip.height_cm)
  if (!Number.isFinite(h)) return null
  const row = (tank?.chart || []).find((r) => Number(r.h) === h && r.v != null)
  if (row) return Number(row.v)
  const v = tank ? tankLitres(tank.length_cm, tank.diameter_cm, h) : null
  return v == null ? null : Math.round(v)
}

// The rate a piece of work is paid at, read from the machine's OWN piece rates (Machinery Piece
// Rate), not the figure the record carried when it was saved: a rate set or corrected later
// reaches the payroll and the claim forms. A locked month keeps the figures it was locked with.
//   * a piece rate of the machine: its price now
//   * Kerja jam (hour work): the machine's hourly rate; none set, its own piece rate in hours
//     (e.g. "All Other Works · Kerja lain-lain · jam")
//   * anything else: what the record carried
// buildAutoRows in ClaimForm.jsx and AllClaims.jsx both read this. Change one, change the other.
import { HOURLY_RATE_NAME } from '../db/models.js'
import { isHourUnit } from './dashboard.js'

/** The hour rate of a machine: its hourly rate, else its active piece rate counted in hours. */
export function hourRateOf(machine, machineRates = []) {
  const set = Number(machine?.hourlyRate)
  if (set > 0) return set
  const hours = (machineRates || []).filter((r) => r.active !== false && isHourUnit(r.unit) && Number(r.price) > 0)
  if (!hours.length) return 0
  const pick = hours.find((r) => /lain|other|kerja jam/i.test(`${r.name} ${r.nameMs || ''}`)) || hours[0]
  return Number(pick.price) || 0
}

/** Lookups for liveRate: { machineById, rateById, ratesByMachine } from the machines and piece rates. */
export function rateBook(machines = [], rates = []) {
  const machineById = new Map((machines || []).map((m) => [m.id, m]))
  const rateById = new Map((rates || []).map((r) => [r.id, r]))
  const ratesByMachine = new Map()
  for (const r of rates || []) {
    if (!ratesByMachine.has(r.machineId)) ratesByMachine.set(r.machineId, [])
    ratesByMachine.get(r.machineId).push(r)
  }
  return { machineById, rateById, ratesByMachine }
}

export const isKerjaJam = (t) => !t.pieceRateId && String(t.pieceRateName || '').trim().toLowerCase() === HOURLY_RATE_NAME.toLowerCase()

/** The rate of one record now (see the top of this file). */
export function liveRate(t, book) {
  if (!book) return Number(t.unitPrice) || 0
  if (t.pieceRateId && book.rateById.has(t.pieceRateId)) return Number(book.rateById.get(t.pieceRateId).price) || 0
  if (isKerjaJam(t)) {
    const r = hourRateOf(book.machineById.get(t.machineId), book.ratesByMachine.get(t.machineId))
    return r > 0 ? r : Number(t.unitPrice) || 0
  }
  return Number(t.unitPrice) || 0
}

/** The amount of one record at its live rate (2 dp). */
export const liveAmount = (t, book) => {
  const q = Number(t.quantity)
  return Number.isFinite(q) ? Math.round(q * liveRate(t, book) * 100) / 100 : 0
}

/** The unit of one record now: its piece rate's own unit (trip, polibeg …), else what it carried. */
export function liveUnit(t, book) {
  const r = book && t.pieceRateId ? book.rateById.get(t.pieceRateId) : null
  return String(r?.unit || t.unit || '').trim()
}

/**
 * The location of a record's area, without the plot / block (claim forms and payroll):
 *   "UNN 1 · U7" → "UNN 1",  "UNE · UNE 1 · -" → "UNE 1",  "BNN" → "BNN"
 * The same work at one location is one row, whatever the plot.
 */
export function areaLocation(areaName) {
  const parts = String(areaName || '').split('·').map((x) => x.trim()).filter(Boolean)
  if (parts.length > 1) parts.pop() // the plot / block
  return parts[parts.length - 1] || ''
}

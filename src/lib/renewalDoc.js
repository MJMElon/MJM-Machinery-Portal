// Reads what it can from a renewal document (insurance policy / cover note, road tax or
// Puspakom slip; PDF or photo) to pre-fill the renewal window. Everything found is a DRAFT the
// person checks before saving; nothing found = nothing filled.
import { readReceiptText } from './ocr.js'

const num = (s) => {
  const n = Number(String(s).replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}
const MONTHS = { jan: 1, feb: 2, mar: 3, mac: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, ogo: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, dis: 12 }
// 31/12/2026, 31-12-26, 31 Dec 2026, 31 December 2026
const DATE = String.raw`(\d{1,2})\s*[\/\-. ]\s*(\d{1,2}|[A-Za-z]{3,9})\s*[\/\-. ,]\s*(\d{4}|\d{2})`
function iso(d, m, y) {
  const mm = /^\d+$/.test(m) ? Number(m) : MONTHS[m.slice(0, 3).toLowerCase()]
  const yy = y.length === 2 ? 2000 + Number(y) : Number(y)
  const dd = Number(d)
  if (!mm || mm > 12 || dd < 1 || dd > 31 || yy < 2000 || yy > 2100) return ''
  return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
}

/** The fields found in the text: { ref_no, last_date, months, insured_amount, premium, insurer_id }. */
export function parseRenewalText(text, insurers = []) {
  const t = String(text || '').replace(/[ \t]+/g, ' ')
  const out = {}
  const ref = t.match(/(?:policy|cover\s*note|certificate|e-?cover|polisi|sijil)\s*(?:no\.?|number|num\.?|#)?\s*[:\-]?\s*([A-Z0-9][A-Z0-9\/\-]{5,30})/i)
  if (ref && /\d/.test(ref[1])) out.ref_no = ref[1]
  // period of cover: two dates with "to" between them
  const period = t.match(new RegExp(`${DATE}\\s*(?:to|until|till|hingga|sehingga|[-–—])\\s*${DATE}`, 'i'))
  if (period) {
    const from = iso(period[1], period[2], period[3])
    const to = iso(period[4], period[5], period[6])
    if (from && to && to > from) {
      out.last_date = from
      const a = new Date(from)
      const b = new Date(to)
      const months = Math.round((b - a) / (86400000 * 30.44))
      if (months >= 1 && months <= 60) out.months = months
    }
  }
  const sum = t.match(/(?:sum\s*insured|jumlah\s*(?:di)?insuran(?:s)?|insured\s*value|agreed\s*value)[^\d\n]{0,30}([\d,]+(?:\.\d{2})?)/i)
  if (sum && num(sum[1]) >= 100) out.insured_amount = num(sum[1])
  const prem =
    t.match(/(?:total\s*(?:amount\s*)?payable|total\s*premium|amount\s*payable|jumlah\s*(?:perlu\s*)?(?:di)?bayar)[^\d\n]{0,30}([\d,]+\.\d{2})/i) ||
    t.match(/(?:gross\s*premium|premium)[^\d\n]{0,30}([\d,]+\.\d{2})/i)
  if (prem && num(prem[1]) > 0) out.premium = num(prem[1])
  const low = t.toLowerCase()
  // the insurance company: the one of the list whose name (or its first two words) is in the document
  const hit = insurers.find((i) => {
    const name = String(i.name || '').toLowerCase().trim()
    const short = name.split(/\s+/).slice(0, 2).join(' ')
    return name && (low.includes(name) || (short.length >= 5 && low.includes(short)))
  })
  if (hit) out.insurer_id = hit.id
  return out
}

/** Reads the file and returns the fields found ({} when nothing could be read). */
export async function readRenewalDoc(file, insurers) {
  const text = await readReceiptText(file)
  return parseRenewalText(text, insurers)
}

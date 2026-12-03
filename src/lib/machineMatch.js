// Which machine a photo shows, from the words read on it (see readPhotoWords):
// a vehicle by its number plate, a machine without a plate by its code label
// (e.g. FT15, GS09). Also prints the code labels for machines without a plate.
import { machineNo } from './cmms.js'

// Letters and digits a reader easily mixes up are treated as the same.
const SAME = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6' }
const canon = (s) =>
  String(s || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/[OQDILZSBG]/g, (c) => SAME[c])
const plain = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '')

/** True when a and b differ by one character (changed, added or left out). */
function oneOff(a, b) {
  if (a === b) return false
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1)
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}

/**
 * The plate / code a machine can be recognised by: its registration no., its
 * code, and each part of them ("QTW6924(FT15)" → QTW6924, FT15). Only parts
 * with at least 3 characters and a digit count (not brand words like HOLLAND).
 */
export function keysOf(m) {
  const keys = new Set()
  for (const v of [m.reg_no, m.name, m.short_code]) {
    if (!v) continue
    const whole = plain(v)
    const parts = String(v).toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
    for (const k of [whole, ...parts]) if (k.length >= 3 && /\d/.test(k) && /[A-Z]/.test(k)) keys.add(k)
    // A plate's number with its last letter ("QM4601B" → 4601B): two-line plates put the
    // first letters on a line of their own, which is often not read. Only when it ends in a letter.
    for (const k of parts) {
      const tail = k.match(/^[A-Z]{1,3}(\d{2,4}[A-Z])$/)
      if (tail) keys.add(tail[1])
    }
  }
  return [...keys]
}

/**
 * Machines whose plate or code appears among the words read on a photo. A
 * plate is often read as two words ("QTW 6924"), so neighbouring words are
 * joined too. Returns { machines, read } — read = the words that looked like a
 * plate or code (to show the recorder when nothing matches).
 */
export function machinesOnPhoto(lines, machines) {
  const seen = new Set()
  const read = new Set()
  for (const line of lines) {
    const words = line.map(plain).filter(Boolean)
    for (let i = 0; i < words.length; i++) {
      for (let n = 1; n <= 3 && i + n <= words.length; n++) {
        const joined = words.slice(i, i + n).join('')
        if (joined.length < 3 || joined.length > 14) continue
        seen.add(canon(joined))
        if (n <= 2 && joined.length >= 4 && /\d/.test(joined) && /[A-Z]/.test(joined)) read.add(joined)
      }
    }
  }
  const hits = machines.filter((m) => keysOf(m).some((k) => seen.has(canon(k))))
  if (hits.length) return { machines: hits, read: [...read].slice(0, 4), close: false }
  // Nothing exact: one character read wrong (or one too many / too few) on a plate
  // or code of 5+ characters still points at it. The recorder confirms it.
  const near = machines.filter((m) => keysOf(m).some((k) => k.length >= 5 && [...seen].some((r) => r.length >= 5 && oneOff(canon(k), r))))
  if (near.length) return { machines: near, read: [...read].slice(0, 4), close: true }
  // No plate or code: the model on the machine's decal ("PC" over "130" on a
  // Komatsu excavator → PC130). Several machines of the company can share a
  // model; the recorder then picks one.
  // The letters are often not read (yellow italic "PC"); then the number with
  // the brand read on the photo (KOMATSU) does too.
  const pairs = modelPairs(lines)
  const words = lines.flat().map(plain).filter(Boolean)
  const numbers = new Set(words.map(digitsOf).filter(Boolean))
  const brandOn = (m) => {
    const b = plain(m.brand)
    return b.length >= 4 && words.some((w) => w.length >= 4 && (w === b || distance(w, b) <= (b.length >= 6 ? 2 : 1)))
  }
  const byModel = (exact) =>
    machines.filter((m) => {
      const mk = modelKey(m)
      if (!mk) return false
      const same = (n) => (exact ? n === mk.number : mk.number.length >= 3 && oneOff(mk.number, n))
      return pairs.some(([p, n]) => p === mk.prefix && same(n)) || (brandOn(m) && [...numbers].some(same))
    })
  const model = byModel(true)
  if (model.length) return { machines: model, read: [...read].slice(0, 4), close: false, byModel: true }
  const modelNear = byModel(false)
  if (modelNear.length) return { machines: modelNear, read: [...read].slice(0, 4), close: true, byModel: true }
  // Only the decal's number ("130"), nothing else: a weak hint — the caller
  // uses it only when the photo is no meter (a meter can show 130 too).
  const numberOnly = machines.filter((m) => {
    const mk = modelKey(m)
    return mk && mk.number.length >= 3 && numbers.has(mk.number)
  })
  return { machines: numberOnly, read: [...read].slice(0, 4), close: numberOnly.length > 0, byModel: numberOnly.length > 0, numberOnly: numberOnly.length > 0 }
}

/** Edit distance (letters changed, added or left out). */
function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}

// Digits a reader mixes up with letters, for the number part of a model.
const DIGIT = { O: '0', Q: '0', D: '0', I: '1', L: '1', J: '1', Z: '2', S: '5', B: '8', G: '6' }
const digitsOf = (s) => (/^[0-9OQDILJZSBG]{2,4}$/.test(s) && /\d/.test(s) ? s.replace(/[A-Z]/g, (c) => DIGIT[c]) : null)

/**
 * The model a machine shows on its decal: letters then a number, from the
 * first part of its model ("PC130-10M0" → PC + 130, "PC55MR-3" → PC + 55).
 * Null for models without that shape (TT4.90, HILUX).
 */
export function modelKey(m) {
  const first = String(m?.model || '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)[0] || ''
  const k = first.match(/^([A-Z]{1,4})(\d{2,4})[A-Z]{0,3}$/)
  return k ? { prefix: k[1], number: k[2] } : null
}

/**
 * [letters, number] pairs read on a photo: one word ("PC130") or the letters
 * with a number among the next 3 words, also on the next lines (decals put
 * "PC" above "130").
 */
function modelPairs(lines) {
  const words = lines.flat().map(plain).filter(Boolean)
  const pairs = []
  words.forEach((w, i) => {
    const one = w.match(/^([A-Z]{1,4})(\d{2,4})[A-Z]{0,3}$/)
    if (one) pairs.push([one[1], one[2]])
    if (!/^[A-Z]{1,4}$/.test(w)) return
    for (const next of words.slice(i + 1, i + 4)) {
      const n = digitsOf(next)
      if (n) pairs.push([w, n])
    }
  })
  return pairs
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** The code printed big on a machine's label: "QTW6924(FT15)" → FT15, else the code itself. */
export function labelCode(m) {
  const inBrackets = String(m.name || '').match(/\(([^)]+)\)/)
  return (inBrackets ? inBrackets[1] : m.name || machineNo(m)).trim()
}

/**
 * Prints code labels on A4 (2 across), to stick next to each machine's fuel
 * filler: the code very big, then the plate (if any), type and company. Opens
 * the browser's print window.
 */
export function printMachineLabels(machines, companyName) {
  const w = window.open('', '_blank')
  if (!w) throw new Error('The browser blocked the print window. Allow pop-ups for this site and try again.')
  const labels = machines.map((m) => {
    const code = labelCode(m)
    const plate = m.reg_no && plain(m.reg_no) !== plain(code) && !plain(m.reg_no).includes(plain(code)) ? m.reg_no : m.reg_no && plain(m.reg_no) !== plain(code) ? String(m.reg_no).replace(/\([^)]*\)/, '').trim() : ''
    return `<div class="label"><div class="code">${esc(code)}</div>${plate ? `<div class="plate">${esc(plate)}</div>` : ''}<div class="small">${esc([m.machine_type, m.brand].filter(Boolean).join(' · '))}</div><div class="small">${esc(companyName)} · ${esc(machineNo(m))}</div></div>`
  })
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Machine labels</title><style>
    @page { size: A4; margin: 10mm; }
    body { margin: 0; font-family: Arial, Helvetica, sans-serif; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6mm; }
    .label { border: 1px dashed #94a3b8; border-radius: 3mm; padding: 5mm 4mm; text-align: center; break-inside: avoid; }
    .code { font-size: 54pt; font-weight: 900; letter-spacing: 2pt; line-height: 1.05; word-break: break-word; }
    .plate { font-size: 16pt; font-weight: 700; margin-top: 1mm; }
    .small { font-size: 9pt; color: #475569; margin-top: 1mm; }
  </style></head><body><div class="grid">${labels.join('')}</div>
  <script>window.onload = () => setTimeout(() => window.print(), 300)<\/script></body></html>`)
  w.document.close()
}

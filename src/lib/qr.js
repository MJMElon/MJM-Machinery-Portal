// Machine QR codes: the label printed from a machine's page in Machinery
// Profile, read by the camera of Worker CMMS → Diesel Usage Record.
// A label holds "MJM-MACHINE:<machine id>". Older stickers that hold the
// machine's code, its running number (M0029) or its plate are matched too.
import { machineNo } from './cmms.js'

export const qrTextOf = (machine) => `MJM-MACHINE:${machine.id}`

let jsQR = null
/** QR text in an ImageData (camera frame), or null. The reader is loaded the first time. */
export async function readQr(imageData) {
  if (!jsQR) jsQR = (await import('jsqr')).default
  const hit = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'attemptBoth' })
  return hit?.data ? String(hit.data).trim() : null
}

/** QR text in a canvas or image, scaled down to at most `max` px first (faster, and enough for a label). */
export async function readQrFrom(source, max = 960) {
  const w0 = source.videoWidth || source.width
  const h0 = source.videoHeight || source.height
  if (!w0 || !h0) return null
  const scale = Math.min(1, max / Math.max(w0, h0))
  const c = document.createElement('canvas')
  c.width = Math.round(w0 * scale)
  c.height = Math.round(h0 * scale)
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(source, 0, 0, c.width, c.height)
  return readQr(ctx.getImageData(0, 0, c.width, c.height))
}

const plain = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** The machine a QR text points at, among `machines` (one company's), or null. */
export function machineOfQr(text, machines) {
  if (!text) return null
  const id = text.match(UUID)?.[0]?.toLowerCase()
  if (id) return machines.find((m) => m.id === id) || null
  const key = plain(text)
  if (!key) return null
  return machines.find((m) => [machineNo(m), m.name, m.reg_no].some((v) => v && plain(v) === key)) || null
}

let qrGen = null
/** SVG markup of a QR code for `text` (for the printed machine label). */
export async function qrSvg(text, cell = 6) {
  if (!qrGen) qrGen = (await import('qrcode-generator')).default
  const q = qrGen(0, 'M')
  q.addData(text)
  q.make()
  return q.createSvgTag({ cellSize: cell, margin: cell * 2, scalable: true })
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/**
 * Prints QR labels (one per machine) on A4: 3 across, each with the QR code,
 * the plate / code and the machine number, to stick on the machine.
 * `companyName` goes on every label. Opens the browser's print window.
 */
export async function printQrLabels(machines, companyName) {
  const w = window.open('', '_blank')
  if (!w) throw new Error('The browser blocked the print window. Allow pop-ups for this site and try again.')
  const labels = []
  for (const m of machines) {
    const svg = await qrSvg(qrTextOf(m))
    const plate = m.reg_no && m.reg_no.trim().toUpperCase() !== String(m.name).trim().toUpperCase() ? m.reg_no : ''
    labels.push(`<div class="label"><div class="qr">${svg}</div><div class="big">${esc(plate || m.name)}</div>${plate ? `<div>${esc(m.name)}</div>` : ''}<div class="small">${esc(machineNo(m))}${m.machine_type ? ' · ' + esc(m.machine_type) : ''}</div><div class="small">${esc(companyName)}</div></div>`)
  }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Machine QR labels</title><style>
    @page { size: A4; margin: 10mm; }
    body { margin: 0; font-family: Arial, Helvetica, sans-serif; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6mm; }
    .label { border: 1px dashed #94a3b8; border-radius: 3mm; padding: 4mm; text-align: center; break-inside: avoid; }
    .qr svg { width: 42mm; height: 42mm; }
    .big { font-size: 16pt; font-weight: 800; margin-top: 1mm; word-break: break-word; }
    .small { font-size: 9pt; color: #475569; }
  </style></head><body><div class="grid">${labels.join('')}</div>
  <script>window.onload = () => setTimeout(() => window.print(), 300)<\/script></body></html>`)
  w.document.close()
}

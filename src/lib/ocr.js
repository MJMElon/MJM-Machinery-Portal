// Receipt scanning in the browser (no server): Tesseract.js is loaded from a CDN
// the first time it is needed, the photo is read, and a few fields are picked
// out of the text with simple rules for Malaysian fuel receipts. The result is
// a DRAFT the person checks and corrects before saving.

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'
const PDFJS_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js'
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js'
// Subresource Integrity: the browser refuses the file if the CDN ever serves something else
// (hashes of the exact files in the npm packages; change them together with the version)
const SRI = {
  [TESSERACT_URL]: 'sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F',
  [PDFJS_URL]: 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e',
}

export function loadScript(src, ready) {
  if (ready()) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = src
    s.async = true
    if (SRI[src]) {
      s.integrity = SRI[src]
      s.crossOrigin = 'anonymous'
    }
    s.onload = () => (ready() ? resolve() : reject(new Error('Script did not load: ' + src)))
    s.onerror = () => reject(new Error('Could not load the reader (no internet?).'))
    document.head.appendChild(s)
  })
}

let pdfLoading = null
export async function loadPdfJs() {
  if (!pdfLoading) pdfLoading = loadScript(PDFJS_URL, () => Boolean(window.pdfjsLib)).then(() => {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER
    return window.pdfjsLib
  })
  return pdfLoading
}

/**
 * A PDF receipt: use its own text when it has one (e-receipts from the fuel
 * apps do), otherwise draw the first page and read it like a photo.
 * Returns { text, canvas } — canvas only when the text layer was empty.
 */
// The printed part of a page only: the white margins around it cut away (a
// Setel e-receipt is a full A4 page with the receipt at the top), with a
// little white kept around. A blank page stays as it is.
function trimWhite(c, pad = 24) {
  const ctx = c.getContext('2d')
  const { width: w, height: h } = c
  const d = ctx.getImageData(0, 0, w, h).data
  // light grey page frames do not count, text and lines do
  const ink = (i) => d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200
  let top = -1, bottom = -1, left = w, right = -1
  for (let y = 0; y < h; y++) {
    let rowInk = false
    for (let x = 0; x < w; x++) {
      if (ink((y * w + x) * 4)) {
        rowInk = true
        if (x < left) left = x
        if (x > right) right = x
      }
    }
    if (rowInk) {
      if (top < 0) top = y
      bottom = y
    }
  }
  if (top < 0) return c
  const x0 = Math.max(0, left - pad), y0 = Math.max(0, top - pad)
  const cw = Math.min(w, right + pad + 1) - x0, ch = Math.min(h, bottom + pad + 1) - y0
  if (cw >= w * 0.98 && ch >= h * 0.98) return c
  const out = document.createElement('canvas')
  out.width = cw
  out.height = ch
  out.getContext('2d').drawImage(c, x0, y0, cw, ch, 0, 0, cw, ch)
  return out
}

/** The pages of a PDF (Blob / File) as JPEG data URLs, for printing (at most maxPages). */
export async function pdfPagesToImages(blob, maxPages = 3, scale = 2) {
  const pdfjs = await loadPdfJs()
  const doc = await pdfjs.getDocument({ data: await blob.arrayBuffer(), isEvalSupported: false }).promise
  const out = []
  for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
    const page = await doc.getPage(n)
    const vp = page.getViewport({ scale })
    const c = document.createElement('canvas')
    c.width = Math.ceil(vp.width)
    c.height = Math.ceil(vp.height)
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
    await page.render({ canvasContext: ctx, viewport: vp }).promise
    out.push(trimWhite(c).toDataURL('image/jpeg', 0.88))
  }
  return out
}

async function pdfToTextOrCanvas(file) {
  const pdfjs = await loadPdfJs()
  // isEvalSupported: false = a PDF with a crafted font cannot run code (CVE-2024-4367)
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise
  const page = await doc.getPage(1)
  const content = await page.getTextContent()
  // Group text items into lines by their vertical position. pdf.js often
  // hands one word over in several pieces (Setel: "9f66e18f-b104-…" comes
  // as "9", "f", "66"…), so pieces that touch are joined without a space;
  // a space goes in only where there is a visible gap.
  const rows = new Map()
  for (const it of content.items) {
    if (!it.str) continue
    const y = Math.round(it.transform[5] / 3)
    if (!rows.has(y)) rows.set(y, [])
    const size = Math.hypot(it.transform[0], it.transform[1]) || it.height || 10
    rows.get(y).push({ x: it.transform[4], w: it.width || 0, size, s: it.str })
  }
  const text = [...rows.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, items]) => {
      items.sort((a, b) => a.x - b.x)
      let line = ''
      let end = null
      for (const i of items) {
        if (end != null && i.x - end > i.size * 0.2 && !/\s$/.test(line) && !/^\s/.test(i.s)) line += ' '
        line += i.s
        end = i.x + i.w
      }
      return line.replace(/\s+/g, ' ').trim()
    })
    .filter(Boolean)
    .join('\n')
  if (text.replace(/\s/g, '').length >= 20) return { text }
  const viewport = page.getViewport({ scale: 2 })
  const canvas = document.createElement('canvas')
  canvas.width = viewport.width
  canvas.height = viewport.height
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
  return { text: '', canvas }
}

let loading = null
function loadTesseract() {
  if (!loading) loading = loadScript(TESSERACT_URL, () => Boolean(window.Tesseract)).then(() => window.Tesseract)
  return loading
}

let worker = null
async function getWorker() {
  const T = await loadTesseract()
  if (!worker) worker = await T.createWorker('eng')
  return worker
}

// Receipts photographed on a phone read much better after a clean-up:
// upscale small shots, drop colour, stretch the contrast.
async function prepare(file) {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(2.5, Math.max(1, 1800 / Math.max(bmp.width, bmp.height)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale)
  canvas.height = Math.round(bmp.height * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const d = img.data
  let min = 255
  let max = 0
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    d[i] = d[i + 1] = d[i + 2] = g
    if (g < min) min = g
    if (g > max) max = g
  }
  const range = Math.max(1, max - min)
  for (let i = 0; i < d.length; i += 4) {
    const g = ((d[i] - min) / range) * 255
    d[i] = d[i + 1] = d[i + 2] = g
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}

// A receipt photographed on a table (marble, wood, a pattern): the reader
// mixes the background into the text. So: (1) cut out the receipt — the
// light strip whose columns are mostly bright, then the rows where it is
// lighter than the table beside it; (2) enlarge it; (3) turn it into black
// and white against the light around each spot (adaptive threshold), which
// also clears shadows. Falls back to the whole photo when no strip is found.
export async function cleanReceipt(file) {
  const bmp = await createImageBitmap(file)
  // work on a small grey copy to find the receipt
  const sm = Math.min(1, 900 / Math.max(bmp.width, bmp.height))
  const w = Math.max(1, Math.round(bmp.width * sm))
  const h = Math.max(1, Math.round(bmp.height * sm))
  const c0 = document.createElement('canvas')
  c0.width = w
  c0.height = h
  const x0c = c0.getContext('2d', { willReadFrequently: true })
  x0c.drawImage(bmp, 0, 0, w, h)
  const d0 = x0c.getImageData(0, 0, w, h).data
  const g = new Float32Array(w * h)
  const hist = new Uint32Array(256)
  for (let i = 0, p = 0; i < g.length; i++, p += 4) {
    g[i] = 0.299 * d0[p] + 0.587 * d0[p + 1] + 0.114 * d0[p + 2]
    hist[g[i] | 0]++
  }
  let acc = 0
  let p75 = 255
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc >= g.length * 0.75) {
      p75 = v
      break
    }
  }
  // the longest run of indexes where ok(i) holds; gaps up to `gap` long do not break it
  const longest = (n, ok, gap = 0) => {
    let best = [0, n - 1, 0]
    let start = -1
    let last = -1
    for (let i = 0; i <= n; i++) {
      if (i < n && ok(i)) {
        if (start < 0) start = i
        last = i
      } else if (start >= 0 && (i === n || i - last > gap)) {
        if (last - start + 1 > best[2]) best = [start, last, last - start + 1]
        start = -1
      }
    }
    return best[2] ? best : null
  }
  let cx0 = 0
  let cx1 = w - 1
  let cy0 = 0
  let cy1 = h - 1
  const colBright = (x) => {
    let n = 0
    for (let y = 0; y < h; y++) if (g[y * w + x] > p75) n++
    return n / h > 0.3 // shadows on the receipt: not every column is bright all the way
  }
  const cols = longest(w, colBright, Math.round(w * 0.03))
  if (cols && cols[2] > w * 0.15 && cols[2] < w * 0.97) {
    ;[cx0, cx1] = cols
    const rowOk = (y) => {
      let a = 0
      let b = 0
      let nb = 0
      for (let x = cx0; x <= cx1; x++) a += g[y * w + x]
      for (let x = 0; x < w; x++) if (x < cx0 - 5 || x > cx1 + 5) (b += g[y * w + x]), nb++
      return !nb || a / (cx1 - cx0 + 1) > b / nb + 15
    }
    const rows = longest(h, rowOk, Math.round(h * 0.07)) // black title bars on the receipt do not end it
    if (rows && rows[2] > h * 0.2) [cy0, cy1] = rows
  }
  // crop on the full photo, enlarged (long side about 2400 px, at most 3×)
  const sx = cx0 / sm
  const sy = cy0 / sm
  const sw = (cx1 - cx0 + 1) / sm
  const sh = (cy1 - cy0 + 1) / sm
  const scale = Math.min(3, Math.max(1, 2400 / Math.max(sw, sh)))
  const W = Math.round(sw * scale)
  const H = Math.round(sh * scale)
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, W, H)
  const img = ctx.getImageData(0, 0, W, H)
  const d = img.data
  const G = new Float32Array(W * H)
  for (let i = 0, p = 0; i < G.length; i++, p += 4) G[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]
  // integral image → mean of the box around each pixel
  const I = new Float64Array((W + 1) * (H + 1))
  for (let y = 1; y <= H; y++) {
    let row = 0
    for (let x = 1; x <= W; x++) {
      row += G[(y - 1) * W + (x - 1)]
      I[y * (W + 1) + x] = I[(y - 1) * (W + 1) + x] + row
    }
  }
  const r = Math.max(8, Math.round(Math.min(W, H) / 60))
  for (let y = 0; y < H; y++) {
    const ya = Math.max(0, y - r)
    const yb = Math.min(H, y + r + 1)
    for (let x = 0; x < W; x++) {
      const xa = Math.max(0, x - r)
      const xb = Math.min(W, x + r + 1)
      const sum = I[yb * (W + 1) + xb] - I[ya * (W + 1) + xb] - I[yb * (W + 1) + xa] + I[ya * (W + 1) + xa]
      const mean = sum / ((yb - ya) * (xb - xa))
      const v = G[y * W + x] < mean - 10 ? 0 : 255
      const p = (y * W + x) * 4
      d[p] = d[p + 1] = d[p + 2] = v
    }
  }
  ctx.putImageData(img, 0, 0)
  return c
}

// ---- words on a photo (number plates, machine code labels) ---------------------
// A reader for capital letters and digits that looks for text anywhere in the
// picture. Malaysian plates are white on black and labels black on white, so the
// photo is read as it is and once more with dark and light swapped.
let wordWorker = null
async function getWordWorker() {
  const T = await loadTesseract()
  if (!wordWorker) {
    wordWorker = await T.createWorker('eng')
    await wordWorker.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-', tessedit_pageseg_mode: '11' })
  }
  return wordWorker
}

// A number plate is a small dark box with light letters: found like the meter's
// window and read on its own as one line (a whole photo is too big for it).
// Two-line plates (QM over 4601 B): the line above is read together, as a block.
let blockWorker = null
async function getBlockWorker() {
  const T = await loadTesseract()
  if (!blockWorker) {
    blockWorker = await T.createWorker('eng')
    await blockWorker.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ', tessedit_pageseg_mode: '6' })
  }
  return blockWorker
}

let lineWorker = null
async function getLineWorker() {
  const T = await loadTesseract()
  if (!lineWorker) {
    lineWorker = await T.createWorker('eng')
    await lineWorker.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ', tessedit_pageseg_mode: '7' })
  }
  return lineWorker
}

// Rows of light characters found anywhere in a photo: the white letters of a
// black number plate (also when the plate sits on a black bumper and is small).
// Each row is { x, y, w, h, count, size, tight } in the photo's pixels.
function lightTextRows(source, max = 1600, minCount = 4, limit = 6) {
  const sw = source.width, sh = source.height
  const scale = Math.min(1, max / Math.max(sw, sh))
  const w = Math.round(sw * scale), h = Math.round(sh * scale)
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(source, 0, 0, w, h)
  const d = ctx.getImageData(0, 0, w, h).data
  const g = new Uint8Array(w * h)
  for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
  // A pixel is "light" when it is clearly brighter than its neighbourhood (local mean over a window).
  const r = Math.max(6, Math.round(Math.min(w, h) / 60))
  const ii = new Float64Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; ii[(y + 1) * (w + 1) + x + 1] = ii[y * (w + 1) + x + 1] + row } }
  const mean = (x, y) => { const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(w, x + r + 1), y1 = Math.min(h, y + r + 1); return (ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1] - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0)) }
  const on = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = g[y * w + x]; if (v > 95 && v > mean(x, y) + 22) on[y * w + x] = 1 }
  // Character-like blobs
  const label = new Int32Array(w * h), blobs = [], stack = []
  let next = 0
  for (let s = 0; s < w * h; s++) {
    if (!on[s] || label[s]) continue
    next++; let x0 = w, x1 = 0, y0 = h, y1 = 0, n = 0
    stack.push(s); label[s] = next
    while (stack.length) { const p = stack.pop(); const x = p % w, y = (p - x) / w; n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
      for (const q of [p - 1, p + 1, p - w, p + w]) if (q >= 0 && q < w * h && on[q] && !label[q] && Math.abs((q % w) - x) <= 1) { label[q] = next; stack.push(q) } }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1
    if (bh < 7 || bh > h * 0.15 || bw > bh * 1.2 || bw < bh * 0.08 || n < bh * 1.2) continue
    blobs.push({ x0, x1, y0, y1, bw, bh, cy: (y0 + y1) / 2 })
  }
  // Rows: 4 or more blobs of about the same height, on one line, close together
  blobs.sort((a, b) => a.x0 - b.x0)
  const rows = [], used = new Set()
  for (let i = 0; i < blobs.length; i++) {
    if (used.has(i)) continue
    const row = [i]; let last = blobs[i]
    for (let j = i + 1; j < blobs.length; j++) {
      const b = blobs[j]
      if (b.x0 - last.x1 > last.bh * 1.6) { if (b.x0 - last.x1 > last.bh * 3) break; else continue }
      if (b.bh > last.bh * 0.7 && b.bh < last.bh * 1.4 && Math.abs(b.cy - last.cy) < last.bh * 0.35) { row.push(j); last = b }
    }
    if (row.length < minCount) continue
    row.forEach((k) => used.add(k))
    const bs = row.map((k) => blobs[k])
    const x0 = Math.min(...bs.map((b) => b.x0)), x1 = Math.max(...bs.map((b) => b.x1)), y0 = Math.min(...bs.map((b) => b.y0)), y1 = Math.max(...bs.map((b) => b.y1))
    const hh = y1 - y0 + 1
    rows.push({ x: (x0 - hh * 0.6) / scale, y: (y0 - hh * 0.35) / scale, w: (x1 - x0 + hh * 1.2) / scale, h: (hh * 1.7) / scale, count: row.length, size: hh,
      tight: { x: (x0 - hh * 0.2) / scale, y: (y0 - hh * 0.12) / scale, w: (x1 - x0 + hh * 0.4) / scale, h: (hh * 1.24) / scale } })
  }
  return rows.sort((a, b) => b.count - a.count).slice(0, limit)
}

/** A plate row cut out tight, letters about `height` px, dark on white, with a white margin (the reader needs it to see the last letter). */
function plateCanvas(source, box, height) {
  const k = height / box.h
  const pad = Math.round(height * 0.25)
  const t = document.createElement('canvas')
  t.width = Math.max(1, Math.round(box.w * k))
  t.height = Math.max(1, Math.round(box.h * k))
  const tx = t.getContext('2d', { willReadFrequently: true })
  tx.imageSmoothingQuality = 'high'
  tx.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, t.width, t.height)
  const img = tx.getImageData(0, 0, t.width, t.height)
  const d = img.data
  let min = 255
  let max = 0
  for (let i = 0; i < d.length; i += 4) {
    const v = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
    d[i] = v
    if (v < min) min = v
    if (v > max) max = v
  }
  for (let i = 0; i < d.length; i += 4) {
    const v = 255 - ((d[i] - min) / Math.max(1, max - min)) * 255
    d[i] = d[i + 1] = d[i + 2] = v
  }
  tx.putImageData(img, 0, 0)
  const c = document.createElement('canvas')
  c.width = t.width + pad * 2
  c.height = t.height + pad * 2
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(t, pad, pad)
  return c
}

/** The lines of words read on a photo (both ways round): [['QTW', '6924'], ['FT15'], …]. [] when nothing is read. */
export async function readPhotoWords(file) {
  try {
    // Dark boxes first (plates); each is read as one line of text.
    const plates = []
    try {
      const bmp = await createImageBitmap(file)
      const lw = await getLineWorker()
      const read = async (canvas) => {
        const { data } = await lw.recognize(canvas)
        const words = String(data?.text || '').trim().split(/\s+/).filter(Boolean)
        if (words.length) plates.push(words)
      }
      // Rows of white letters (a plate of 4 to 10 characters), each read at two sizes
      const bw = await getBlockWorker()
      const readBlock = async (canvas) => {
        const { data } = await bw.recognize(canvas)
        // All lines as one: "QM" + "4601 B" → QM 4601 B
        const words = String(data?.text || '').trim().split(/\s+/).filter(Boolean)
        if (words.length) plates.push(words)
      }
      for (const row of lightTextRows(bmp).filter((r) => r.count >= 4 && r.count <= 10).slice(0, 4)) {
        await read(plateCanvas(bmp, row.tight, 80))
        await read(plateCanvas(bmp, row.tight, 120))
        // The same row with the space above it (the first line of a two-line plate)
        const t = row.tight
        const up = t.h * 1.25
        await readBlock(plateCanvas(bmp, { x: t.x, y: Math.max(0, t.y - up), w: t.w, h: t.h + Math.min(up, t.y) }, 150))
      }
      // A plate as a dark box with light around it
      // A plate as a dark box with light around it; also read as a block, for a
      // model decal on a dark panel ("PC" over "130" on an excavator)
      for (const box of findMeterWindows(bmp).filter((b) => !b.wheels).slice(0, 4)) {
        await read(windowCanvas(bmp, box, { height: 90 }))
        await readBlock(plateCanvas(bmp, box, 120))
      }
    } catch {
      // no plate boxes: the whole photo below
    }
    // A plate was found (letters and digits, 5 to 9 long): no need to read the whole photo too (slow).
    const looksLikePlate = (words) => {
      const v = words.join('').toUpperCase().replace(/[^A-Z0-9]/g, '')
      // QTW6924, QM1275J, 4601B (the number line of a two-line plate)
      return v.length >= 5 && v.length <= 9 && (/^[A-Z]{1,3}\d{1,4}[A-Z]{0,2}$/.test(v) || /^\d{3,4}[A-Z]$/.test(v))
    }
    if (plates.some(looksLikePlate)) {
      console.info('[photo words]', plates.map((l) => l.join(' ')).join(' | '))
      return plates
    }
    // A model decal: a short number in big light figures ("130") with the letters
    // above it ("PC") — read as [letters…, number].
    try {
      const bmp = await createImageBitmap(file)
      const lw = await getLineWorker()
      let decal = false
      for (const row of lightTextRows(bmp, 1600, 3, 14).filter((r) => r.count <= 4)) {
        const t = row.tight
        const num = String((await lw.recognize(plateCanvas(bmp, t, 60))).data?.text || '').trim().replace(/\s+/g, '')
        if (!/^[0-9OIL]{2,4}$/.test(num) || !/\d/.test(num)) continue
        const up = t.h * 1.1
        const above = String((await lw.recognize(plateCanvas(bmp, { x: t.x - t.h * 0.3, y: Math.max(0, t.y - up), w: t.w + t.h * 0.3, h: Math.min(up, t.y) }, 60))).data?.text || '')
          .trim().split(/\s+/).filter(Boolean)
        plates.push([...above, num])
        if (above.some((w) => /^[A-Z]{1,4}$/.test(w))) decal = true
      }
      if (decal) {
        console.info('[photo words]', plates.map((l) => l.join(' ')).join(' | '))
        return plates
      }
    } catch {
      // the whole photo below
    }
    const canvas = await prepare(file)
    const negative = document.createElement('canvas')
    negative.width = canvas.width
    negative.height = canvas.height
    const nctx = negative.getContext('2d', { willReadFrequently: true })
    const img = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height)
    for (let i = 0; i < img.data.length; i += 4) img.data[i] = img.data[i + 1] = img.data[i + 2] = 255 - img.data[i]
    nctx.putImageData(img, 0, 0)
    const w = await getWordWorker()
    const lines = []
    for (const source of [canvas, negative]) {
      const { data } = await w.recognize(source)
      const found = (data?.lines || []).map((l) => (l.words || []).filter((x) => (x.confidence ?? 100) >= 40).map((x) => x.text))
      if (found.length) lines.push(...found)
      else lines.push(...String(data?.text || '').split('\n').map((l) => l.split(/\s+/)))
    }
    const out = [...plates, ...lines].map((l) => l.map((x) => String(x).trim()).filter(Boolean)).filter((l) => l.length)
    console.info('[photo words]', out.map((l) => l.join(' ')).join(' | '))
    return out
  } catch (e) {
    console.error('[photo words] failed', e)
    return []
  }
}

let lastReadWasOcr = false // the last readReceiptText had to read a picture (no text layer)
/** Reads the text from a receipt photo or PDF. Throws on failure. */
export async function readReceiptText(file) {
  if (!file) return ''
  let source = file
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')) {
    const r = await pdfToTextOrCanvas(file)
    if (r.text) return r.text
    source = r.canvas
  } else if (!file.type.startsWith('image/')) {
    return ''
  } else {
    try {
      source = await prepare(file)
    } catch {
      // e.g. HEIC the browser cannot decode: let Tesseract try the raw file
    }
  }
  lastReadWasOcr = true
  const w = await getWorker()
  const { data } = await w.recognize(source)
  return data?.text || ''
}

// ---- pump / flow meter photo → litres ------------------------------------------
// Mechanical fuel meters (PIUSI K33 / K44 and the like) show the litres on
// white number wheels behind black windows on a face plate: either one wide
// window for all wheels, or one small window per wheel. The display is found
// first, then only its digits are read. Reading the whole photo does not
// work: the digits are a small part of it.

/** Grey copy of an image, at most `max` px on the long side: { w, h, g: Uint8Array, scale }. */
function greyOf(source, max) {
  const sw = source.width
  const sh = source.height
  const scale = Math.min(1, max / Math.max(sw, sh))
  const w = Math.max(1, Math.round(sw * scale))
  const h = Math.max(1, Math.round(sh * scale))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(source, 0, 0, w, h)
  const d = ctx.getImageData(0, 0, w, h).data
  const g = new Uint8Array(w * h)
  for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
  return { w, h, g, scale }
}

/** Otsu's threshold of a grey image (splits dark from light). */
function otsu(g) {
  const hist = new Array(256).fill(0)
  for (let i = 0; i < g.length; i++) hist[g[i]]++
  let sum = 0
  for (let i = 0; i < 256; i++) sum += i * hist[i]
  let sumB = 0
  let wB = 0
  let best = 0
  let t = 127
  for (let i = 0; i < 256; i++) {
    wB += hist[i]
    if (!wB) continue
    const wF = g.length - wB
    if (!wF) break
    sumB += i * hist[i]
    const mB = sumB / wB
    const mF = (sum - sumB) / wF
    const v = wB * wF * (mB - mF) * (mB - mF)
    if (v > best) {
      best = v
      t = i
    }
  }
  return t
}

/**
 * Candidate display windows in a photo: dark, wide boxes with light around
 * them, biggest first. Boxes are in the source image's own pixels.
 */
export function findMeterWindows(source) {
  const { w, h, g, scale } = greyOf(source, 480)
  const out = []
  const rows = []
  const seen = new Set()
  // Two cuts between dark and light: photos in shade and in sun differ a lot.
  const t0 = otsu(g)
  for (const t of [t0, Math.round(t0 * 0.7)]) {
    const label = new Int32Array(w * h)
    const stack = []
    const tiles = []
    let next = 0
    for (let start = 0; start < w * h; start++) {
      if (g[start] >= t || label[start]) continue
      next++
      let x0 = w, x1 = 0, y0 = h, y1 = 0, area = 0
      stack.push(start)
      label[start] = next
      while (stack.length) {
        const p = stack.pop()
        const x = p % w
        const y = (p - x) / w
        area++
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
        if (x > 0 && !label[p - 1] && g[p - 1] < t) { label[p - 1] = next; stack.push(p - 1) }
        if (x < w - 1 && !label[p + 1] && g[p + 1] < t) { label[p + 1] = next; stack.push(p + 1) }
        if (y > 0 && !label[p - w] && g[p - w] < t) { label[p - w] = next; stack.push(p - w) }
        if (y < h - 1 && !label[p + w] && g[p + w] < t) { label[p + w] = next; stack.push(p + w) }
      }
      const bw = x1 - x0 + 1
      const bh = y1 - y0 + 1
      // A close-up may cut the window off at the sides, never at the top or bottom.
      if (bh < 8 || y0 <= 1 || y1 >= h - 2 || bh > h * 0.35) continue
      // Mostly dark, but not solid: the white digits are inside it.
      const fill = area / (bw * bh)
      if (fill < 0.15 || fill > 0.97) continue
      // One small window per wheel (or two that run together): kept for the row search below.
      if (bw >= w * 0.04 && bw / bh >= 0.5 && bw / bh <= 4) tiles.push({ x0, x1, y0, y1, bw, bh })
      if (bw < w * 0.1 || bw / bh < 1.8 || bw / bh > 9) continue
      // Light above and below (the face plate).
      const m = Math.max(2, Math.round(bh * 0.2))
      let light = 0
      let n = 0
      for (let x = Math.max(0, x0 - m); x <= Math.min(w - 1, x1 + m); x++) {
        for (const y of [y0 - m, y1 + m]) if (y >= 0 && y < h) { n++; if (g[y * w + x] >= t) light++ }
      }
      if (!n || light / n < 0.7) continue
      const key = `${Math.round(x0 / 8)}-${Math.round(y0 / 8)}-${Math.round(bw / 8)}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ x: x0 / scale, y: y0 / scale, w: bw / scale, h: bh / scale, area: bw * bh })
    }
    // Meters with one window per wheel: windows of one height, side by side, make one display.
    tiles.sort((a, b) => a.x0 - b.x0)
    for (let i = 0; i < tiles.length; i++) {
      const row = [tiles[i]]
      for (let j = i + 1; j < tiles.length; j++) {
        const a = row[row.length - 1]
        const b = tiles[j]
        const gap = b.x0 - a.x1
        if (b.bh > a.bh * 0.75 && b.bh < a.bh * 1.33 && Math.abs((a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2) < a.bh * 0.25 && gap > -3 && gap < a.bh * 0.6) row.push(b)
      }
      if (row.length < 2) continue
      const x0 = row[0].x0
      const x1 = row[row.length - 1].x1
      const y0 = Math.min(...row.map((r) => r.y0))
      const y1 = Math.max(...row.map((r) => r.y1))
      const bw = x1 - x0 + 1
      const bh = y1 - y0 + 1
      if (bw < w * 0.15 || bw / bh < 2.2 || bw / bh > 7) continue
      const key = `r${Math.round(x0 / 8)}-${Math.round(y0 / 8)}-${Math.round(bw / 8)}`
      if (seen.has(key)) continue
      seen.add(key)
      // Each wheel's own window; two that ran together are split by the usual width.
      const widths = row.map((r) => r.bw).sort((a, b) => a - b)
      const one = widths[0]
      const wheels = []
      for (const r of row) {
        const n = Math.max(1, Math.round(r.bw / one))
        for (let k = 0; k < n; k++) wheels.push({ x: (r.x0 + (r.bw * k) / n) / scale, y: r.y0 / scale, w: r.bw / n / scale, h: r.bh / scale })
      }
      if (wheels.length < 3 || wheels.length > 5) continue
      rows.push({ x: x0 / scale, y: y0 / scale, w: bw / scale, h: bh / scale, area: bw * bh, wheels })
    }
  }
  // Rows of wheel windows first (the surest sign of a display), then single wide windows.
  const big = (a, b) => b.area - a.area
  return [...rows.sort(big).slice(0, 3), ...out.sort(big).slice(0, 4)]
}

/**
 * One window cut out of the photo for reading: dark digits on white, about
 * `height` px tall.
 */
function windowCanvas(source, box, { height = 110 } = {}) {
  const x = box.x
  const w = box.w
  const scale = Math.min(6, height / box.h)
  const c = document.createElement('canvas')
  c.width = Math.round(w * scale)
  c.height = Math.round(box.h * scale)
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, x, box.y, w, box.h, 0, 0, c.width, c.height)
  const img = ctx.getImageData(0, 0, c.width, c.height)
  const d = img.data
  const g = new Uint8Array(c.width * c.height)
  let min = 255
  let max = 0
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const v = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
    g[j] = v
    if (v < min) min = v
    if (v > max) max = v
  }
  const range = Math.max(1, max - min)
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const v = 255 - ((g[j] - min) / range) * 255
    d[i] = d[i + 1] = d[i + 2] = v
  }
  ctx.putImageData(img, 0, 0)
  return c
}

/**
 * The number wheels of a window (as made by windowCanvas: dark digits on
 * light), redrawn alone on a clean white line: the frame, the tick marks, the
 * stripes and the model name are left out. Returns { canvas, count } or null
 * when there are not 3 to 5 digit shapes in a row.
 */
function digitLine(win, deep = false) {
  const w = win.width
  const h = win.height
  const ctx = win.getContext('2d', { willReadFrequently: true })
  const d = ctx.getImageData(0, 0, w, h).data
  const g = new Uint8Array(w * h)
  for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = d[i]
  // The cut between digit and background. `deep` cuts a second time inside the
  // dark part, for wheels that are themselves grey (digit < wheel < surround).
  let t = otsu(g)
  if (deep) t = otsu(g.filter((v) => v < t))
  const label = new Int32Array(w * h)
  const stack = []
  const blobs = []
  let next = 0
  for (let start = 0; start < w * h; start++) {
    if (g[start] >= t || label[start]) continue
    next++
    let x0 = w, x1 = 0, y0 = h, y1 = 0
    const pix = []
    stack.push(start)
    label[start] = next
    while (stack.length) {
      const p = stack.pop()
      const x = p % w
      const y = (p - x) / w
      pix.push(p)
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      if (x > 0 && !label[p - 1] && g[p - 1] < t) { label[p - 1] = next; stack.push(p - 1) }
      if (x < w - 1 && !label[p + 1] && g[p + 1] < t) { label[p + 1] = next; stack.push(p + 1) }
      if (y > 0 && !label[p - w] && g[p - w] < t) { label[p - w] = next; stack.push(p - w) }
      if (y < h - 1 && !label[p + w] && g[p + w] < t) { label[p + w] = next; stack.push(p + w) }
    }
    const bw = x1 - x0 + 1
    const bh = y1 - y0 + 1
    // A digit: tall, not wider than tall, clear of the window's edge.
    if (bh < h * 0.35 || bh > h * 0.92 || bw > bh * 1.1 || bw < bh * 0.12) continue
    if (x0 <= 1 || y0 <= 1 || x1 >= w - 2 || y1 >= h - 2) continue
    blobs.push({ x0, x1, y0, y1, bw, bh, pix })
  }
  if (blobs.length < 3) return null
  // Keep the shapes that sit on one line and are about as tall as each other.
  const hs = blobs.map((b) => b.bh).sort((a, b) => a - b)
  const mh = hs[hs.length >> 1]
  const cs = blobs.map((b) => (b.y0 + b.y1) / 2).sort((a, b) => a - b)
  const mc = cs[cs.length >> 1]
  const row = blobs.filter((b) => b.bh > mh * 0.75 && b.bh < mh * 1.3 && Math.abs((b.y0 + b.y1) / 2 - mc) < mh * 0.3).sort((a, b) => a.x0 - b.x0)
  if (row.length < 3 || row.length > 5) return null
  // One digit per wheel: evenly spaced, and no room for a missing wheel at either end.
  const mids = row.map((b) => (b.x0 + b.x1) / 2)
  const steps = mids.slice(1).map((m, i) => m - mids[i]).sort((a, b) => a - b)
  const pitch = steps[steps.length >> 1]
  if (steps[0] < pitch * 0.7 || steps[steps.length - 1] > pitch * 1.4) return null
  if (row[0].x0 > pitch * 1.3 || w - row[row.length - 1].x1 > pitch * 1.3) return null
  const gap = Math.round(mh * 0.25)
  const pad = Math.round(mh * 0.5)
  const c = document.createElement('canvas')
  c.width = pad * 2 + row.reduce((n, b) => n + b.bw, 0) + gap * (row.length - 1)
  c.height = pad * 2 + Math.max(...row.map((b) => b.bh))
  const o = c.getContext('2d')
  o.fillStyle = '#fff'
  o.fillRect(0, 0, c.width, c.height)
  const img = o.getImageData(0, 0, c.width, c.height)
  let x = pad
  for (const b of row) {
    for (const p of b.pix) {
      const px = (p % w) - b.x0 + x
      const py = Math.floor(p / w) - b.y0 + pad
      const k = (py * c.width + px) * 4
      img.data[k] = img.data[k + 1] = img.data[k + 2] = 0
    }
    x += b.bw + gap
  }
  o.putImageData(img, 0, 0)
  return { canvas: c, count: row.length }
}

// ---- a digit cut off by the window's edge (wheel caught turning) ----------------
// The text reader cannot read half a digit. Its visible part is compared with
// the same part of the ten digits drawn in a plain bold font instead.
const glyphs = new Map()
function glyphOf(digit) {
  if (glyphs.has(digit)) return glyphs.get(digit)
  const H = 80
  const c = document.createElement('canvas')
  c.width = H * 2
  c.height = H * 2
  const x = c.getContext('2d', { willReadFrequently: true })
  x.fillStyle = '#fff'
  x.fillRect(0, 0, c.width, c.height)
  x.fillStyle = '#000'
  x.font = `bold ${H * 1.3}px Arial, Helvetica, sans-serif`
  x.fillText(String(digit), H * 0.4, H * 1.5)
  const im = x.getImageData(0, 0, c.width, c.height).data
  let x0 = c.width, x1 = 0, y0 = c.height, y1 = 0
  for (let y = 0; y < c.height; y++) {
    for (let xx = 0; xx < c.width; xx++) {
      if (im[(y * c.width + xx) * 4] >= 128) continue
      if (xx < x0) x0 = xx
      if (xx > x1) x1 = xx
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  const w = x1 - x0 + 1
  const h = y1 - y0 + 1
  const m = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) m[y * w + xx] = im[((y + y0) * c.width + xx + x0) * 4] < 128 ? 1 : 0
  const g = { w, h, m }
  glyphs.set(digit, g)
  return g
}

/** Part of a 0/1 mask sampled onto an N × M grid. */
function sampleMask(m, w, h, y0, sh, N, M) {
  const o = new Uint8Array(N * M)
  for (let j = 0; j < M; j++) {
    for (let i = 0; i < N; i++) {
      const x = Math.min(w - 1, Math.floor(((i + 0.5) / N) * w))
      const y = Math.min(h - 1, Math.floor(y0 + ((j + 0.5) / M) * sh))
      o[j * N + i] = m[y * w + x]
    }
  }
  return o
}

/**
 * The digit a cut-off shape is part of, or '' when two digits fit about equally.
 * `shape` = { bw, bh, mask, high } (high: cut at the top, else at the bottom);
 * `tall` = the height of a whole digit on this meter.
 */
function cutDigit(shape, tall) {
  const f = Math.min(1, shape.bh / tall)
  if (f < 0.5) return ''
  const N = 16
  const M = Math.max(6, Math.round(24 * f))
  const a = sampleMask(shape.mask, shape.bw, shape.bh, 0, shape.bh, N, M)
  const scores = []
  for (let d = 0; d <= 9; d++) {
    const g = glyphOf(d)
    const t = sampleMask(g.m, g.w, g.h, shape.high ? g.h * (1 - f) : 0, g.h * f, N, M)
    let both = 0
    let any = 0
    for (let k = 0; k < a.length; k++) {
      if (a[k] && t[k]) both++
      if (a[k] || t[k]) any++
    }
    scores.push([d, any ? both / any : 0])
  }
  scores.sort((p, q) => q[1] - p[1])
  return scores[0][1] >= 0.55 && scores[0][1] - scores[1][1] >= 0.06 ? String(scores[0][0]) : ''
}

/**
 * The same clean line for a meter with one window per wheel: each window is
 * cut out on its own and its biggest shape is the digit. A wheel caught
 * turning shows parts of two digits; the bigger part is taken.
 */
function wheelLine(source, wheels, height) {
  const shapes = []
  for (const wh of wheels) {
    // Inside the window's frame.
    const box = { x: wh.x + wh.w * 0.08, y: wh.y + wh.h * 0.06, w: wh.w * 0.84, h: wh.h * 0.88 }
    const win = windowCanvas(source, box, { height })
    const w = win.width
    const h = win.height
    const d = win.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data
    const g = new Uint8Array(w * h)
    for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = d[i]
    const t = otsu(g)
    const label = new Uint8Array(w * h)
    const stack = []
    let best = null
    for (let start = 0; start < w * h; start++) {
      if (g[start] >= t || label[start]) continue
      let x0 = w, x1 = 0, y0 = h, y1 = 0
      const pix = []
      stack.push(start)
      label[start] = 1
      while (stack.length) {
        const p = stack.pop()
        const x = p % w
        const y = (p - x) / w
        pix.push(p)
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
        if (x > 0 && !label[p - 1] && g[p - 1] < t) { label[p - 1] = 1; stack.push(p - 1) }
        if (x < w - 1 && !label[p + 1] && g[p + 1] < t) { label[p + 1] = 1; stack.push(p + 1) }
        if (y > 0 && !label[p - w] && g[p - w] < t) { label[p - w] = 1; stack.push(p - w) }
        if (y < h - 1 && !label[p + w] && g[p + w] < t) { label[p + w] = 1; stack.push(p + w) }
      }
      const bh = y1 - y0 + 1
      if (bh < h * 0.4) continue
      // Frame left in the cut-out runs from edge to edge; a digit does not.
      if ((y0 <= 0 && y1 >= h - 1) || (x0 <= 0 && x1 >= w - 1)) continue
      if (!best || pix.length > best.pix.length) best = { x0, y0, bw: x1 - x0 + 1, bh, pix, w, nearBottom: h - 1 - y1 < y0 }
    }
    if (!best) return null
    shapes.push(best)
  }
  // Whole digits go on the line for the text reader; a cut-off one is matched by shape.
  // A shape clearly shorter than the tallest is a digit partly out of its window.
  const tall = Math.max(...shapes.map((b) => b.bh))
  const isCut = (b) => b.bh < tall * 0.85
  const whole = shapes.filter((b) => !isCut(b))
  if (whole.length < 2) return null
  const cuts = shapes.map((b) => {
    if (!isCut(b)) return null
    const mask = new Uint8Array(b.bw * b.bh)
    for (const p of b.pix) mask[(Math.floor(p / b.w) - b.y0) * b.bw + (p % b.w) - b.x0] = 1
    // Nearer the bottom edge: its lower part is hidden; else its upper part.
    return cutDigit({ bw: b.bw, bh: b.bh, mask, high: !b.nearBottom }, tall)
  })
  if (cuts.some((c) => c === '')) return null
  const gap = Math.round(height * 0.2)
  const pad = Math.round(height * 0.4)
  const c = document.createElement('canvas')
  c.width = pad * 2 + whole.reduce((n, b) => n + b.bw, 0) + gap * (whole.length - 1)
  c.height = pad * 2 + tall
  const o = c.getContext('2d')
  o.fillStyle = '#fff'
  o.fillRect(0, 0, c.width, c.height)
  const img = o.getImageData(0, 0, c.width, c.height)
  let x = pad
  for (const b of whole) {
    for (const p of b.pix) {
      const px = (p % b.w) - b.x0 + x
      const py = Math.floor(p / b.w) - b.y0 + pad + Math.round((tall - b.bh) / 2)
      const q = (py * c.width + px) * 4
      img.data[q] = img.data[q + 1] = img.data[q + 2] = 0
    }
    x += b.bw + gap
  }
  o.putImageData(img, 0, 0)
  return { canvas: c, count: whole.length, cuts }
}

/** Only the digits of what was read. */
const digitsOf = (text) => String(text || '').replace(/\D/g, '')

// A window is cut out at two sizes; each must show the same number of wheels
// and read to the same digits, one digit per wheel. Anything else: not sure.
const WINDOW_SIZES = [110, 150]

/**
 * Litres on a meter photo, given `recognize(canvas) → text`. Null when not sure.
 * `allowZero`: a meter showing 0000 reads as 0 (the "reset before filling" photo)
 * instead of null.
 */
export async function readMeterWith(source, recognize, { allowZero = false } = {}) {
  for (const box of findMeterWindows(source)) {
    for (const deep of box.wheels ? [false] : [false, true]) {
      const reads = []
      for (const height of WINDOW_SIZES) {
        const line = box.wheels ? wheelLine(source, box.wheels, height) : digitLine(windowCanvas(source, box, { height }), deep)
        if (!line) break
        let raw = digitsOf(await recognize(line.canvas))
        if (raw.length !== line.count) break
        // Put the shape-matched digits of turning wheels back in their places.
        if (line.cuts) {
          const whole = raw.split('')
          raw = line.cuts.map((c) => (c == null ? whole.shift() : c)).join('')
        }
        reads.push(raw)
      }
      if (reads.length === WINDOW_SIZES.length && reads.every((r) => r === reads[0]) && (Number(reads[0]) > 0 || allowZero)) return Number(reads[0])
    }
  }
  return null
}



// A second reader that only knows digits and takes each window as one word.
let digitWorker = null
async function getDigitWorker() {
  const T = await loadTesseract()
  if (!digitWorker) {
    digitWorker = await T.createWorker('eng')
    await digitWorker.setParameters({ tessedit_char_whitelist: '0123456789', tessedit_pageseg_mode: '8' })
  }
  return digitWorker
}

/** Version of the meter reader, shown small on the phone form so a stale copy of the app can be told apart. */
export const METER_READER_VERSION = 5

/**
 * Reads the litres shown on a meter photo. Returns { litres } (null when unsure) or { litres: null, error }.
 * `allowZero`: 0000 reads as 0 instead of null.
 */
export async function readMeterPhoto(file, { allowZero = false } = {}) {
  try {
    const source = await createImageBitmap(file)
    const w = await getDigitWorker()
    const litres = await readMeterWith(source, async (canvas) => (await w.recognize(canvas)).data?.text || '', { allowZero })
    console.info('[meter scan]', litres)
    return { litres }
  } catch (e) {
    console.error('[meter scan] failed', e)
    return { litres: null, error: e?.message || 'Could not read the photo.' }
  }
}

const num = (s) => Number(String(s).replace(/,/g, ''))

/**
 * Picks date, litres, unit price, amount, receipt no. and station out of
 * receipt text. Anything it is not sure about is left empty.
 */
export function parseReceipt(text) {
  // Common reader slips on thermal receipts: "KM124.50" / "FM1.99" for RM,
  // "124.%0" for 124.50, "RM53. 10" with a space after the point.
  const t = (text || '')
    .replace(/\r/g, '')
    .replace(/(^|[^A-Z0-9])[KFH]M(?=\s?-?\d)/gim, '$1RM')
    .replace(/(\d)\.%(\d)/g, '$1.5$2')
    .replace(/RM[Il|](?=[.\s]*\d)/g, 'RM1')
    .replace(/RM\/(?=\d)/g, 'RM7')
    .replace(/\$(?=\d{3})/g, '5')
    .replace(/(\d)\.\s(\d{2,3})\b/g, '$1.$2')
  const lines = t.split('\n').map((l) => l.trim()).filter(Boolean)
  const out = {}

  // Date. Prefer a line labelled DATE / TARIKH / TKH; accept 09/11/2026,
  // 09-11-26, 09.11.2026, 2026-11-09, 09 Nov 2026, 9-NOV-26. OCR often reads
  // 0 as O and 1 as I/l in numbers, so normalise those first.
  const fix = (x) => x.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1')
  const MON = { JAN: 1, FEB: 2, MAC: 3, MAR: 3, APR: 4, MAY: 5, MEI: 5, JUN: 6, JUL: 7, AUG: 8, OGO: 8, SEP: 9, OCT: 10, OKT: 10, NOV: 11, DEC: 12, DIS: 12 }
  const toIso = (y, m, d) => {
    y = String(y).length === 2 ? `20${y}` : String(y)
    m = Number(m)
    d = Number(d)
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && Number(y) >= 2015 && Number(y) <= 2100)) return null
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  // Every candidate is tried in turn: a receipt id such as "…-4cce-…"
  // looks like "4 cce" but is not a date, and must not hide the real one.
  const findDate = (src) => {
    for (const a of fix(src).matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/g)) {
      const d = toIso(a[3], a[2], a[1])
      if (d) return d
    }
    for (const b of fix(src).matchAll(/\b(20\d{2})[/.-](\d{1,2})[/.-](\d{1,2})\b/g)) {
      const d = toIso(b[1], b[2], b[3])
      if (d) return d
    }
    for (const c of src.matchAll(/\b(\d{1,2})[ \t/-]*([A-Za-z]{3})[A-Za-z]*[ \t/,-]*(\d{4}|\d{2})(?!\d)/g)) {
      const d = MON[c[2].toUpperCase()] && toIso(c[3], MON[c[2].toUpperCase()], c[1])
      if (d) return d
    }
    return null
  }
  // The value may be on the label's line or the next one (Setel: "Created on").
  const di = lines.findIndex((l) => /\b(DATE|TARIKH|TKH|DT|CREATED\s*ON)\b/i.test(l))
  const unColon = (l) => l.replace(/(DATE|TARIKH|TKH)\s*[:;|1Il]\s*(?=\d{2}\s*[A-Z]{3})/i, '$1 ') // "Date : 28 Dec" read as "Date 128 Dec"
  out.fill_date = (di >= 0 && (findDate(lines[di]) || findDate(unColon(lines[di])) || findDate(lines[di + 1] || ''))) || findDate(t) || undefined
  // Last resort, dotted thermal fonts: "30NOV2026" read as "JUNOV2U26" — letters that look
  // like digits are turned back (J→3, U/O/D→0, Z→2, S→5…); only a date not in the future, within a year.
  if (!out.fill_date) {
    const DIG = { J: '3', U: '0', O: '0', D: '0', Q: '0', I: '1', L: '1', T: '7', Z: '2', S: '5', B: '8', G: '6' }
    const dig = (x) => x.toUpperCase().replace(/[JUODQILTZSBG]/g, (ch) => DIG[ch])
    for (const m of t.matchAll(/([0-9JUODQILTZSBG]{1,2})[\s.-]*(JAN|FEB|MA[CR]|APR|MA[YI]|JUN|JUL|AUG|OGO|SEP|OCT|OKT|N[O0]V|DEC|DIS)[\s.-]*(2[0-9JUODQILTZSBG]{3})/gi)) {
      const iso = toIso(dig(m[3]), MON[m[2].toUpperCase().replace('0', 'O')], dig(m[1]))
      const ms = iso && Date.parse(iso)
      if (iso && ms <= Date.now() + 864e5 && ms > Date.now() - 366 * 864e5) {
        out.fill_date = iso
        break
      }
    }
  }
  // a fill-up is never in the future: a misread year (2028 for 2026) is dropped
  if (out.fill_date && Date.parse(out.fill_date) > Date.now() + 864e5) delete out.fill_date
  if (!out.fill_date) delete out.fill_date

  // Money: 2 decimals only (3.470 is a price per litre, not RM 3.47)
  const MONEY = /(\d{1,5}(?:,\d{3})*\.\d{2})(?!\d)/g
  const moneyIn = (l) => [...fix2(l).matchAll(MONEY)].map((m) => num(m[1]))
  function fix2(x) {
    return x.replace(/(\d)[Oo](?=\d|\b)/g, '$10')
  }
  // Price per litre: "RM3.470/L", "@RM1.990/ltr", "3.47/1"
  // also "RM4.22 per litre" / "RM 4.22/litre" (Setel e-receipts)
  const PER_L = /(?:RM)?\s*(\d\.\d{2,3})\s*(?:\/|PER)\s*(?:LITRES?|LITERS?|LTR|L|1|I|l)\b/i
  const priceOn = (re) => {
    const l = lines.find((x) => re.test(x))
    const m = l && fix2(l).match(/(\d\.\d{2,3})/)
    return m && num(m[1]) >= 1 && num(m[1]) <= 10 ? num(m[1]) : null
  }
  const pumpPrice = priceOn(/PUMP\s*PRICE|HARGA\s*PAM/i)
  const subsidyPrice = priceOn(/SUBSID[A-Z]*\s*P[A-Z\s]{1,5}CE|HARGA\s*SUBSIDI/i)

  // Amount paid: the TOTAL line (the last one), else AMOUNT / JUMLAH, else the largest RM amount
  const totalLines = lines.filter((l) => /\b(?:GRAND\s*)?TOTAL\b|JUMLAH/i.test(l) && !/SUB\s*-?\s*TOTAL/i.test(l) && moneyIn(l).length)
  const otherLines = lines.filter((l) => /TOTAL|AMOUNT|JUMLAH/i.test(l) && !/SUB\s*TOTAL/i.test(l) && moneyIn(l).length)
  // the paid-by line ("Card RM71.40", "Cash RM50.00") when there is no TOTAL
  const paidLines = lines.filter((l) => /\b(?:CARD|CASH|TUNAI|VISA|MASTER|DEBIT|CREDIT|E-?WALLET|TNG|BOOST)\b[^A-Z0-9]{0,6}RM/i.test(l) && moneyIn(l).length)
  const amountLine = totalLines[totalLines.length - 1] || paidLines[paidLines.length - 1] || otherLines[0]
  // no total read: the fuel line less the subsidy / discount line ("FuelSave 95 RM124.50", "BUDI95 Subsidy -RM53.10")
  const grossLine = lines.find((l) => /FUEL\s*SAVE|PRIMAX|V-?POWER|DIESEL|RON\s*9|BLAZE|PUMP\s*\d/i.test(l) && moneyIn(l).length)
  const lessLine = lines.find((l) => /-\s*RM\s*\d/i.test(fix2(l)))
  if (amountLine) out.amount = moneyIn(amountLine).pop()
  else if (grossLine && lessLine && moneyIn(lessLine).length) out.amount = Math.round((moneyIn(grossLine).pop() - moneyIn(lessLine).pop()) * 100) / 100
  else {
    const amounts = [...fix2(t).matchAll(/RM\s*(\d{1,5}(?:,\d{3})*\.\d{2})(?!\d)/gi)].map((m) => num(m[1]))
    if (amounts.length) out.amount = Math.max(...amounts)
  }

  // Litres: "35.880ltr", "35.880 L", "LITRE 45.67", "QTY 40.12" (the reader may give "1tr" / "Itr")
  const litresCandidates = []
  for (const m of fix2(t).matchAll(/(\d{1,3}[.,]\d{1,3})[ \t]*(?:L|LTR|LTRS|LITRE|LITRES|LITER|1TR|ITR|lTR)(?![A-Z0-9])/gi)) {
    // not a balance ("Previous Bal 185.790L")
    const lineOf = lines.find((l) => l.includes(m[1])) || ''
    if (!/BAL|BAKI/i.test(lineOf)) litresCandidates.push(num(m[1]))
  }
  const lab = fix2(t).match(/(?:LITRE|LITRES|LITER|LTR|QTY|VOLUME|VOL)[ \t]*[:=]?[ \t]*(\d{1,3}(?:[.,]\d{1,3})?)/i)
  if (lab) litresCandidates.push(num(lab[1]))
  // Worked out when the litres line cannot be read: subsidy balance before − after,
  // amount ÷ subsidy price, the pump-price line ÷ the pump price
  const balOf = (re) => {
    const l = lines.find((x) => re.test(x))
    const m = l && fix2(l).replace(/(\d)\.\s+(\d)/g, '$1.$2').match(/(\d{1,4}\.\d{2,3})/)
    return m ? num(m[1]) : null
  }
  const before = balOf(/PREVIOUS\s*BAL|BAKI\s*SEBELUM/i)
  const after = balOf(/REMAINING\s*BAL|BAKI\s*TERKINI|BAKI\s*SEMASA/i)
  // BUDI MADANI "initial receipt": the Grand Total is BEFORE the subsidy and the person
  // pays the total less the government subsidy (e.g. 135.48 − 55.48 = 80.00). Other
  // receipts print the total after it. The one that matches litres × subsidy price wins.
  const subsidyLine = lines.find((l) => /GOVERNMENT\s*SUBSID|SUBSID\w*\s*\(|BUDI\w*\s+SUBSID|SUBSID\w*\s+BUDI|MADANI\)?\s*\d/i.test(l) && moneyIn(l).length)
  const subsidyRM = subsidyLine ? moneyIn(subsidyLine).pop() : null
  const readL = litresCandidates.find((x) => x > 0 && x < 2000)
  // The receipt proves itself: litres × pump price is a total printed on it. Then the person
  // paid litres × subsidy price, whatever the reader made of the subsidy RM or the paid line
  // (a "55.48" read as "65.48" used to give RM 70.00 and RM 1.741 a litre).
  let settled = false
  if (pumpPrice && subsidyPrice && pumpPrice > subsidyPrice && readL) {
    const everyRM = lines.flatMap(moneyIn)
    const gross = Math.round(readL * pumpPrice * 100) / 100
    const paid = Math.round(readL * subsidyPrice * 100) / 100
    if (everyRM.some((x) => Math.abs(x - gross) < 0.03)) {
      out.amount = everyRM.find((x) => Math.abs(x - paid) < 0.03) ?? paid
      settled = true
    }
  }
  if (!settled && out.amount && subsidyRM && readL) {
    // what the person paid, as printed ("IPT 80.00", "Paid", "Bayaran")
    const paidPrinted = lines.filter((l) => /^\W*(?:IPT|PAID|AMOUNT\s*PAID|BAYARAN|DIBAYAR)\b/i.test(l)).flatMap(moneyIn)
    const net = Math.round((out.amount - subsidyRM) * 100) / 100
    const options = [out.amount, net, ...paidPrinted].filter((x) => x > 0)
    // printed paid amount that equals total − subsidy: certain
    const sure = paidPrinted.find((x) => Math.abs(x - net) < 0.02)
    if (sure) out.amount = sure
    else if (subsidyPrice) {
      const expect = readL * subsidyPrice
      out.amount = options.reduce((a, b) => (Math.abs(b - expect) < Math.abs(a - expect) ? b : a))
    }
  }
  const r3 = (x) => Math.round(x * 1000) / 1000
  const okL = (x) => x > 0 && x < 2000 && (!out.amount || (out.amount / x >= 1 && out.amount / x <= 10)) // RM 1 – 10 a litre
  const byPrice = out.amount && subsidyPrice ? r3(out.amount / subsidyPrice) : null // amount ÷ subsidy price
  const fuelLine = lines.find((l) => /FUEL\s*SAVE|PRIMAX|V-?POWER|DIESEL|RON\s*9|BLAZE|PUMP\s*\d/i.test(l) && moneyIn(l).length)
  const byPump = fuelLine && pumpPrice ? r3(moneyIn(fuelLine).pop() / pumpPrice) : null // fuel line ÷ pump price
  const byBal = before != null && after != null && before > after ? r3(before - after) : null // subsidy balance used
  const worked = [byPrice, byPump, byBal].filter((x) => x != null && okL(x))
  const near = (a, b) => Math.abs(a - b) <= 0.05
  const agrees = (x) => worked.some((w) => near(w, x))
  // 1. a litres figure read that the receipt's other numbers agree with
  // 2. two worked-out figures that agree
  // 3. amount ÷ subsidy price
  // 4. a litres figure read (RM 1 – 10 a litre)
  // 5. any worked-out figure
  const pair = worked.find((w, i) => worked.some((v, k) => k !== i && near(v, w)))
  const litres =
    litresCandidates.find((x) => okL(x) && agrees(x)) ?? pair ?? (byPrice != null && okL(byPrice) ? byPrice : null) ?? litresCandidates.find(okL) ?? worked[0]
  // worked out from a price (3 decimals at most): 2 decimals, e.g. 35.879 → 35.88
  // a figure read off the receipt is kept as printed (3 decimals); only one worked out here is cut to 2
  const wasRead = litres != null && litresCandidates.includes(litres)
  if (litres != null) out.litres = !wasRead && (litres === byPrice || litres === byPump) ? Math.round(litres * 100) / 100 : r3(litres)

  // Unit price: the price actually paid (subsidy price on a subsidised receipt), else as printed
  const up = fix2(t).match(PER_L) || fix2(t).match(/(?:UNIT\s*PRICE|PRICE|@|RATE)\s*[:=]?\s*(?:RM)?\s*(\d\.\d{2,3})/i)
  const printed = up && num(up[1]) >= 1 && num(up[1]) <= 10 ? num(up[1]) : null
  out.pump_price = pumpPrice || (printed && printed !== subsidyPrice ? printed : null) || undefined // as printed (on a subsidised receipt: the pump price)
  out.unit_price = subsidyPrice || printed || undefined
  if (!out.pump_price) delete out.pump_price
  if (!out.unit_price) delete out.unit_price
  if (out.litres && out.unit_price && !out.amount) {
    out.amount = Math.round(out.litres * out.unit_price * 100) / 100
    out.amount_from_price = true // a guess: wrong for a subsidised fleet card fill-up
  }
  if (out.litres && out.amount && !out.unit_price) out.unit_price = Math.round((out.amount / out.litres) * 1000) / 1000
  // Subsidised receipts (BUDI95, MySubsidy / KPDN) print the pump price but charge
  // less: the claim keeps the price actually paid.
  if (out.litres && out.amount && out.unit_price && Math.abs(out.litres * out.unit_price - out.amount) > 0.05)
    out.unit_price = Math.round((out.amount / out.litres) * 1000) / 1000

  // Receipt number = the TAX INVOICE number. Search in order of preference:
  // 1. a line with "Tax Invoice" (number on the same line or the next lines),
  // 2. "Invoice No" / "Inv No",
  //    "Order number" (Setel / PETRONAS SmartPay e-receipts),
  // 3. "Receipt / Resit / Doc / Trans / Ref / Bil / Slip No".
  // The value must contain a digit; dates, times, amounts, phone numbers,
  // GST/SST ids and vehicle registrations are never taken.
  const bad = (v) =>
    !/\d/.test(v) || /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(v) || /^\d{1,2}:\d{2}/.test(v) ||
    /^\d{1,5}[.,]\d{2}$/.test(v) || /^0[1-9]\d{7,9}$/.test(v) || /^[A-Z]{1,3}\d{1,4}[A-Z]?$/i.test(v) ||
    /^(RM|GST|SST|TEL|NO)\d*$/i.test(v)
  const TIERS = [
    /\bTAX\s*INV(?:OICE)?\b/i,
    /\bINV(?:OICE)?\b/i,
    // Setel / SmartPay e-receipts (top-ups): "Order number" with the id on the next line
    /\bORDER\s*(?:NO|NUM|NUMBER|ID|REF)\b/i,
    /\b(?:RECEIPT|RCPT|RESIT|BIL|BILL)\b/i,
    /\b(?:DOC(?:UMENT)?|TRANS(?:ACTION)?|TXN|REF(?:ERENCE)?|TICKET|SLIP|CHIT)\b/i
  ]
  const TAIL = /^\s*(?:NO|NUM|NUMBER|#|ID)?\s*[:.#-]?\s*/i
  const pick = (x) => {
    const found = x.match(/[A-Z0-9][A-Z0-9/-]{3,40}/gi) || []
    return found.find((v) => !bad(v))
  }
  // Within a tier a number on the label's own line wins over one on the
  // following lines (a bare "TAX INVOICE" title must not grab the next text).
  let rn
  for (const re of TIERS) {
    const hits = []
    lines.forEach((l, i) => {
      const m = l.match(re)
      if (m) hits.push([i, l.slice(m.index + m[0].length).replace(TAIL, '')])
    })
    for (const [, rest] of hits) if ((rn = pick(rest))) break
    // the value on the next line(s) only for a label ("Order number", "Invoice No"), not a bare title ("INVOICE")
    for (const [i] of hits)
      if (!rn && /\b(?:NO|NUM|NUMBER|#|ID)\b|ORDER/i.test(lines[i]) && (rn = pick(lines[i + 1] || '') || pick(lines[i + 2] || ''))) break
    if (rn) break
  }
  if (!rn) {
    const m = t.match(/\b(?:NO|NUM)\s*[:.#]?\s*([A-Z]{0,4}\d{6,16})\b/i)
    if (m && !bad(m[1])) rn = m[1]
  }
  if (rn) out.receipt_no = rn
  // Setel / SmartPay order number: 8-4-4-4-12 characters, only 0-9 and a-f. Looked for on the
  // whole text (the reader may break the label's line), and letters a reader swaps for digits
  // are turned back (O→0, I / l→1, S→5, Z→2). A number that still does not fit the format is
  // kept as read and marked `receipt_no_bad`, so the form asks the person to check it.
  {
    const flat = t.replace(/[—–_]/g, '-').replace(/\s*-\s*/g, '-')
    const HEXISH = '[0-9A-Za-z]'
    const full = flat.match(new RegExp(`(?<![0-9A-Za-z])${HEXISH}{8}-${HEXISH}{4}-${HEXISH}{4}-${HEXISH}{4}-${HEXISH}{12}(?![0-9A-Za-z])`))
    const unSwap = (x) => x.toLowerCase().replace(/o/g, '0').replace(/[il|]/g, '1').replace(/s/g, '5').replace(/z/g, '2')
    const SETEL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    if (full) {
      const fixed = unSwap(full[0])
      out.receipt_no = SETEL.test(fixed) ? fixed : full[0]
      out.receipt_kind = 'setel'
      if (!SETEL.test(fixed)) out.receipt_no_bad = true
    } else if (out.receipt_no && /^[0-9a-z]{6,10}-[0-9a-z]{3,5}-[0-9a-z]{3,5}/i.test(out.receipt_no)) {
      // the start of such a number, cut short or broken up by the reader
      out.receipt_kind = 'setel'
      out.receipt_no_bad = true
    }
  }

  // Station brand
  const brand = t.match(/\b(PETRONAS|SHELL|PETRON|CALTEX|BHP|CHEVRON|ESSO)\b/i)
  if (brand) out.station = brand[1][0].toUpperCase() + brand[1].slice(1).toLowerCase()
  // no brand name printed (the logo is a picture): from the fuel names
  else if (/FUEL\s*SAVE|V-?POWER/i.test(t)) out.station = 'Shell'
  else if (/PRIMAX|DYNAMIC\s*DIESEL/i.test(t)) out.station = 'Petronas'
  else if (/BLAZE|TURBO\s*DIESEL/i.test(t)) out.station = 'Petron'

  // Fuel product → Description
  if (/\bDIESEL|DYNAMIC\s*DIESEL|EURO\s*5|FUELSAVE\s*DIESEL|B10|B20/i.test(t)) out.product = 'Diesel'
  else if (/PRIMAX|V-?POWER|RON\s*9[57]|BLAZE\s*9[57]|FUEL\s*SAVE\s*9|PETROL|\bBUDI|MADANI/i.test(t)) out.product = 'Petrol'

  // Payment: subsidised diesel goes through the fleet card (KPDN / SKDS)
  // BUDI95 (RON95 subsidy on the person's MyKad, paid by their own card or cash) is not a fleet card
  const budi = /\bBUDI|MADANI/i.test(t)
  // A top-up / reload of a fleet card (Setel: "Top-up", no litres): a reload, never a fill-up
  const topUp = /\bTOP\s*-?\s*UP\b|\bRELOAD\b|TAMBAH\s*NILAI/i.test(t) && !out.litres
  if (topUp) out.reload = true
  // PETRONAS SmartPay = the fleet card (KPDN subsidised diesel)
  if (!topUp && !budi && /SMART\s*PAY/i.test(t)) out.payment = 'fleet_card'
  else if (!budi && /FLEET\s*CARD|FLEETCARD|SUBSID|KPDN|SKDS|DIESEL\s*SUBSIDI|KAD\s*FLEET/i.test(t)) out.payment = 'fleet_card'
  else if (budi) out.payment = 'cash'
  else if (/\bCASH\b|TUNAI/i.test(t)) out.payment = 'cash'

  return out
}

// Two reads of one photo (cleaned up, and plain): a field both agree on, or only one
// has, is taken. When they differ, the value that can also be found in the other
// read's text wins (a digit misread in one read is rarely misread the same way in
// the other); for the date, the one nearest today (never in the future).
function mergeReads(a, b, ta, tb) {
  const out = { ...b, ...a }
  // a Setel number that fits the format in one read beats one that does not in the other
  if (a.receipt_no_bad && b.receipt_no && !b.receipt_no_bad) {
    out.receipt_no = b.receipt_no
    delete out.receipt_no_bad
  }
  const seen = (v, text) => {
    if (v == null || !text) return false
    const n = Number(v)
    if (Number.isFinite(n) && typeof v === 'number') return [n.toFixed(2), n.toFixed(3), String(n)].some((x) => text.includes(x))
    return text.replace(/[^A-Z0-9]/gi, '').toUpperCase().includes(String(v).replace(/[^A-Z0-9]/gi, '').toUpperCase())
  }
  for (const k of ['amount', 'litres', 'unit_price', 'pump_price', 'receipt_no']) {
    if (a[k] == null || b[k] == null || a[k] === b[k]) continue
    if (k === 'receipt_no' && Boolean(a.receipt_no_bad) !== Boolean(b.receipt_no_bad)) continue // settled above
    const inB = seen(a[k], tb)
    const inA = seen(b[k], ta)
    if (inA && !inB) out[k] = b[k]
  }
  if (a.fill_date && b.fill_date && a.fill_date !== b.fill_date) {
    const gap = (d) => Math.abs(Date.now() - Date.parse(d))
    out.fill_date = gap(b.fill_date) < gap(a.fill_date) ? b.fill_date : a.fill_date
  }
  // the price follows the amount and litres chosen
  if (out.amount && out.litres) out.unit_price = Math.round((out.amount / out.litres) * 1000) / 1000
  return out
}

/** Scan one receipt file → draft line fields; `_text` is what was read, `_error` why it failed. */
export async function scanReceipt(file) {
  try {
    // A photo: read the cleaned-up receipt first; what it misses (amount, litres,
    // receipt no., date) is filled in from a second read of the plain photo.
    if (file?.type?.startsWith('image/')) {
      let cleanText = ''
      try {
        const w = await getWorker()
        cleanText = (await w.recognize(await cleanReceipt(file))).data?.text || ''
      } catch {
        // could not decode / clean the photo: the plain read only
      }
      const plainText = await readReceiptText(file)
      const draft = mergeReads(parseReceipt(cleanText), parseReceipt(plainText), cleanText, plainText)
      console.info('[receipt scan]', file.name, draft, cleanText, plainText)
      // read off a picture: every character may be wrong, so the form asks for a check
      return { ...draft, from_image: true, _text: cleanText + '\n----\n' + plainText }
    }
    lastReadWasOcr = false
    const text = await readReceiptText(file)
    const draft = parseReceipt(text)
    console.info('[receipt scan]', file.name, draft, text)
    // a PDF with its own text is read exactly; a scanned PDF (a picture inside) is read like a photo
    return { ...draft, from_image: lastReadWasOcr, _text: text }
  } catch (e) {
    console.error('[receipt scan] failed', file?.name, e)
    return { _error: e?.message || 'Scan failed' }
  }
}

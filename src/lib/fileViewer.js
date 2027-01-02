// A floating window for an attached file (a receipt, a payment voucher, a photo):
// the picture or the PDF opens over the page, not in a new browser tab.
//   viewFile({ url, name, pdf })   url: a link the browser may fetch (a signed link);
//                                  pdf: true for a PDF (else worked out from the name / link)
// Close: the X, the Esc key, or a click outside the window. "Download" saves the file.
// A PDF is drawn page by page with pdf.js (the same reader the receipt autofill uses), so it
// also shows on phones, where a PDF does not open inside a page; if the reader cannot load,
// the browser's own PDF view is used.

let current = null // { close }

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}

/** True for an event inside the file viewer (a panel that opened the file keeps open on it). */
export const viewerOpen = (e) => Boolean(e?.target?.closest?.('[data-file-viewer]'))

export function viewFile({ url, name = 'Attachment', pdf, items, index = 0 }) {
  if (current) current.close()
  // items: [{ url, name }] of the same case / claim: ‹ › (and the arrow keys) go to the next one
  const many = Array.isArray(items) && items.length > 1
  const isPdf = pdf ?? (/\.pdf$/i.test(name) || /\.pdf($|\?)/i.test(url) || url.startsWith('data:application/pdf'))
  const wrap = el('div', 'fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/70 p-0 sm:p-6')
  wrap.setAttribute('role', 'dialog')
  wrap.setAttribute('data-file-viewer', '') // a panel that opened the file stays open while it shows
  wrap.setAttribute('aria-modal', 'true')
  wrap.setAttribute('aria-label', name)
  const win = el('div', 'flex h-full w-full max-w-5xl flex-col overflow-hidden bg-white shadow-2xl sm:h-[92dvh] sm:rounded-2xl')
  const head = el('div', 'flex items-center gap-2 border-b border-slate-200 px-4 py-2.5')
  const title = el('p', 'min-w-0 flex-1 truncate text-sm font-semibold text-slate-800', name)
  const save = el('button', 'inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50', 'Download')
  save.type = 'button'
  const prn = el('button', 'inline-flex h-9 items-center rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-50', 'Print')
  prn.type = 'button'
  const shut = el('button', 'flex h-9 w-9 items-center justify-center rounded-lg text-xl leading-none text-slate-500 hover:bg-slate-100 hover:text-slate-800', '×')
  shut.type = 'button'
  shut.setAttribute('aria-label', 'Close')
  const body = el('div', 'min-h-0 flex-1 overflow-auto bg-slate-100 p-3')
  const note = el('p', 'py-16 text-center text-sm text-slate-500', 'Loading…')
  body.append(note)
  head.append(title, prn, save, shut)
  const go = (i) => {
    const n = (i + items.length) % items.length
    viewFile({ ...items[n], items, index: n })
  }
  if (many) {
    const nav = el('div', 'flex items-center gap-1')
    const prev = el('button', 'flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-lg text-slate-700 hover:bg-slate-50', '‹')
    const next = el('button', 'flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-lg text-slate-700 hover:bg-slate-50', '›')
    prev.type = next.type = 'button'
    prev.setAttribute('aria-label', 'Previous')
    next.setAttribute('aria-label', 'Next')
    prev.onclick = () => go(index - 1)
    next.onclick = () => go(index + 1)
    nav.append(prev, el('span', 'min-w-12 text-center text-xs font-semibold tabular-nums text-slate-500', `${index + 1} / ${items.length}`), next)
    head.insertBefore(nav, prn)
    // big arrows at the sides of the picture
    body.classList.add('relative')
    const side = (label, dir, cls) => {
      const b = el('button', `absolute top-1/2 z-10 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-2xl text-white hover:bg-black/65 ${cls}`, label)
      b.type = 'button'
      b.setAttribute('aria-label', dir < 0 ? 'Previous' : 'Next')
      b.onclick = () => go(index + dir)
      return b
    }
    win.classList.add('relative')
    win.append(side('‹', -1, 'left-3'), side('›', 1, 'right-3'))
  }
  win.append(head, body)
  wrap.append(win)

  let closed = false
  const before = document.body.style.overflow
  // Esc closes only the viewer (a panel under it stays open)
  const key = (e) => {
    if (many && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.stopPropagation()
      e.preventDefault()
      return go(index + (e.key === 'ArrowLeft' ? -1 : 1))
    }
    if (e.key !== 'Escape') return
    e.stopPropagation()
    close()
  }
  function close() {
    if (closed) return
    closed = true
    window.removeEventListener('keydown', key, true)
    document.body.style.overflow = before
    wrap.remove()
    if (current?.close === close) current = null
  }
  current = { close }
  shut.onclick = close
  wrap.addEventListener('mousedown', (e) => e.target === wrap && close())
  window.addEventListener('keydown', key, true)
  document.body.style.overflow = 'hidden'
  document.body.append(wrap)
  shut.focus()

  // the file itself, fetched once: shown, and saved by Download
  const file = fetch(url).then((r) => {
    if (!r.ok) throw new Error('The file could not be opened.')
    return r.blob()
  })
  // Print: straight to the print dialog (nothing is saved on the computer)
  prn.onclick = async () => {
    prn.disabled = true
    try {
      await printFile(await file, { name, pdf: isPdf })
    } catch (e) {
      window.alert(e.message || 'Could not print the file.')
    } finally {
      prn.disabled = false
    }
  }
  save.onclick = async () => {
    save.disabled = true
    try {
      const link = el('a')
      link.href = URL.createObjectURL(await file)
      link.download = /\.[a-z0-9]{2,5}$/i.test(name) ? name : `${name}.${isPdf ? 'pdf' : 'jpg'}`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10000)
    } catch (e) {
      note.textContent = e.message
    } finally {
      save.disabled = false
    }
  }

  const fail = (e) => {
    if (closed) return
    body.replaceChildren(el('p', 'py-16 text-center text-sm text-red-600', e?.message || 'The file could not be opened.'))
  }
  // a video (a case's phone clip): played here; a kind the browser cannot play: Download
  const isVideo = /\.(mp4|mov|webm|3gp|m4v)($|\?)/i.test(name) || /\.(mp4|mov|webm|3gp|m4v)($|\?)/i.test(url)
  if (isVideo) {
    prn.remove()
    const vid = el('video', 'mx-auto block max-h-full max-w-full rounded bg-black shadow')
    vid.controls = true
    vid.playsInline = true
    vid.preload = 'metadata'
    vid.onloadedmetadata = () => !closed && body.replaceChildren(vid)
    vid.onerror = () => fail(new Error('This video cannot play in the browser. Use Download to save it and play it on the computer.'))
    vid.src = url
    return close
  }
  if (!isPdf) {
    const img = el('img', 'mx-auto block max-h-full max-w-full rounded bg-white object-contain shadow')
    img.alt = name
    img.onload = () => !closed && body.replaceChildren(img)
    img.onerror = () => fail()
    img.src = url
    return close
  }
  ;(async () => {
    try {
      const data = await (await file).arrayBuffer()
      const { loadPdfJs } = await import('./ocr.js')
      const pdfjs = await loadPdfJs()
      const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise
      if (closed) return
      const pages = el('div', 'mx-auto flex max-w-4xl flex-col gap-3')
      body.replaceChildren(pages)
      const width = Math.min(pages.clientWidth || 800, 1100)
      for (let n = 1; n <= doc.numPages && !closed; n++) {
        const page = await doc.getPage(n)
        const base = page.getViewport({ scale: 1 })
        const scale = (width / base.width) * Math.min(window.devicePixelRatio || 1, 2)
        const view = page.getViewport({ scale })
        const canvas = el('canvas', 'block h-auto w-full rounded bg-white shadow')
        canvas.width = view.width
        canvas.height = view.height
        pages.append(canvas)
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: view }).promise
      }
    } catch {
      // the reader did not load (no internet to its CDN, an odd file): the browser's own PDF view
      if (closed) return
      try {
        const frame = el('iframe', 'h-full w-full rounded bg-white')
        frame.title = name
        frame.src = URL.createObjectURL(new Blob([await file], { type: 'application/pdf' }))
        body.replaceChildren(frame)
      } catch (e) {
        fail(e)
      }
    }
  })()
  return close
}

/**
 * Print a picture or a PDF (a Blob, or a URL to fetch) straight away: the print dialog opens over
 * the page; nothing is downloaded. A PDF is printed page by page as pictures (up to 30 pages).
 */
export async function printFile(fileOrUrl, { name = 'Attachment', pdf } = {}) {
  const blob = typeof fileOrUrl === 'string' ? await fetch(fileOrUrl).then((r) => {
    if (!r.ok) throw new Error('The file could not be opened.')
    return r.blob()
  }) : fileOrUrl
  const isPdf = pdf ?? blob.type === 'application/pdf'
  let pics
  if (isPdf) {
    const { pdfPagesToImages } = await import('./ocr.js')
    pics = await pdfPagesToImages(blob, 30)
    if (!pics.length) throw new Error('This PDF could not be read for printing. Use Download, then print it.')
  } else {
    pics = [await new Promise((res, rej) => {
      const fr = new FileReader()
      fr.onload = () => res(fr.result)
      fr.onerror = () => rej(new Error('The file could not be read.'))
      fr.readAsDataURL(blob)
    })]
  }
  const safe = String(name).replace(/[<>&"]/g, '')
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${safe}</title><style>
    @page { margin: 0; }
    html, body { margin: 0; }
    .p { box-sizing: border-box; display: flex; align-items: center; justify-content: center; height: 100vh; padding: 8mm; page-break-after: always; break-after: page; }
    .p:last-child { page-break-after: auto; break-after: auto; }
    img { max-width: 100%; max-height: 100%; object-fit: contain; }
  </style></head><body>${pics.map((src) => `<div class="p"><img src="${src}"></div>`).join('')}</body></html>`
  const { printHtml } = await import('./printFrame.js')
  return printHtml(html)
}

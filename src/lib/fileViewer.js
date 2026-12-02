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

export function viewFile({ url, name = 'Attachment', pdf }) {
  if (current) current.close()
  const isPdf = pdf ?? (/\.pdf$/i.test(name) || /\.pdf($|\?)/i.test(url) || url.startsWith('data:application/pdf'))
  const wrap = el('div', 'fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/70 p-0 sm:p-6')
  wrap.setAttribute('role', 'dialog')
  wrap.setAttribute('aria-modal', 'true')
  wrap.setAttribute('aria-label', name)
  const win = el('div', 'flex h-full w-full max-w-5xl flex-col overflow-hidden bg-white shadow-2xl sm:h-[92dvh] sm:rounded-2xl')
  const head = el('div', 'flex items-center gap-2 border-b border-slate-200 px-4 py-2.5')
  const title = el('p', 'min-w-0 flex-1 truncate text-sm font-semibold text-slate-800', name)
  const save = el('button', 'inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50', 'Download')
  save.type = 'button'
  const shut = el('button', 'flex h-9 w-9 items-center justify-center rounded-lg text-xl leading-none text-slate-500 hover:bg-slate-100 hover:text-slate-800', '×')
  shut.type = 'button'
  shut.setAttribute('aria-label', 'Close')
  const body = el('div', 'min-h-0 flex-1 overflow-auto bg-slate-100 p-3')
  const note = el('p', 'py-16 text-center text-sm text-slate-500', 'Loading…')
  body.append(note)
  head.append(title, save, shut)
  win.append(head, body)
  wrap.append(win)

  let closed = false
  const before = document.body.style.overflow
  const key = (e) => e.key === 'Escape' && close()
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

import { useEffect, useRef, useState } from 'react'
import { Spinner } from '../ui.jsx'
import { IconImage } from '../icons.jsx'
import { signRecordPhotos } from '../../lib/diesel.js'

// The photos of one fuel record in a window over the page, one at a time:
// < > (or the arrow keys, or a swipe on a phone) go to the previous / next
// photo; the small pictures below jump to one. Close: ×, Esc or a click outside.
// `photos` = [{ path, label }] (see recordPhotos), `start` = index shown first.
export function PhotoGallery({ photos, start = 0, title, onClose }) {
  const [i, setI] = useState(start)
  const [urls, setUrls] = useState(null)
  const [error, setError] = useState('')
  const touch = useRef(null)
  const n = photos.length
  const go = (d) => setI((x) => (x + d + n) % n)

  const key = photos.map((p) => p.path).join('|')
  useEffect(() => {
    signRecordPhotos(key.split('|'))
      .then(setUrls)
      .catch((e) => setError(e.message))
  }, [key])
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft') go(-1)
      if (e.key === 'ArrowRight') go(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  const photo = photos[i]
  const arrow = 'absolute top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-3xl font-bold text-slate-800 shadow-lg hover:bg-white disabled:opacity-30'
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/75 p-0 sm:p-6" onClick={onClose} role="dialog" aria-modal="true" aria-label={title || 'Photos'}>
      <div className="flex h-full w-full max-w-4xl flex-col overflow-hidden bg-white shadow-2xl sm:h-[92dvh] sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-2.5">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">
            {title ? `${title} · ` : ''}
            {photo?.label}
            <span className="ml-2 font-normal text-slate-500">
              {i + 1} / {n}
            </span>
          </p>
          {urls?.[photo?.path] && (
            <a href={urls[photo.path]} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              Open full size
            </a>
          )}
          <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-lg text-xl leading-none text-slate-500 hover:bg-slate-100 hover:text-slate-800" aria-label="Close">
            ×
          </button>
        </div>

        <div
          className="relative min-h-0 flex-1 bg-slate-900"
          onTouchStart={(e) => (touch.current = e.touches[0].clientX)}
          onTouchEnd={(e) => {
            const dx = e.changedTouches[0].clientX - (touch.current ?? 0)
            if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1)
          }}
        >
          {error ? (
            <p className="flex h-full items-center justify-center p-6 text-center text-sm text-red-200">{error}</p>
          ) : !urls ? (
            <div className="flex h-full items-center justify-center text-white">
              <Spinner className="h-8 w-8" />
            </div>
          ) : (
            <img key={photo.path} src={urls[photo.path]} alt={photo.label} className="h-full w-full object-contain" />
          )}
          {n > 1 && (
            <>
              <button type="button" onClick={() => go(-1)} className={`${arrow} left-3`} aria-label="Previous photo">
                ‹
              </button>
              <button type="button" onClick={() => go(1)} className={`${arrow} right-3`} aria-label="Next photo">
                ›
              </button>
            </>
          )}
        </div>

        {n > 1 && (
          <div className="flex justify-center gap-2 border-t border-slate-200 bg-white p-2">
            {photos.map((p, k) => (
              <button
                key={p.path}
                type="button"
                onClick={() => setI(k)}
                aria-label={p.label}
                className={`relative h-16 w-20 overflow-hidden rounded-lg border-2 bg-slate-100 ${k === i ? 'border-brand' : 'border-transparent opacity-70 hover:opacity-100'}`}
              >
                {urls?.[p.path] ? <img src={urls[p.path]} alt="" className="h-full w-full object-cover" /> : <IconImage width={18} height={18} className="m-auto text-slate-400" />}
                <span className="absolute inset-x-0 bottom-0 bg-black/55 px-1 text-[10px] font-semibold text-white">{p.label.split(' (')[0]}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** Small pictures of a record's photos (for the edit window); a click opens the gallery there. */
export function PhotoStrip({ photos, onOpen }) {
  const [urls, setUrls] = useState({})
  // Signed once per set of photos (not on every redraw of the window around it)
  const key = photos.map((p) => p.path).join('|')
  useEffect(() => {
    signRecordPhotos(key.split('|'))
      .then(setUrls)
      .catch(() => setUrls({}))
  }, [key])
  return (
    <div className="grid grid-cols-3 gap-2">
      {photos.map((p, k) => (
        <button key={p.path} type="button" onClick={() => onOpen(k)} className="relative h-24 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 hover:border-brand" title={`View ${p.label}`}>
          {urls[p.path] ? <img src={urls[p.path]} alt={p.label} className="h-full w-full object-cover" /> : <IconImage width={20} height={20} className="m-auto text-slate-400" />}
          <span className="absolute inset-x-0 bottom-0 bg-black/55 px-1 py-0.5 text-[11px] font-semibold text-white">{p.label.split(' (')[0]}</span>
        </button>
      ))}
    </div>
  )
}

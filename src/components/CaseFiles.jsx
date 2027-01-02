import { useEffect, useState } from 'react'
import { isVideo, signCaseFiles } from '../lib/cmms.js'
import { viewFile } from '../lib/fileViewer.js'
import { IconImage } from './icons.jsx'

// The photos / videos / files sent with a case (Worker CMMS: attachments = [{ kind, path }]).
// Each opens in the file viewer (a video plays there).
export const filePath = (a) => (typeof a === 'string' ? a : a?.path) || ''
const fileName = (path, i) => `Case file ${i + 1}${(path.match(/\.[a-z0-9]{2,5}$/i) || [''])[0]}`

// every file of the case in the viewer, so ‹ › go from one to the next
const gallery = (paths, urls, index) => {
  const items = paths.map((p, i) => ({ url: urls[p], name: fileName(p, i) })).filter((x) => x.url)
  return { items, index: Math.max(0, items.findIndex((x) => x.url === urls[paths[index]])) }
}

/** Open one of a case's files in the viewer. */
export async function openCaseFile(attachments, index = 0) {
  const paths = (attachments || []).map(filePath).filter(Boolean)
  const path = paths[index]
  if (!path) return
  const urls = await signCaseFiles(paths)
  if (!urls[path]) return window.alert('The file could not be opened.')
  viewFile({ url: urls[path], name: fileName(path, index), ...gallery(paths, urls, index) })
}

export function CaseFiles({ attachments, size = 'h-20 w-20' }) {
  const paths = (attachments || []).map(filePath).filter(Boolean)
  const [urls, setUrls] = useState({})
  const key = paths.join('|')
  useEffect(() => {
    let live = true
    signCaseFiles(paths).then((m) => live && setUrls(m))
    return () => {
      live = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!paths.length) return null
  return (
    <div className="flex flex-wrap gap-2">
      {paths.map((p, i) => (
        <button
          key={p}
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            if (urls[p]) viewFile({ url: urls[p], name: fileName(p, i), ...gallery(paths, urls, i) })
          }}
          title={isVideo(p) ? 'Play the video' : 'Open the photo'}
          className={`relative flex ${size} shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100 text-slate-500 ring-1 ring-slate-200 hover:ring-brand`}
        >
          {isVideo(p) ? (
            <>
              {urls[p] && <video src={`${urls[p]}#t=0.5`} muted playsInline preload="metadata" className="h-full w-full object-cover" />}
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 pl-0.5 text-sm text-white">▶</span>
              </span>
            </>
          ) : urls[p] ? (
            <img src={urls[p]} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <IconImage width={18} height={18} />
          )}
        </button>
      ))}
    </div>
  )
}

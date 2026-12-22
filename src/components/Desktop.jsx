import { useRef, useState } from 'react'
import { ModuleTile, TileGrid } from './ModuleTile.jsx'
import { useWindows } from './Windows.jsx'
import { IconChevron } from './icons.jsx'

// A "desktop" of module icons; clicking one opens the module's page.
// modules: [{ key, label, Icon, path, href?, disabled?, note? }]. A GROUP is { key, label, Icon,
// items: [modules] }: one larger icon that rolls out its modules when the mouse comes near it (a
// tap on a phone); a group with one module shows that module's icon instead.
export function Desktop({ modules, orderKey }) {
  const { open } = useWindows()
  const list = modules
    .map((m) => (m.items ? (m.items.length === 1 ? m.items[0] : m.items.length ? m : null) : m))
    .filter(Boolean)
  return (
    <div className="pt-2 sm:pt-6">
      <TileGrid orderKey={orderKey}>
        {list.map((m) =>
          m.items ? (
            <GroupTile key={m.key} group={m} open={open} />
          ) : (
            <ModuleTile key={m.key} onClick={m.disabled ? undefined : () => open(m)} label={m.label} Icon={m.Icon} disabled={m.disabled} note={m.note} />
          )
        )}
      </TileGrid>
    </div>
  )
}

function GroupTile({ group, open }) {
  const [out, setOut] = useState(false)
  const timer = useRef(null)
  const show = () => {
    clearTimeout(timer.current)
    setOut(true)
  }
  const hide = () => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOut(false), 180)
  }
  return (
    // the padding is the "near" area: the mouse reaching it rolls the modules out
    <div className="relative -m-3 p-3" onMouseEnter={show} onMouseLeave={hide}>
      <ModuleTile
        onClick={() => setOut((o) => !o)}
        label={group.label}
        Icon={group.Icon}
        size="lg"
        badge={<span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-800 px-1 text-[10px] font-bold text-white ring-2 ring-white">{group.items.length}</span>}
      />
      <div
        className={`absolute bottom-full left-1/2 z-30 -translate-x-1/2 pb-1 transition duration-200 ${out ? 'pointer-events-auto translate-y-0 scale-100 opacity-100' : 'pointer-events-none translate-y-2 scale-90 opacity-0'}`}
      >
        <div className="flex gap-2 rounded-3xl border border-white bg-white/95 p-3 shadow-xl backdrop-blur">
          {group.items.map((m, i) => (
            <div key={m.key} className="transition duration-300" style={{ transitionDelay: out ? `${i * 50}ms` : '0ms', transform: out ? 'none' : 'translateY(8px)' }}>
              <ModuleTile onClick={() => open(m)} label={m.label} Icon={m.Icon} size="sm" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * Modules as a list of wide buttons, top to bottom: icon on the left, the
 * module name beside it, an arrow on the right. Each opens in a window.
 * Press and hold one to move the buttons into another order (remembered
 * per user in this browser, under orderKey). modules: as for Desktop.
 */
export function ModuleList({ modules, orderKey, columns = 1, onOpen }) {
  const { open } = useWindows()
  return (
    <div className={columns === 2 ? 'pt-0' : 'pt-2 sm:pt-8'}>
      <TileGrid orderKey={orderKey} layout={columns === 2 ? 'list2' : 'list'}>
        {modules.map((m) => (
          <ModuleRow key={m.key} m={m} onOpen={() => (onOpen ? onOpen(m) : open(m))} />
        ))}
      </TileGrid>
    </div>
  )
}

function ModuleRow({ m, onOpen }) {
  const name = String(m.label).replace(/\n/g, ' ')
  const inner = (
    <>
      <m.Icon className="block h-12 w-12 shrink-0" />
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-base font-semibold tracking-tight text-slate-800">{name}</span>
        {m.note && <span className="block text-xs font-medium text-slate-400">{m.note}</span>}
      </span>
      {!m.disabled && <IconChevron width={20} height={20} className="shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand" />}
    </>
  )
  const cls = 'flex h-[72px] w-full select-none items-center gap-4 rounded-2xl border px-4 shadow-sm'
  return m.disabled ? (
    <div className={`${cls} border-slate-200 bg-white/50 opacity-60 grayscale`} aria-disabled="true">
      {inner}
    </div>
  ) : (
    <button
      type="button"
      onClick={onOpen}
      draggable={false}
      className={`${cls} group border-white bg-white/90 transition hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 active:scale-[0.99]`}
    >
      {inner}
    </button>
  )
}

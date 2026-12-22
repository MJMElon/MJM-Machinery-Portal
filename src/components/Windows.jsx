import { createContext, useCallback, useContext } from 'react'
import { useNavigate } from 'react-router-dom'

/**
 * Opening a module. There are no module windows any more: as in Fuel Manage, one module is one
 * page; open() goes to its page and the top bar's back button returns to the page before it.
 * A module with `href` (an outside app, e.g. MachTrek) opens in a new tab.
 * A module is { key, label, Icon, path, href? }.
 */
const Ctx = createContext({ open: () => {} })
export const useWindows = () => useContext(Ctx)

export function WindowsProvider({ children }) {
  const navigate = useNavigate()
  const open = useCallback(
    (m) => {
      if (m.href) return window.open(m.href, '_blank', 'noopener')
      if (m.path) navigate(m.path)
    },
    [navigate]
  )
  return <Ctx.Provider value={{ open }}>{children}</Ctx.Provider>
}

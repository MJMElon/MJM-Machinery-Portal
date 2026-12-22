import { createContext, useContext } from 'react'

// MachTrek has no login of its own any more. The host page (CMMS 2 office
// portal, or Worker CMMS opened from Mantap / CMMS 2) has already signed the
// person in and tells MachTrek who they are:
//   { role: 'admin' | 'siteadmin' | 'operator',
//     operatorId, operatorName,   the signed-in user (operator records use the same id)
//     companyId, companyName,     the company picked in the host
//     name }
const AuthContext = createContext(null)

export function MachTrekAuth({ user, children }) {
  const value = {
    user,
    ready: true,
    isAdmin: user?.role === 'admin',
    isSiteAdmin: user?.role === 'siteadmin',
    isOperator: user?.role === 'operator'
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('MachTrek pages must be inside <MachTrekAuth>')
  return ctx
}

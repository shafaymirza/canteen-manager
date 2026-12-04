import { createContext, useContext } from 'react'
import type { SessionUser } from '@shared/api'
import type { Permission } from '@shared/permissions'
import type { SettingsMap } from '@shared/settings'

export interface Session {
  user: SessionUser
  settings: SettingsMap
  setUser: (u: SessionUser | null) => void
  signOut: (reason?: string) => Promise<void>
  reloadSettings: () => void
}

export const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const s = useContext(SessionContext)
  if (!s) throw new Error('useSession outside SessionContext')
  return s
}

/** For hiding buttons and menus only — the main process enforces the real check. */
export const can = (user: SessionUser, ...any: Permission[]): boolean => any.some((p) => user.permissions.includes(p))

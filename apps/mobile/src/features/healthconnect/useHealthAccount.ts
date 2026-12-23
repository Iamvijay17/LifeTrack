import { useContext, useMemo } from 'react'
import { closedModules } from '@lifetrack/core/moduleLocks'
import { useSettings } from '../../hooks/useSettings'
import { useAuth } from '../../providers/AuthProvider'
import { SecurityContext } from '../security/SecurityProvider'
import type { Account } from './service'

// Who may be written to right now, asked again at the moment of writing. One value for the app, because a sync outlives the screen that started it.
const gate = { userId: null as string | null, locked: true }
/** The signed-in app is gone from the screen (signed out, or the app lock replaced it): a sync still running must not write. */
export const closeGate = () => { gate.userId = null; gate.locked = true }

/**
 * Who an import is for, or null until the account's own time zone has loaded. `locked` follows the Health module lock: while it is closed nothing is read
 * from the phone and nothing is written (the database refuses it too). Under the whole-app lock the app is not mounted, see closeGate.
 */
export function useHealthAccount(): { account: Account | null; locked: boolean } {
  const { session } = useAuth()
  const { settings, row } = useSettings()
  const security = useContext(SecurityContext)
  const userId = session?.user?.id ?? null
  const locked = !!security?.locked || closedModules(security?.state).includes('health')
  gate.userId = userId
  gate.locked = locked
  const tz = settings.timezone
  const ready = !!row
  const account = useMemo<Account | null>(() => (userId && ready ? {
    userId,
    tz,
    active: () => (gate.userId !== userId ? 'signed_out' : gate.locked ? 'locked' : 'ok'),
  } : null), [userId, ready, tz])
  return { account, locked }
}

import { restTimer } from '../features/fitness/useRestTimer'
import { pushService, snoozeAlerts, timerNotifier } from '../features/notifications'
import { quickLogs } from '../features/quicklog'
import { recentSearches } from '../features/search'
import { forgetBannerState, stopBannerStore } from '../features/smart/state'
import { savedCopy } from '../data/savedCopyDevice'
import { authService } from './supabase'

/** Sign out, first removing this device's push token from the account so the next user on a shared phone never receives it. */
export async function signOutCleanly() {
  // Best effort and bounded: an offline phone must still be able to sign out.
  await Promise.race([pushService.unregister().catch(() => {}), new Promise((r) => setTimeout(r, 3000))])
  await quickLogs.signOut().catch(() => {}) // the next person on a shared phone must not get this person's reminders (or log water into their account)
  await snoozeAlerts.signOut().catch(() => {}) // the same for their snoozed notifications
  // Neither may a timer end on the next person's screen. The focus timer itself stays, under its own account, and is saved when they are back.
  await timerNotifier.sync(null).catch(() => {})
  restTimer.skip()
  await recentSearches.wipe() // never throws
  // This phone keeps nothing about what the person dismissed or skipped (it stays on their account for next time).
  const id = (await authService!.getSession().catch(() => null))?.user?.id
  stopBannerStore()
  if (id) await forgetBannerState(id)
  await savedCopy.wipe() // the rows saved for a fast start, and their key
  await authService!.signOut()
}

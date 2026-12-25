import { sync } from '../../data/syncDevice'
import { signOutCleanly } from '../../lib/signOut'
import { confirm } from '../../ui/confirm'
import { signOutWarning } from './words'

/** What to say before this person leaves the phone: null when all their changes are saved. That it could not be counted keeps nobody from signing out. */
export const warningFor = async (uid: string | null | undefined) => signOutWarning(uid ? await sync.count(uid).catch(() => 0) : 0)

/** The person tapped "Sign out". Asks first when changes made without a connection would stay behind on this phone. */
export async function askAndSignOut(uid: string | null | undefined): Promise<void> {
  const warning = await warningFor(uid)
  if (warning && !(await confirm(warning.title, warning.message, 'Sign out'))) return
  await signOutCleanly().catch(() => {})
}

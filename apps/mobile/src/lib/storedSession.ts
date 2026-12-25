import type { Session, SupabaseClient } from '@supabase/supabase-js'

// The sign-in as it is kept on this phone, read without the library's help. After an hour a sign-in has to be renewed, and the library does that before it says
// anything. Without a connection it gives up after 25 seconds, and then says that nobody is signed in: too late and not true, for opening the app with.

interface Storage { getItem(key: string): Promise<string | null>; removeItem(key: string): Promise<void> }
/** Not on the library's public side. tests/storedSession.test.ts runs with the real library, and fails when one of these gets another name or meaning. */
interface Inside { storageKey: string; lastRefreshFailure: unknown }

export function createStoredSession({ auth }: Pick<SupabaseClient, 'auth'>, storage: Storage) {
  const inside = auth as unknown as Inside
  return {
    /** The sign-in on this phone, also when it has run out. Null when there is none, or it cannot be read. */
    async read(): Promise<Session | null> {
      try {
        const s = JSON.parse((await storage.getItem(inside.storageKey)) ?? 'null')
        return s?.access_token && s.refresh_token && typeof s.user?.id === 'string' ? s : null
      } catch {
        return null
      }
    },
    /** For signing out without a connection: the library would try to renew it first. */
    remove: () => storage.removeItem(inside.storageKey),
    /** After a renewal that failed, the library does not try again for a minute, and every request fails meanwhile. This ends that. */
    renewAgain() { inside.lastRefreshFailure = null },
  }
}
export type StoredSession = ReturnType<typeof createStoredSession>

export interface SignInSource {
  stored: () => Promise<Session | null>
  /** The library's word. Rejects when it cannot say, for want of a connection. */
  getSession: () => Promise<Session | null>
  onChange: (cb: (event: string, session: Session | null) => void) => () => void
}
/**
 * Tells who is signed in: at once from what is kept on this phone, and from then on whatever the library says. `signedOut`: it is certain that nobody is, as
 * opposed to not known. Returns how to stop.
 */
export function watchSignIn({ stored, getSession, onChange }: SignInSource, tell: (session: Session | null, signedOut: boolean) => void): () => void {
  let heard = false // from the library, or stopped
  const off = onChange((event, session) => {
    // "Nobody" without a sign-out only means that the sign-in could not be renewed.
    if (!session && event !== 'SIGNED_OUT') return
    heard = true
    tell(session, !session)
  })
  const say = (session: Session | null, signedOut: boolean) => { if (!heard) tell(session, signedOut) }
  void stored().then((session) => {
    if (session) return say(session, false)
    return getSession().then((s) => say(s, !s), () => say(null, false))
  })
  return () => { heard = true; off() }
}

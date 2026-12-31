import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { auth } from '@/services/auth'
import { setUserId } from '@/services/session'
import { resetStore, startSync, stopSync } from './store'
import * as offline from '@/sync'
import { lastAnswer, lockOwed } from '@/features/security/lastAnswer'

const Ctx = createContext(null)
/** How long the sign-in library may take before the sign-in kept in this browser is used. */
const STORED_AFTER_MS = 5_000

// Did this page load come from the emailed password-reset link (PKCE `?code=`, or an older `#...type=recovery`)? Read once, before the auth
// client consumes the URL, because the PASSWORD_RECOVERY event can fire before anyone listens. Only such a visit may set a password without
// the current one (see ResetPasswordPage).
const ARRIVED_FROM_RESET_LINK =
  typeof window !== 'undefined' &&
  window.location.pathname.startsWith('/reset-password') &&
  (/[?&]code=/.test(window.location.search) || /type=recovery/.test(window.location.hash))

// Conveniences kept per account in this browser that say something about the person: the titles of what they opened lately, what they searched for, which
// actions they use, what they dismissed and skipped (the account keeps that one). A shared browser keeps none of them after a sign-out, whoever's they
// are. What stays: the nudge memory, which has no words in it, and a running focus timer, which goes on when they are back.
const PERSONAL = ['recents', 'search:queries', 'usage', 'banners'].map((k) => `lifetrack:${k}:`)
const forgetOnSignOut = () => {
  try {
    for (const key of Object.keys(localStorage)) if (PERSONAL.some((p) => key.startsWith(p))) localStorage.removeItem(key)
  } catch {
    /* storage unavailable: nothing was kept */
  }
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined) // undefined = still resolving
  const [recovery, setRecovery] = useState(ARRIVED_FROM_RESET_LINK)
  const [realtime, setRealtime] = useState('CONNECTING')
  const lastUser = useRef(null)

  useEffect(() => {
    let alive = true
    let heard = false // from the library, who is signed in
    const say = (s) => {
      if (!alive || heard) return
      lastUser.current = s?.user?.id ?? null
      setUserId(lastUser.current)
      setSession(s)
    }
    // A sign-in that has run out is renewed before the library says anything. Without a connection that takes 25 seconds, and then it says "nobody": what is
    // kept in this browser knows better. A sign-in the server no longer accepts is removed there, and told as SIGNED_OUT.
    const stored = () => (ARRIVED_FROM_RESET_LINK ? null : (auth.stored?.() ?? null))
    const early = setTimeout(
      () => {
        const s = stored()
        if (s) say(s)
      },
      navigator.onLine === false ? 0 : STORED_AFTER_MS,
    )
    auth
      .getSession()
      .then((s) => s ?? stored())
      .catch(stored)
      .then((s) => {
        clearTimeout(early)
        say(s)
      })
    const off = auth.onChange((event, s) => {
      if (!s && event !== 'SIGNED_OUT') return // "nobody" without a sign-out only means that the sign-in could not be renewed
      heard = true
      const id = s?.user?.id ?? null
      const changed = id !== lastUser.current
      if (event === 'SIGNED_OUT') {
        // Also when nobody was signed in here yet: the sign-in may have been ended elsewhere while LifeTrack was closed.
        forgetOnSignOut()
        lastAnswer.forget()
        lockOwed.clear()
        void offline.forgetCache() // the saved copy of the person's data does not outlive their session (unsent changes are kept, encrypted, for their next sign-in)
      }
      lastUser.current = id
      setUserId(id)
      if (changed) resetStore()
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
      // A silent token refresh keeps the same user: don't hand the whole tree a new session object every hour.
      setSession((prev) => (!changed && event === 'TOKEN_REFRESHED' && prev ? prev : s))
    })
    return () => {
      alive = false
      clearTimeout(early)
      off()
    }
  }, [])

  const userId = session?.user?.id
  useEffect(() => {
    if (!userId) {
      stopSync()
      offline.stop()
      return
    }
    startSync(setRealtime)
    void offline.start(userId)
    return () => {
      stopSync()
      offline.stop()
    }
  }, [userId])

  const value = useMemo(
    () => ({
      session,
      user: session?.user ?? null,
      loading: session === undefined,
      recovery,
      clearRecovery: () => setRecovery(false),
      realtime,
      displayName: session?.user?.user_metadata?.display_name || session?.user?.email?.split('@')[0] || '',
    }),
    [session, recovery, realtime],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useAuth = () => useContext(Ctx)

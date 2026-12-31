import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppState } from 'react-native'
import type { Session } from '@supabase/supabase-js'
import { setUserId } from '@lifetrack/data'
import { watchSignIn } from '../lib/storedSession'
import { errorLog } from '../lib/errors'
import { authService, storedSession, supabase } from '../lib/supabase'
import { queryClient } from '../data/client'
import { savedCopy } from '../data/savedCopyDevice'
import { sync } from '../data/syncDevice'
import { recentSearches } from '../features/search'
import { lastAnswer } from '../features/security/lastAnswerDevice'

interface AuthValue {
  session: Session | null; loading: boolean; email: string; displayName: string
  /** They came by the link from the "reset password" email: the one sign-in that may set a password without the current one. */
  recovery: boolean; setRecovery: (on: boolean) => void
}
const Ctx = createContext<AuthValue>({ session: null, loading: true, email: '', displayName: '', recovery: false, setRecovery: () => {} })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [recovery, setRecovery] = useState(false)
  const lastUser = useRef<string | null>(null)

  useEffect(() => {
    const sb = supabase
    if (!authService || !sb) { setSession(null); return }
    // At once from what is kept on this phone, so the app can be opened without a connection; then the library's news: TOKEN_REFRESHED, SIGNED_OUT (also when
    // the server no longer accepts the sign-in)…
    const source = { stored: async () => storedSession?.read() ?? null, getSession: authService.getSession, onChange: authService.onChange }
    const off = watchSignIn(source, (s, signedOut) => {
      const id = s?.user?.id ?? null
      setUserId(id)
      // The rows saved on this phone: a different person's are removed before theirs are used. Really signed out (not just unable to renew the sign-in
      // without a connection) removes everything, also when the app was closed before an earlier sign-out had finished.
      if (id || !signedOut) savedCopy.setOwner(id)
      else { void savedCopy.wipe(); void lastAnswer.forget(); void recentSearches.wipe() }
      if (!id && signedOut && lastUser.current) void errorLog.wipe() // not at a start without a sign-in: an error from there is still to be sent
      sync.setOwner(id) // changes that were not sent yet stay on the phone, whatever happened: they are this account's, and go out when it is back
      // A different (or no) user must never see the previous user's cached rows.
      if (id !== lastUser.current) { lastUser.current = id; queryClient.clear() }
      if (!id) setRecovery(false)
      setSession(s)
    })
    // Tokens refresh only while the app is in the foreground.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') sb.auth.startAutoRefresh()
      else sb.auth.stopAutoRefresh()
    })
    if (AppState.currentState === 'active') sb.auth.startAutoRefresh()
    return () => { off(); sub.remove(); sb.auth.stopAutoRefresh() }
  }, [])

  const value = useMemo<AuthValue>(() => ({
    session: session ?? null,
    loading: session === undefined,
    email: session?.user?.email ?? '',
    displayName: (session?.user?.user_metadata?.display_name as string | undefined) || session?.user?.email?.split('@')[0] || '',
    recovery,
    setRecovery,
  }), [session, recovery])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
export const useAuth = () => useContext(Ctx)

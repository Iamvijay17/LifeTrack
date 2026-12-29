import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { isNotInstalled, isSessionEnded } from '@lifetrack/data'
import { closedModules, tableClosed } from '@lifetrack/core/moduleLocks'
import { classifyError } from '@lifetrack/core/offlineSync'
import { refetchLoaded, resetStore } from '@/hooks/store'
import { allowCopies, forgetCache, resume, setClosedTables, setNoAnswer } from '@/sync'
import { useAuth } from '@/hooks/useAuth'
import { explainPasskeyError, getPasskey, passkeySupport } from '@/lib/webauthn'
import { auth } from '@/services/auth'
import { toAppError } from '@/services/errors'
import { security } from '@/services/security'
import { lastAnswer, lockOwed } from './lastAnswer'

// This provider DISPLAYS the lock; it does not decide it. `locked` is whatever the server last said (the database, in production), and the
// sensitive tables refuse locked sessions regardless of anything here. What lives here is the behaviour around it: locking when the user goes
// quiet or leaves, keeping the server's unlock window alive while they are active, and telling other tabs.
//
// Without an answer the app stays closed, with one exception, so that it can be used without a connection: if the server's last word for this account in this
// browser was that it has no app lock (lastAnswer.js), it opens ('unchecked'), and the server is asked again until it answers. The phone does the same.

const Ctx = createContext(null)
export const useSecurity = () => useContext(Ctx)

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll']
const TICK_MS = 5_000
const CHANNEL = 'lifetrack-security'
const msFor = (s) => s * 1000
/** How long the first answer may take before the last one decides whether the app opens. */
const OPEN_AFTER_MS = 5_000
/** The pauses between the questions while there is no answer. */
const ASK_AGAIN_MS = [5_000, 10_000, 20_000, 30_000]
const offline = () => navigator.onLine === false
/** No connection, or a server that is out of order. Any other failure is an answer, only not one about the lock, and never opens the app. */
const nobodyAnswered = (e) => ['network', 'transient'].includes(classifyError(toAppError(e)))
const isAllOpen = (state) => !!state && !state.locked && !closedModules(state).length

export function SecurityProvider({ children }) {
  const { session, user } = useAuth() ?? {}
  const userId = user?.id ?? null
  // 'idle' = nobody signed in · 'loading' · 'ready' · 'unsupported' (database without migration 0012: behaves like before the feature)
  // 'unchecked' = no answer yet, open because there was no lock last time · 'error' = no answer yet, closed
  const [status, setStatus] = useState(userId ? 'loading' : 'idle')
  const lastUser = useRef(null)
  const [state, setState] = useState(null)
  const [error, setError] = useState(null)
  // The module an unlock prompt is open for (a key such as 'finance', or '*' for "any"), or null. The prompt itself is drawn by AppLockGate.
  const [unlockFor, setUnlockFor] = useState(null)
  const [support, setSupport] = useState({ supported: false, platform: false, reason: null })
  const stateRef = useRef(null)
  const locking = useRef(false) // while a lock request is in flight, an older "unlocked" answer must not flip the screen back
  const lastActivity = useRef(Date.now())
  const lastTouch = useRef(0)
  const hiddenAt = useRef(null)
  const channel = useRef(null)
  const answered = useRef(false) // has the server said, for this person, whether there is a lock?
  const asked = useRef(0) // questions are numbered…
  const before = useRef(0) // …and those up to this one were asked before the lock was switched on from here: "no lock" is then out of date
  const current = useRef(userId)
  current.current = userId

  /** No answer (yet): open on the server's last word, if that was "no app lock". */
  const openUnchecked = useCallback(() => {
    if (answered.current || !lastAnswer.has(current.current)) return false
    allowCopies(true)
    setNoAnswer(true)
    setError(null)
    setStatus('unchecked')
    return true
  }, [])

  const apply = useCallback((s) => {
    // The first answer: the copy kept on this device may be shown now, except when the app is locked and for modules that are closed.
    const shut = closedModules(s)
    setClosedTables((table) => tableClosed(shut, table))
    if (!stateRef.current) allowCopies(!s.locked)
    if (isAllOpen(s) && !isAllOpen(stateRef.current)) void resume() // changes that waited for the unlocking go to the account now
    stateRef.current = s
    setState(s)
    setStatus('ready')
    setError(null)
  }, [])

  const announce = useCallback((type) => channel.current?.postMessage({ type, userId }), [userId])

  /**
   * Asks the server where things stand. `firstLook` also tries the "just typed the password" shortcut, which the server grants only to a
   * session under a minute old that was never unlocked or locked; for any other session it changes nothing.
   */
  const refresh = useCallback(
    async ({ firstLook = false } = {}) => {
      if (!userId || locking.current) return stateRef.current
      const nr = ++asked.current
      const first = firstLook || !answered.current
      const heard = (noLock) => {
        answered.current = true
        lastAnswer.note(userId, noLock && nr > before.current)
      }
      try {
        if (lockOwed.has(userId)) {
          try {
            await security.lock()
          } catch (e) {
            if (nobodyAnswered(e)) throw e
          }
          if (current.current !== userId) return stateRef.current
          lockOwed.clear()
        }
        let s = await security.getState()
        if (s.locked && first) s = await security.unlockAfterLogin().catch(() => s)
        if (current.current !== userId) return stateRef.current // meant for somebody else
        heard(!s.appLockEnabled)
        apply(s)
        return s
      } catch (e) {
        if (current.current !== userId) return stateRef.current
        if (isSessionEnded(e)) {
          // Signed out from another device: the access token still works for a while, the session does not. Go back to the sign-in screen.
          lastAnswer.forget()
          if (!stateRef.current) {
            allowCopies(false)
            setStatus('loading') // open on an old word only: closed before the rest is tidied up
          }
          await auth.signOut().catch(() => {})
          return null
        }
        if (isNotInstalled(e)) {
          heard(true)
          stateRef.current = null
          setClosedTables(() => false) // no locks exist in this database
          allowCopies(true)
          setState(null)
          setStatus('unsupported')
          return null
        }
        // A blip while already running keeps what we know (the next heartbeat finds out). Never having heard from the server fails CLOSED,
        // unless its last word was that there is no lock.
        if (!answered.current && !(nobodyAnswered(e) && openUnchecked())) {
          setError(toAppError(e).message)
          setStatus('error')
        }
        return stateRef.current
      }
    },
    [userId, apply, openUnchecked],
  )

  // Signed out: the next person starts from "nothing may be shown" until the server has answered for them.
  useEffect(() => () => allowCopies(false), [])

  // Who is signed in, and which session: a new sign-in (even by the same user) starts a fresh look.
  useEffect(() => {
    if (!userId) {
      allowCopies(false)
      lastUser.current = null
      stateRef.current = null
      answered.current = false
      setState(null)
      setStatus('idle')
      return
    }
    if (lastUser.current !== userId) {
      // A different person: forget everything and show the loader. The same person with a new session object (a sign-in, a profile update)
      // is looked at again quietly, so the page they are on does not blink.
      lastUser.current = userId
      allowCopies(false)
      stateRef.current = null
      answered.current = false
      setState(null)
      setStatus('loading')
    }
    refresh({ firstLook: true })
  }, [userId, session, refresh])

  // The answer can be long in coming, or never come: without a connection the last one decides at once, otherwise after a few seconds.
  const waiting = !!userId && status === 'loading'
  useEffect(() => {
    if (!waiting) return
    const t = setTimeout(openUnchecked, offline() ? 0 : OPEN_AFTER_MS)
    return () => clearTimeout(t)
  }, [waiting, openUnchecked])

  // While there is no answer the server is asked again, later and later, and at once when the connection is back.
  const unanswered = !!userId && (status === 'unchecked' || status === 'error')
  const unchecked = !!userId && status === 'unchecked'
  useEffect(() => {
    if (!unchecked) return
    return () => setNoAnswer(false) // answered, closed or signed out
  }, [unchecked])
  // What is on the screen came from this device: load it again now that the server answers (with a lock, the screen is empty already).
  const wasUnchecked = useRef(false)
  useEffect(() => {
    if (wasUnchecked.current && (status === 'ready' || status === 'unsupported') && !stateRef.current?.locked) void refetchLoaded()
    wasUnchecked.current = status === 'unchecked'
  }, [status])
  useEffect(() => {
    if (!unanswered) return
    let timer
    let tries = 0
    const later = () => {
      timer = setTimeout(
        () => {
          if (!offline() && document.visibilityState !== 'hidden') {
            auth.renewAgain?.() // not every connection that comes back is announced
            void refresh()
          }
          later()
        },
        ASK_AGAIN_MS[Math.min(tries++, ASK_AGAIN_MS.length - 1)],
      )
    }
    const now = () => void refresh()
    later()
    window.addEventListener('online', now)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', now)
    }
  }, [unanswered, refresh])
  /** Call before switching the lock on: from then on nothing here may say "no lock", also when the answer to that request gets lost. */
  const expectLock = useCallback(() => {
    before.current = asked.current
    lastAnswer.forget()
  }, [])
  useEffect(() => {
    if (userId) passkeySupport().then(setSupport)
  }, [userId])

  // Other tabs: lock one, lock all.
  useEffect(() => {
    if (!userId || typeof BroadcastChannel === 'undefined') return
    const ch = new BroadcastChannel(CHANNEL)
    channel.current = ch
    ch.onmessage = (e) => e.data?.userId === userId && refresh()
    return () => {
      ch.close()
      channel.current = null
    }
  }, [userId, refresh])

  const locked = status === 'ready' && !!state?.locked
  const enabled = status === 'ready' && !!state?.appLockEnabled
  // With module locks the app is open and only the chosen modules are closed (see packages/core/src/moduleLocks.js).
  const closed = useMemo(() => (status === 'ready' ? closedModules(state) : []), [status, state])
  const closedKey = closed.join(',')
  const sessionUnlocked = status === 'ready' && !!state && state.sessionUnlocked !== false

  /** Locks now. The screen changes first; the server call follows. */
  const lockNow = useCallback(async () => {
    const now = stateRef.current
    if (!now?.appLockEnabled) return
    locking.current = true
    // The whole-app lock shows the lock screen; module locks close just their modules (the app stays open).
    apply({ ...now, locked: now.lockScope !== 'modules', sessionUnlocked: false })
    announce('lock')
    try {
      await security.lock()
      lockOwed.clear()
    } catch (e) {
      // It is told as soon as it can be reached. Until then this browser stays locked, whatever the server says: it would still call the app open.
      if (nobodyAnswered(e)) lockOwed.set(userId)
    } finally {
      locking.current = false
    }
  }, [apply, announce, userId])
  useEffect(() => {
    if (!userId) return
    const tell = () => lockOwed.has(userId) && !offline() && void refresh()
    const t = setInterval(tell, 30_000)
    window.addEventListener('online', tell)
    return () => {
      clearInterval(t)
      window.removeEventListener('online', tell)
    }
  }, [userId, refresh])

  // Locked means gone: nothing sensitive stays in memory behind the lock screen.
  useEffect(() => {
    if (!locked) return
    resetStore()
    void forgetCache() // and gone from the device's offline copy too
    toast.dismiss() // a reminder or a saved-entry toast could otherwise sit on top of the lock screen and show what is behind it
  }, [locked])

  // Module locks: when the set of closed modules changes (locked, unlocked, or a different choice), what was loaded is stale. Locking drops the
  // data of the modules that just closed; unlocking loads what the server now allows. The first answer starts from an empty store anyway.
  const seenClosed = useRef(null)
  useEffect(() => {
    if (status !== 'ready') return
    if (seenClosed.current !== null && seenClosed.current !== closedKey) {
      resetStore()
      void forgetCache()
      toast.dismiss()
    }
    seenClosed.current = closedKey
    if (!closedKey) setUnlockFor(null) // everything is open again: any prompt is done
  }, [status, closedKey])
  useEffect(() => {
    if (!userId) seenClosed.current = null
  }, [userId])

  const unlockWithPin = useCallback(async (pin) => {
    try {
      const r = await security.verifyPin(pin)
      if (r.signedOut) await auth.signOut().catch(() => {})
      return r
    } catch (e) {
      if (isSessionEnded(e)) await auth.signOut().catch(() => {})
      throw e
    }
  }, [])
  /** Fingerprint / face / device PIN through the browser, checked by the server. Resolves { ok } or { ok: false, cancelled, message }. */
  const unlockWithPasskey = useCallback(async () => {
    try {
      const options = await security.passkeys.beginAuthentication()
      const credential = await getPasskey(options)
      await security.passkeys.finishAuthentication(credential)
      return { ok: true }
    } catch (e) {
      if (e?.detail?.signed_out) await auth.signOut().catch(() => {})
      if (e?.name === 'NotAllowedError' || e?.name === 'AbortError') return { ok: false, ...explainPasskeyError(e) }
      return { ok: false, cancelled: false, message: toAppError(e).message, lockoutSeconds: e?.detail?.lockout_seconds ?? 0 }
    }
  }, [])
  /** Call after a successful unlock, once the success animation has played. */
  const finishUnlock = useCallback(async () => {
    locking.current = false
    lockOwed.clear() // the server has opened it for a PIN or a fingerprint
    const s = await refresh()
    announce('unlock')
    return s
  }, [refresh, announce])

  // ------------------------------------------------------------------ inactivity, leaving the app, heartbeat
  useEffect(() => {
    if (!enabled || locked || !sessionUnlocked) return // nothing is unlocked, so there is nothing to keep open
    const auto = state.autoLockSeconds

    const beat = (force = false) => {
      const now = Date.now()
      // Renew the server's window while the user is active, often enough that it never lapses under them.
      const every = Math.min(30_000, Math.max(10_000, msFor(auto) / 3))
      if (!force && now - lastTouch.current < every) return
      lastTouch.current = now
      security
        .touch()
        .then((still) => !still && !locking.current && refresh())
        .catch(() => {})
    }
    const onActivity = () => {
      lastActivity.current = Date.now()
      beat()
    }
    const tick = setInterval(() => {
      if (auto > 0 && Date.now() - lastActivity.current >= msFor(auto)) lockNow()
    }, TICK_MS)
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt.current = Date.now()
        if (auto === 0) lockNow() // "when I leave the app"
        return
      }
      const away = hiddenAt.current ? Date.now() - hiddenAt.current : 0
      hiddenAt.current = null
      // Coming back is not activity: the idle clock keeps counting from the last real tap, key press or scroll.
      if (auto > 0 && away >= msFor(auto)) lockNow()
      else refresh() // the server may have locked us meanwhile (another device, or its own window)
    }
    ACTIVITY_EVENTS.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true, capture: true }))
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onVisibility)
    lastActivity.current = Date.now()
    beat(true)
    return () => {
      clearInterval(tick)
      ACTIVITY_EVENTS.forEach((ev) => window.removeEventListener(ev, onActivity, { capture: true }))
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onVisibility)
    }
  }, [enabled, locked, sessionUnlocked, state?.autoLockSeconds, lockNow, refresh])

  const value = useMemo(
    () => ({
      status,
      state,
      error,
      enabled,
      locked,
      closed,
      sessionUnlocked,
      unlockFor,
      requestUnlock: (module = '*') => setUnlockFor(module),
      cancelUnlock: () => setUnlockFor(null),
      support,
      refresh,
      retry: () => {
        setStatus('loading')
        refresh({ firstLook: true })
      },
      lockNow,
      expectLock,
      unlockWithPin,
      unlockWithPasskey,
      finishUnlock,
      announce,
    }),
    [
      status,
      state,
      error,
      enabled,
      locked,
      closed,
      sessionUnlocked,
      unlockFor,
      support,
      refresh,
      lockNow,
      expectLock,
      unlockWithPin,
      unlockWithPasskey,
      finishUnlock,
      announce,
    ],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

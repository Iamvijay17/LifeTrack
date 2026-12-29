import { toAppError } from '@lifetrack/data'
import { classifyError } from '@lifetrack/core/offlineSync'
import { noAnswer } from '../../data/ask'
import type { Connection } from '../../data/connection'
import type { LockMemory } from './lastAnswer'
import { TICK_MS, heartbeatEvery, idleExpired, lockOnLeave, lockOnReturn, type PinResult, type SecurityState } from './lockPolicy'

// The behaviour of the app lock on a phone, without React: the same rules as the web's SecurityProvider (apps/web/src/features/security), written as a
// small state machine so they can be tested with a fake clock. The provider (SecurityProvider.tsx) only connects it to AppState, touches and the screen.
//
// This DISPLAYS the lock; it does not decide it. `locked` is whatever the server last said, and the sensitive tables refuse a locked session regardless of
// anything here. What lives here is the behaviour around that: locking when the person goes quiet or leaves, keeping the server's unlock window alive while
// they are active, and failing CLOSED (the app stays shut) when the server cannot be asked. With one exception, so that the app can be used without a
// connection: if the server's last word for this account on this phone was that it has no app lock (lastAnswer.ts), the app opens ('unchecked'), and the
// server is asked again until it answers.

/**
 * 'idle' nobody signed in · 'loading' first answer pending · 'ready' · 'unsupported' (a database without migration 0012: behaves like before the feature) ·
 * 'unchecked' no answer yet, open because there was no lock last time · 'error' no answer yet, closed
 */
export type LockStatus = 'idle' | 'loading' | 'ready' | 'unsupported' | 'unchecked' | 'error'
export interface LockSnapshot { status: LockStatus; state: SecurityState | null; error: string | null; locked: boolean; enabled: boolean }

export interface LockApi {
  getState(): Promise<SecurityState>
  unlockAfterLogin(): Promise<SecurityState>
  touch(): Promise<boolean>
  lock(): Promise<void>
  verifyPin(pin: string): Promise<PinResult>
}
export interface LockDeps {
  api: LockApi
  /** Ends the session (the server did, or this phone must). */
  signOut: () => Promise<void>
  isNotInstalled: (e: unknown) => boolean
  isSessionEnded: (e: unknown) => boolean
  /** Words for a person. */
  errorMessage: (e: unknown) => string
  /** What the server last said about the account on this phone. */
  memory: LockMemory
  connection: Pick<Connection, 'isDown' | 'subscribe' | 'whileUp'>
  now?: () => number
  /** Typing counts as activity, and the phone cannot see key presses: while the keyboard is up, the person is here. */
  keyboardVisible?: () => boolean
}

const IDLE: LockSnapshot = { status: 'idle', state: null, error: null, locked: false, enabled: false }
/**
 * Closed to this session? With the whole-app lock that is `locked`. With per-module locks (set on the web) the server reports `locked: false` yet still hides the
 * locked modules' rows (Finance shows empty), so the phone must ask for the PIN too: it has no per-module screens.
 */
const isClosed = (st: SecurityState | null) => !!st && (st.locked || (st.lockScope === 'modules' && st.sessionUnlocked === false))
const derive = (s: Omit<LockSnapshot, 'locked' | 'enabled'>): LockSnapshot => ({ ...s, locked: s.status === 'ready' && isClosed(s.state), enabled: s.status === 'ready' && !!s.state?.appLockEnabled })
const active = (s: LockSnapshot) => s.enabled && !s.locked

/** How long the first answer may take before the last one decides whether the app opens. */
export const OPEN_AFTER_MS = 5_000
/** The pauses between the questions while there is no answer. */
export const ASK_AGAIN_MS = [5_000, 10_000, 20_000, 30_000]
/** No connection, or a server that is out of order. Any other failure is an answer, only not one about the lock, and never opens the app. */
const nobodyAnswered = (e: unknown) => ['network', 'transient'].includes(classifyError(toAppError(e)))

export function createLockController(deps: LockDeps) {
  const now = deps.now ?? Date.now
  let snap: LockSnapshot = IDLE
  const listeners = new Set<() => void>()
  let userId: string | null = null
  let epoch = 0 // changes with the signed-in person: an answer meant for somebody else is dropped
  let asked = 0 // questions are numbered…
  let counts = 0 // …and an answer to one older than this is dropped: something newer is known
  let locking = false // while a lock request is in flight, nothing is asked: the answer could be from before it
  let owed = false // locked here, and the server has not heard of it: until it has, its "open" does not count
  let before = 0 // questions up to this one were asked before the lock was switched on from this phone
  let lastActivity = now()
  let lastTouch = 0
  let hiddenAt: number | null = null
  let held = 0 // system prompts open (a fingerprint sheet): the app going inactive is not "the person left"
  let ticker: ReturnType<typeof setInterval> | null = null

  const set = (next: Omit<LockSnapshot, 'locked' | 'enabled'>) => {
    snap = derive(next)
    listeners.forEach((l) => l())
  }
  const stopTicker = () => {
    if (ticker) clearInterval(ticker)
    ticker = null
  }
  /** Signed in, and the server has not said yet whether there is a lock. */
  const unanswered = () => userId !== null && !snap.state && snap.status !== 'unsupported'
  /** Open on its last word meanwhile. */
  const unchecked = () => snap.status === 'unchecked'

  /** Renews the server's window while the person is active, often enough that it never lapses under them. */
  function beat(force = false) {
    if (!active(snap)) return
    const t = now()
    if (!force && t - lastTouch < heartbeatEvery(snap.state!.autoLockSeconds)) return
    lastTouch = t
    deps.api
      .touch()
      .then((still) => { if (!still && !locking) void refresh() })
      .catch(() => {}) // a blip: the next beat finds out
  }
  function tick() {
    if (!active(snap) || held > 0) return
    if (deps.keyboardVisible?.()) noteActivity()
    if (idleExpired(snap.state!.autoLockSeconds, now(), lastActivity)) void lockNow()
  }
  function noteActivity() {
    lastActivity = now()
    beat()
  }

  /** Takes the server's answer as the truth and starts or stops the clocks to match. */
  function apply(state: SecurityState) {
    const was = active(snap)
    set({ status: 'ready', state, error: null })
    if (active(snap)) {
      if (!was) {
        lastActivity = now() // a fresh unlock starts a fresh idle clock
        beat(true)
      }
      ticker ??= setInterval(tick, TICK_MS)
    } else stopTicker()
  }

  /**
   * Asks the server where things stand. The first answer also tries the "just typed the password" shortcut, which the server grants only to a session under a
   * minute old that was never unlocked or locked; for any other session it changes nothing.
   */
  async function refresh({ firstLook = false }: { firstLook?: boolean } = {}): Promise<SecurityState | null> {
    if (!userId || locking) return snap.state
    const mine = epoch
    if (owed) {
      try {
        await deps.api.lock()
      } catch (e) {
        if (mine !== epoch) return snap.state
        if (nobodyAnswered(e)) { askAgain(); return snap.state }
      }
      if (mine !== epoch) return snap.state
      owed = false
    }
    const nr = ++asked
    const first = firstLook || unanswered()
    const outdated = () => mine !== epoch || nr < counts
    /** `noLock` is kept for the next time the app is opened without a connection. */
    const heard = (noLock: boolean) => {
      counts = nr
      stopAsking()
      void deps.memory.note(userId!, noLock && nr > before)
    }
    try {
      let s = await deps.api.getState()
      if (s.locked && first) s = await deps.api.unlockAfterLogin().catch(() => s)
      if (outdated()) return snap.state
      heard(!s.appLockEnabled)
      apply(s)
      return s
    } catch (e) {
      if (mine !== epoch) return snap.state
      if (deps.isSessionEnded(e)) {
        // Signed out from another device: the access token still works for a while, the session does not. Back to the sign-in screen.
        epoch++ // once: another question may be under way
        stopAsking()
        void deps.memory.forget()
        if (unchecked()) set({ status: 'loading', state: null, error: null }) // open on an old word only: closed before the rest is tidied up
        await deps.signOut().catch(() => {})
        return null
      }
      if (deps.isNotInstalled(e)) {
        if (outdated()) return snap.state
        heard(true)
        stopTicker()
        set({ status: 'unsupported', state: null, error: null })
        return null
      }
      await withoutAnswer(e)
      return snap.state
    }
  }

  /** There is no answer: `e` says why, and is left out while it may still come. A blip after the first answer keeps what we know (the next heartbeat finds out). */
  async function withoutAnswer(e?: unknown) {
    if (!unanswered()) return
    if (e !== undefined) askAgain()
    const mine = epoch
    const open = (e === undefined || nobodyAnswered(e)) && (await deps.memory.has(userId!))
    if (mine !== epoch || !unanswered() || unchecked()) return // it came after all, or the app is open already
    if (open) set({ status: 'unchecked', state: null, error: null })
    else if (e !== undefined) set({ status: 'error', state: null, error: deps.errorMessage(e) })
  }

  /** The first look at this person's lock: the answer can be long in coming, or never come. */
  async function look() {
    const mine = epoch
    await deps.connection.whileUp(refresh({ firstLook: true }), OPEN_AFTER_MS)
    if (mine === epoch && snap.status === 'loading') await withoutAnswer(deps.connection.isDown() ? noAnswer() : undefined)
  }

  // While there is no answer: later and later, and only as long as the app is on the screen (coming back to it asks anyway).
  let next: ReturnType<typeof setTimeout> | undefined
  let tries = 0
  function askAgain() {
    next ??= setTimeout(() => {
      next = undefined
      if (hiddenAt === null) void refresh()
    }, ASK_AGAIN_MS[Math.min(tries++, ASK_AGAIN_MS.length - 1)])
  }
  function stopAsking() {
    clearTimeout(next)
    next = undefined
    tries = 0
  }
  /** The connection is back. Asked also when an answer is known: a lock may have been switched on elsewhere meanwhile. */
  const onConnection = () => {
    if (deps.connection.isDown()) return
    stopAsking()
    void refresh()
  }
  let offConnection: (() => void) | undefined
  function stopAll() {
    stopTicker()
    stopAsking()
    offConnection?.()
    offConnection = undefined
  }

  /** Locks now. The screen changes first; the server call follows. */
  async function lockNow() {
    if (!snap.state?.appLockEnabled) return
    locking = true
    counts = asked + 1 // what was asked before this must not open it again
    apply({ ...snap.state, locked: true })
    try {
      await deps.api.lock()
      owed = false
    } catch (e) {
      // It is told as soon as it can be reached. Until then this phone stays locked, whatever the server says: it would still call the app open.
      owed = nobodyAnswered(e)
    } finally {
      locking = false
    }
    if (owed) askAgain()
  }

  return {
    getSnapshot: () => snap,
    subscribe(l: () => void) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },

    /** Who is signed in. Call it whenever the session changes: a new sign-in (even by the same person) starts a fresh look. */
    setUser(id: string | null) {
      if (!id) {
        userId = null
        epoch++
        owed = false
        stopAll()
        snap = IDLE
        listeners.forEach((l) => l())
        return
      }
      offConnection ??= deps.connection.subscribe(onConnection)
      // The same person with a new session object (a token refresh) is looked at again quietly, so the screen they are on does not blink.
      if (userId === id) return void refresh({ firstLook: true })
      // A different person: forget everything and wait for the first answer.
      userId = id
      epoch++
      locking = false
      owed = false
      stopTicker()
      stopAsking()
      set({ status: 'loading', state: null, error: null })
      void look()
    },
    refresh,
    /** "Try again" on the can't-check screen, which stays until there is an answer. */
    retry() {
      stopAsking()
      return refresh({ firstLook: true })
    },
    lockNow,
    /**
     * Switches the lock on from this phone (`run` is the request). From here on "no app lock" is no longer the last word: not when the answer to this gets
     * lost, and not when an answer from before arrives late.
     */
    async switchOn<T>(run: () => Promise<T>): Promise<T> {
      before = Infinity
      try {
        await deps.memory.forget()
        return await run()
      } finally {
        before = asked
      }
    },

    async unlockWithPin(pin: string): Promise<PinResult> {
      try {
        const r = await deps.api.verifyPin(pin)
        if (r.signedOut) await deps.signOut().catch(() => {})
        return r
      } catch (e) {
        if (deps.isSessionEnded(e)) await deps.signOut().catch(() => {})
        throw e
      }
    },
    /** Call after a successful unlock (PIN or fingerprint), once the success animation has played. */
    async finishUnlock() {
      locking = false
      owed = false // the server has opened it for a PIN or a fingerprint
      return refresh()
    },

    /** Any touch in the app. */
    noteActivity,

    /** The app went to the background (not "inactive": that is a notification shade or a system prompt). */
    appWentBackground() {
      if (held > 0 || hiddenAt !== null) return
      hiddenAt = now()
      if (active(snap) && lockOnLeave(snap.state!.autoLockSeconds)) void lockNow()
    },
    /** The app came back to the foreground. It is not activity: the idle clock keeps counting from the last real touch. */
    appCameBack() {
      if (held > 0) return
      const away = hiddenAt === null ? 0 : now() - hiddenAt
      hiddenAt = null
      if (active(snap) && lockOnReturn(snap.state!.autoLockSeconds, away)) void lockNow()
      else void refresh() // the server may have locked us meanwhile (another device, or its own window), or the lock was switched on elsewhere
    },
    /** Runs a system prompt (a fingerprint sheet) without the app counting its own prompt as the person leaving. */
    async hold<T>(fn: () => Promise<T>): Promise<T> {
      held++
      try {
        return await fn()
      } finally {
        held--
        lastActivity = now()
      }
    },

    dispose() {
      userId = null
      epoch++ // an answer that is still on its way is for nobody
      stopAll()
      listeners.clear()
    },
  }
}
export type LockController = ReturnType<typeof createLockController>

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ask } from '../src/data/ask'
import { createConnection } from '../src/data/connection'
import { createLastAnswer } from '../src/features/security/lastAnswer'
import { ASK_AGAIN_MS, OPEN_AFTER_MS, createLockController, type LockDeps } from '../src/features/security/lockController'
import type { PinResult, SecurityState } from '../src/features/security/lockPolicy'

// The behaviour of the app lock on a phone, with a fake clock and a fake server: when it locks, what it asks the server, and what it does when the server cannot
// be asked. The same rules as the web's SecurityProvider (apps/web/src/features/security), which these tests mirror.

const st = (over: Partial<SecurityState> = {}): SecurityState => ({ appLockEnabled: true, pinLength: 4, pinSetAt: null, autoLockSeconds: 300, biometricEnabled: false, passkeyCount: 0, locked: false, lockoutSeconds: 0, failedAttempts: 0, sessionId: 's', ...over })
const err = (code: string, message = code) => Object.assign(new Error(message), { code })
const ok: PinResult = { ok: true, reason: null, triesLeft: null, lockoutSeconds: 0, signedOut: false, failedAttempts: 0 }

/** What a phone keeps while the app is closed. */
const keyStore = (entries = new Map<string, string>()) => ({
  getItemAsync: async (k: string) => entries.get(k) ?? null, setItemAsync: async (k: string, v: string) => void entries.set(k, v), deleteItemAsync: async (k: string) => void entries.delete(k),
})
function make(initial: Partial<SecurityState> = {}, over: Partial<LockDeps> = {}) {
  const server = { state: st(initial), touch: true as boolean, lockFails: false }
  const api = {
    getState: vi.fn(async () => ({ ...server.state })),
    unlockAfterLogin: vi.fn(async () => ({ ...server.state })),
    touch: vi.fn(async () => server.touch),
    lock: vi.fn(async () => { if (server.lockFails) throw new Error('offline'); server.state.locked = true }),
    verifyPin: vi.fn(async () => ok),
  }
  const signOut = vi.fn(async () => {})
  const connection = createConnection()
  const c = createLockController({
    api, signOut, connection, memory: createLastAnswer(keyStore(), () => ({})),
    isNotInstalled: (e: any) => e?.code === 'NOT_INSTALLED', isSessionEnded: (e: any) => e?.code === '28000', errorMessage: (e: any) => String(e?.message ?? e), ...over,
  })
  return { c, api, signOut, server, connection }
}
const settle = () => vi.advanceTimersByTimeAsync(0)
/** A controller that has been told who is signed in and has had its first answer. */
async function ready(initial: Partial<SecurityState> = {}, over: Partial<LockDeps> = {}) {
  const m = make(initial, over)
  m.c.setUser('u1')
  await settle()
  return m
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the first look', () => {
  it('shows nothing until the server has answered, and never claims to be unlocked before that', async () => {
    const { c } = make()
    expect(c.getSnapshot()).toMatchObject({ status: 'idle', locked: false, enabled: false })
    c.setUser('u1')
    expect(c.getSnapshot()).toMatchObject({ status: 'loading', state: null, locked: false, enabled: false })
    await settle()
    expect(c.getSnapshot()).toMatchObject({ status: 'ready', locked: false, enabled: true })
  })
  it('on a first look, a locked session tries the "just typed my password" shortcut, once', async () => {
    const m = make({ locked: true })
    m.c.setUser('u1')
    await settle()
    expect(m.api.unlockAfterLogin).toHaveBeenCalledTimes(1)
    await m.c.refresh()
    expect(m.api.unlockAfterLogin).toHaveBeenCalledTimes(1) // a later look never tries it again
    expect(m.c.getSnapshot().locked).toBe(true) // the fake server leaves it locked: the shortcut is the server's call
  })
  it('opens when the server grants the shortcut, and stays locked when it refuses or fails', async () => {
    const granted = make({ locked: true })
    granted.api.unlockAfterLogin.mockResolvedValue(st({ locked: false }))
    granted.c.setUser('u1'); await settle()
    expect(granted.c.getSnapshot().locked).toBe(false)
    const failed = make({ locked: true })
    failed.api.unlockAfterLogin.mockRejectedValue(new Error('boom'))
    failed.c.setUser('u1'); await settle()
    expect(failed.c.getSnapshot()).toMatchObject({ status: 'ready', locked: true })
  })
  it('does not try the shortcut for a session that is already unlocked', async () => {
    const m = await ready({ locked: false })
    expect(m.api.unlockAfterLogin).not.toHaveBeenCalled()
  })
  it('is "unsupported" on a database without migration 0012: the app opens as before, with no clocks running', async () => {
    const m = make()
    m.api.getState.mockRejectedValue(err('NOT_INSTALLED'))
    m.c.setUser('u1'); await settle()
    expect(m.c.getSnapshot()).toMatchObject({ status: 'unsupported', locked: false, enabled: false })
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(m.api.touch).not.toHaveBeenCalled()
  })
  it('signs out when the server says the session has ended, instead of sitting at a lock that can never open', async () => {
    const m = make()
    m.api.getState.mockRejectedValue(err('28000', 'Your session has ended. Sign in again.'))
    m.c.setUser('u1'); await settle()
    expect(m.signOut).toHaveBeenCalledTimes(1)
    expect(m.c.getSnapshot().locked).toBe(false)
  })
  it('fails CLOSED when the server cannot be asked at all: an error screen, not the app', async () => {
    const m = make()
    m.api.getState.mockRejectedValueOnce(new Error('Network request failed'))
    m.c.setUser('u1'); await settle()
    expect(m.c.getSnapshot()).toMatchObject({ status: 'error', error: 'Network request failed', state: null, locked: false })
    const retry = m.c.retry()
    expect(m.c.getSnapshot().status).toBe('error') // the screen stays until there is an answer
    await retry
    expect(m.c.getSnapshot()).toMatchObject({ status: 'ready', error: null })
  })
  it('a blip after the first answer keeps what it knew (the next heartbeat finds out)', async () => {
    const m = await ready({ locked: false })
    m.api.getState.mockRejectedValueOnce(new Error('offline'))
    expect(await m.c.refresh()).toMatchObject({ appLockEnabled: true })
    expect(m.c.getSnapshot()).toMatchObject({ status: 'ready', locked: false })
  })
  it('nor does a blip close the app on a database without the lock', async () => {
    const m = make()
    m.api.getState.mockRejectedValueOnce(err('NOT_INSTALLED')).mockRejectedValue(new Error('Network request failed'))
    m.c.setUser('u1'); await settle()
    await m.c.refresh()
    expect(m.c.getSnapshot().status).toBe('unsupported')
    expect(vi.getTimerCount()).toBe(0)
  })
  it('does nothing for nobody: no calls without a signed-in person', async () => {
    const m = make()
    expect(await m.c.refresh()).toBeNull()
    expect(m.api.getState).not.toHaveBeenCalled()
  })
})

describe('who is signed in', () => {
  it('forgets everything when the person changes, and ignores a late answer meant for the person before', async () => {
    const m = make()
    let release: (s: SecurityState) => void = () => {}
    m.api.getState.mockImplementationOnce(() => new Promise<SecurityState>((r) => { release = r }))
    m.c.setUser('u1') // the answer for u1 is still on its way…
    m.api.getState.mockResolvedValueOnce(st({ locked: true, sessionId: 'u2s' }))
    m.api.unlockAfterLogin.mockResolvedValue(st({ locked: true, sessionId: 'u2s' })) // the server refuses the shortcut
    m.c.setUser('u2')
    await settle()
    expect(m.c.getSnapshot()).toMatchObject({ locked: true }) // u2's answer
    release(st({ locked: false, sessionId: 'u1s' })) // …and arrives late
    await settle()
    expect(m.c.getSnapshot().state?.sessionId).toBe('u2s') // dropped
  })
  it('the next person gets an answer also when a lock request of the one before is still on its way', async () => {
    const m = await ready()
    m.api.lock.mockImplementationOnce(() => new Promise<void>(() => {}))
    void m.c.lockNow()
    m.c.setUser(null)
    m.server.state = st({ appLockEnabled: false })
    m.c.setUser('u2'); await settle()
    expect(m.c.getSnapshot()).toMatchObject({ status: 'ready', locked: false })
  })
  it('looks again quietly for the same person (a token refresh): the screen does not blink back to loading', async () => {
    const m = await ready()
    m.c.setUser('u1')
    expect(m.c.getSnapshot().status).toBe('ready')
    await settle()
    expect(m.api.getState).toHaveBeenCalledTimes(2)
  })
  it('goes idle on sign-out and stops every clock', async () => {
    const m = await ready()
    m.c.setUser(null)
    expect(m.c.getSnapshot()).toMatchObject({ status: 'idle', state: null, enabled: false, locked: false })
    m.api.touch.mockClear()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(m.api.touch).not.toHaveBeenCalled()
    expect(m.api.lock).not.toHaveBeenCalled()
  })
  it('tells whoever is listening, and stops when they stop', async () => {
    const m = make()
    const seen: string[] = []
    const off = m.c.subscribe(() => seen.push(m.c.getSnapshot().status))
    m.c.setUser('u1'); await settle()
    expect(seen).toEqual(['loading', 'ready'])
    off()
    m.c.setUser(null)
    expect(seen).toHaveLength(2)
    m.c.dispose()
  })
})

describe('the heartbeat', () => {
  it('beats as soon as the app is unlocked, then at most once per interval while the person is active', async () => {
    const m = await ready({ autoLockSeconds: 300 }) // every 30 s
    expect(m.api.touch).toHaveBeenCalledTimes(1)
    m.c.noteActivity()
    expect(m.api.touch).toHaveBeenCalledTimes(1) // too soon
    await vi.advanceTimersByTimeAsync(31_000)
    m.c.noteActivity()
    expect(m.api.touch).toHaveBeenCalledTimes(2)
    m.c.noteActivity(); m.c.noteActivity()
    expect(m.api.touch).toHaveBeenCalledTimes(2)
  })
  it('does not beat while the person is idle (the server\'s own window then runs out)', async () => {
    const m = await ready({ autoLockSeconds: 3600 })
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(m.api.touch).toHaveBeenCalledTimes(1)
  })
  it('an answer of "no longer unlocked" makes it ask the server and show the lock screen', async () => {
    const m = await ready()
    await vi.advanceTimersByTimeAsync(31_000)
    m.server.touch = false
    m.server.state.locked = true // the server locked this session meanwhile (another device, or its own window)
    m.c.noteActivity()
    await settle()
    expect(m.c.getSnapshot().locked).toBe(true)
  })
  it('a failed beat is only a blip', async () => {
    const m = await ready()
    await vi.advanceTimersByTimeAsync(31_000)
    m.api.touch.mockRejectedValueOnce(new Error('offline'))
    m.c.noteActivity()
    await settle()
    expect(m.c.getSnapshot().locked).toBe(false)
  })
  it('does not run while locked, nor when the app lock is off', async () => {
    const locked = await ready({ locked: true })
    locked.c.noteActivity()
    expect(locked.api.touch).not.toHaveBeenCalled()
    const off = await ready({ appLockEnabled: false })
    off.c.noteActivity()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(off.api.touch).not.toHaveBeenCalled()
  })
})

describe('going quiet', () => {
  it('locks by itself after the auto-lock time, screen first and then the server', async () => {
    const m = await ready({ autoLockSeconds: 60 })
    await vi.advanceTimersByTimeAsync(55_000)
    expect(m.c.getSnapshot().locked).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(m.c.getSnapshot().locked).toBe(true)
    expect(m.api.lock).toHaveBeenCalledTimes(1)
  })
  it('every touch starts the clock again', async () => {
    const m = await ready({ autoLockSeconds: 60 })
    for (let i = 0; i < 5; i++) { await vi.advanceTimersByTimeAsync(40_000); m.c.noteActivity() }
    expect(m.c.getSnapshot().locked).toBe(false)
    await vi.advanceTimersByTimeAsync(70_000)
    expect(m.c.getSnapshot().locked).toBe(true)
  })
  it('typing counts as activity: the phone cannot see key presses, so an open keyboard keeps it unlocked', async () => {
    let keyboard = true
    const m = await ready({ autoLockSeconds: 60 }, { keyboardVisible: () => keyboard })
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(m.c.getSnapshot().locked).toBe(false)
    expect(m.api.touch.mock.calls.length).toBeGreaterThan(5) // and the server's window is kept open too
    keyboard = false
    await vi.advanceTimersByTimeAsync(70_000)
    expect(m.c.getSnapshot().locked).toBe(true)
  })
  it('"when I leave the app" has no idle clock at all', async () => {
    const m = await ready({ autoLockSeconds: 0 })
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(m.c.getSnapshot().locked).toBe(false)
  })
  it('a fresh unlock starts a fresh idle clock', async () => {
    const m = await ready({ autoLockSeconds: 60, locked: true })
    await vi.advanceTimersByTimeAsync(120_000)
    m.server.state.locked = false
    await m.c.finishUnlock()
    await vi.advanceTimersByTimeAsync(40_000)
    expect(m.c.getSnapshot().locked).toBe(false)
    expect(m.api.touch).toHaveBeenCalled() // and the heartbeat starts with it
  })
})

describe('lock now', () => {
  it('changes the screen first: the lock shows before the server has answered, and an older "unlocked" answer cannot flip it back', async () => {
    const m = await ready()
    let done: () => void = () => {}
    m.api.lock.mockImplementationOnce(() => new Promise<void>((r) => { done = () => { m.server.state.locked = true; r() } }))
    const p = m.c.lockNow()
    expect(m.c.getSnapshot().locked).toBe(true)
    await m.c.refresh() // a refresh that started before the lock finished must not undo it
    expect(m.c.getSnapshot().locked).toBe(true)
    expect(m.api.getState).toHaveBeenCalledTimes(1)
    done(); await p
    expect(m.c.getSnapshot().locked).toBe(true)
  })
  it('nor can the answer to a question from before it', async () => {
    const m = await ready()
    let answer: (s: SecurityState) => void = () => {}
    m.api.getState.mockImplementationOnce(() => new Promise<SecurityState>((r) => { answer = r }))
    void m.c.refresh()
    await m.c.lockNow()
    answer(st({ locked: false }))
    await settle()
    expect(m.c.getSnapshot().locked).toBe(true)
  })
  it('still locks the screen when the request is lost (the server\'s inactivity window closes the data)', async () => {
    const m = await ready()
    m.server.lockFails = true
    await m.c.lockNow()
    expect(m.c.getSnapshot().locked).toBe(true)
  })
  it('does nothing when there is no app lock', async () => {
    const m = await ready({ appLockEnabled: false })
    await m.c.lockNow()
    expect(m.api.lock).not.toHaveBeenCalled()
    expect(m.c.getSnapshot().locked).toBe(false)
  })
  it('stops the clocks while locked', async () => {
    const m = await ready()
    await m.c.lockNow()
    m.api.touch.mockClear(); m.api.lock.mockClear()
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(m.api.touch).not.toHaveBeenCalled()
    expect(m.api.lock).not.toHaveBeenCalled()
  })
})

describe('leaving the app and coming back', () => {
  it('"when I leave the app" locks the moment the app goes to the background', async () => {
    const m = await ready({ autoLockSeconds: 0 })
    m.c.appWentBackground()
    expect(m.c.getSnapshot().locked).toBe(true)
    expect(m.api.lock).toHaveBeenCalledTimes(1)
  })
  it('any other setting leaves it open for a short trip to another app', async () => {
    const m = await ready({ autoLockSeconds: 300 })
    m.c.appWentBackground()
    await vi.advanceTimersByTimeAsync(100_000)
    m.api.getState.mockClear()
    m.c.appCameBack()
    await settle()
    expect(m.c.getSnapshot().locked).toBe(false)
    expect(m.api.getState).toHaveBeenCalledTimes(1) // it asks the server instead: it may have locked meanwhile
  })
  it('locks on coming back after the whole auto-lock time away (an iPhone suspends the clock while backgrounded)', async () => {
    const m = await ready({ autoLockSeconds: 300 })
    m.c.appWentBackground()
    vi.setSystemTime(Date.now() + 301_000) // the timers did not run; the wall clock did
    m.c.appCameBack()
    expect(m.c.getSnapshot().locked).toBe(true)
  })
  it('a second "went to background" does not restart the away clock', async () => {
    const m = await ready({ autoLockSeconds: 60 })
    m.c.appWentBackground()
    vi.setSystemTime(Date.now() + 40_000)
    m.c.appWentBackground()
    vi.setSystemTime(Date.now() + 30_000)
    m.c.appCameBack()
    expect(m.c.getSnapshot().locked).toBe(true) // 70 s since the FIRST one
  })
  it('coming back is not activity: the idle clock keeps counting from the last touch', async () => {
    const m = await ready({ autoLockSeconds: 60 })
    await vi.advanceTimersByTimeAsync(50_000)
    m.c.appWentBackground()
    m.c.appCameBack() // gone for no time at all
    await vi.advanceTimersByTimeAsync(15_000)
    expect(m.c.getSnapshot().locked).toBe(true) // 65 s since the last touch
  })
  it('a system prompt (the fingerprint sheet) is not "leaving": nothing locks while it is up', async () => {
    const m = await ready({ autoLockSeconds: 0 })
    await m.c.hold(async () => {
      m.c.appWentBackground()
      m.c.appCameBack()
      await vi.advanceTimersByTimeAsync(10 * 60_000) // not even idling counts while a prompt is up
    })
    expect(m.c.getSnapshot().locked).toBe(false)
    expect(m.api.lock).not.toHaveBeenCalled()
  })
  it('after the prompt the idle clock starts afresh, and the lock works again', async () => {
    const m = await ready({ autoLockSeconds: 60 })
    await m.c.hold(() => vi.advanceTimersByTimeAsync(5 * 60_000))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(m.c.getSnapshot().locked).toBe(false)
    await vi.advanceTimersByTimeAsync(40_000)
    expect(m.c.getSnapshot().locked).toBe(true)
  })
  it('hold passes the result (and the error) through', async () => {
    const m = await ready()
    expect(await m.c.hold(async () => 7)).toBe(7)
    await expect(m.c.hold(async () => { throw new Error('cancelled') })).rejects.toThrow('cancelled')
    m.c.appWentBackground() // and nothing is left held
    expect(m.c.getSnapshot().locked).toBe(false) // (300 s: no lock on leaving)
  })
  it('coming back asks the server even when there is no lock, because one may have been switched on elsewhere', async () => {
    const m = await ready({ appLockEnabled: false })
    m.api.getState.mockClear()
    m.server.state = st({ appLockEnabled: true, locked: true })
    m.c.appCameBack()
    await settle()
    expect(m.c.getSnapshot()).toMatchObject({ enabled: true, locked: true })
  })
  it('leaving with no lock does nothing', async () => {
    const m = await ready({ appLockEnabled: false })
    m.c.appWentBackground()
    expect(m.api.lock).not.toHaveBeenCalled()
  })
})

describe('entering the PIN', () => {
  it('hands the answer back as it is, wrong tries included', async () => {
    const m = await ready({ locked: true })
    const wrong: PinResult = { ...ok, ok: false, reason: 'wrong_pin', triesLeft: 4, failedAttempts: 1 }
    m.api.verifyPin.mockResolvedValueOnce(wrong)
    expect(await m.c.unlockWithPin('1357')).toEqual(wrong)
    expect(m.api.verifyPin).toHaveBeenCalledWith('1357')
    expect(m.signOut).not.toHaveBeenCalled()
  })
  it('signs out when the server ended the session for too many wrong PINs', async () => {
    const m = await ready({ locked: true })
    m.api.verifyPin.mockResolvedValueOnce({ ...ok, ok: false, reason: 'wrong_pin', signedOut: true })
    expect((await m.c.unlockWithPin('1357')).signedOut).toBe(true)
    expect(m.signOut).toHaveBeenCalledTimes(1)
  })
  it('signs out, and says why, when the session no longer exists', async () => {
    const m = await ready({ locked: true })
    m.api.verifyPin.mockRejectedValueOnce(err('28000', 'Your session has ended.'))
    await expect(m.c.unlockWithPin('2486')).rejects.toThrow('Your session has ended.')
    expect(m.signOut).toHaveBeenCalledTimes(1)
    m.api.verifyPin.mockRejectedValueOnce(new Error('offline'))
    await expect(m.c.unlockWithPin('2486')).rejects.toThrow('offline')
    expect(m.signOut).toHaveBeenCalledTimes(1) // a network error does not sign anyone out
  })
  it('opens only when the server then says so: a right PIN changes nothing until the answer is read back', async () => {
    const m = await ready({ locked: true })
    expect((await m.c.unlockWithPin('2486')).ok).toBe(true)
    expect(m.c.getSnapshot().locked).toBe(true) // the screen is the server's to change
    m.server.state.locked = false
    await m.c.finishUnlock()
    expect(m.c.getSnapshot().locked).toBe(false)
  })
  it('a sign-out failure while ending a session is not fatal', async () => {
    const m = await ready({ locked: true })
    m.signOut.mockRejectedValue(new Error('offline'))
    m.api.verifyPin.mockResolvedValueOnce({ ...ok, ok: false, signedOut: true })
    await expect(m.c.unlockWithPin('1357')).resolves.toMatchObject({ signedOut: true })
    m.api.getState.mockRejectedValueOnce(err('28000'))
    await m.c.refresh()
  })
})

describe('without a connection', () => {
  const NO_LOCK = { appLockEnabled: false, locked: false }
  /** A phone and its server. Every `open` starts the app afresh; only what the phone keeps is still there. */
  function phone(state: Partial<SecurityState> = NO_LOCK) {
    const entries = new Map<string, string>()
    const server = { state: st(state), failure: null as unknown, slow: 0, asked: 0, up(yes: boolean) { server.failure = yes ? null : new TypeError('Network request failed') } }
    const answer = async () => {
      server.asked++
      const { failure } = server
      const state = { ...server.state }
      if (server.slow) await new Promise((r) => setTimeout(r, server.slow))
      if (failure) throw failure
      return state
    }
    function open() {
      const connection = createConnection()
      const memory = createLastAnswer(keyStore(entries), () => ({}))
      const question = () => vi.fn(() => ask(connection, 20_000, answer))
      const m = make({}, { connection, memory, api: { getState: question(), unlockAfterLogin: question(), touch: async () => true, lock: async () => {}, verifyPin: async () => ok } })
      const seen: string[] = []
      m.c.subscribe(() => { const s = m.c.getSnapshot(); seen.push(s.locked ? 'locked' : s.status) })
      return { c: m.c, signOut: m.signOut, connection, memory, seen, status: () => seen[seen.length - 1] }
    }
    /** Opened, and the first answer (or none) has come. */
    async function start(uid = 'u1') {
      const app = open()
      app.c.setUser(uid); await settle()
      return app
    }
    return { server, entries, open, start }
  }
  const close = (app: { c: { dispose(): void } }) => app.c.dispose()

  describe('the app opens only when the last word for this account was "no app lock"', () => {
    it('it was: the app opens, and is not closed again when the answer is the same', async () => {
      const p = phone()
      close(await p.start())
      p.server.up(false)
      const app = await p.start()
      expect(app.c.getSnapshot()).toMatchObject({ status: 'unchecked', state: null, locked: false, enabled: false, error: null })
      p.server.up(true)
      app.connection.reached(); await settle()
      expect(app.seen).toEqual(['loading', 'unchecked', 'ready'])
    })
    it('a database without the lock is the same as no lock', async () => {
      const p = phone()
      p.server.failure = err('NOT_INSTALLED')
      close(await p.start())
      p.server.up(false)
      expect((await p.start()).status()).toBe('unchecked')
    })
    const closed: [string, (p: ReturnType<typeof phone>) => Promise<unknown>][] = [
      ['a lock was on', async (p) => { p.server.state = st({ locked: false }); close(await p.start()) }],
      ['only some modules were locked', async (p) => { p.server.state = st({ lockScope: 'modules', lockedModules: ['finance'], sessionUnlocked: true }); close(await p.start()) }],
      ['the lock was switched on after a time without one', async (p) => { close(await p.start()); p.server.state = st({ locked: false }); close(await p.start()) }],
      ['the server has never answered', async () => {}],
      ['the answer was about another account', async (p) => close(await p.start('u2'))],
      ['another account was signed in since', async (p) => { close(await p.start()); close(await p.start('u2')) }],
      ['the person signed out on this phone since', async (p) => { const app = await p.start(); app.c.setUser(null); await app.memory.forget(); close(app) }],
    ]
    it.each(closed)('closed: %s', async (_, before) => {
      const p = phone()
      await before(p)
      p.server.up(false)
      const app = await p.start()
      expect(app.c.getSnapshot()).toMatchObject({ status: 'error', state: null })
      expect(app.seen).not.toContain('unchecked')
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(app.seen).not.toContain('unchecked')
    })
  })

  describe('a lock that was switched on meanwhile', () => {
    it('closes the app as soon as the server answers, and the next start without a connection too', async () => {
      const p = phone()
      close(await p.start())
      p.server.up(false)
      const app = await p.start()
      p.server.state = st({ locked: true })
      p.server.up(true)
      app.connection.reached(); await settle()
      expect(app.seen).toEqual(['loading', 'unchecked', 'locked'])
      close(app)
      p.server.up(false)
      expect((await p.start()).status()).toBe('error')
    })
    it('is noticed without any news about the connection as well, by asking again', async () => {
      const p = phone()
      close(await p.start())
      p.server.up(false)
      const app = await p.start()
      p.server.state = st({ locked: true })
      p.server.up(true)
      await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS[0]!)
      expect(app.status()).toBe('locked')
    })
    it('is noticed when the connection comes back while the app is in use, also when an answer was known', async () => {
      const p = phone()
      const app = await p.start()
      app.connection.lost()
      p.server.state = st({ locked: true })
      app.connection.reached(); await settle()
      expect(app.seen).toEqual(['loading', 'ready', 'locked'])
    })
  })

  describe('a server that takes its time', () => {
    it('opens after a moment on the last word, and the answer still counts when it comes', async () => {
      const p = phone()
      close(await p.start())
      Object.assign(p.server, { slow: 9_000, state: st({ locked: false }) })
      const app = p.open()
      app.c.setUser('u1')
      await vi.advanceTimersByTimeAsync(OPEN_AFTER_MS - 1)
      expect(app.seen).toEqual(['loading'])
      await vi.advanceTimersByTimeAsync(1)
      expect(app.seen).toEqual(['loading', 'unchecked'])
      await vi.advanceTimersByTimeAsync(4_000)
      expect(app.c.getSnapshot()).toMatchObject({ status: 'ready', enabled: true })
      expect(p.server.asked).toBe(2) // once for each start
    })
    it('without such a word it waits for the answer, and says so when none comes', async () => {
      const p = phone()
      p.server.slow = 9_000
      const app = p.open()
      app.c.setUser('u1')
      await vi.advanceTimersByTimeAsync(9_000)
      expect(app.seen).toEqual(['loading', 'ready'])
      close(app)
      p.entries.clear()
      p.server.slow = 24 * 60 * 60_000
      const next = p.open()
      next.c.setUser('u1')
      await vi.advanceTimersByTimeAsync(19_000)
      expect(next.seen).toEqual(['loading'])
      await vi.advanceTimersByTimeAsync(1_000)
      expect(next.seen).toEqual(['loading', 'error'])
    })
    it('and says so at once when another request finds out that there is no connection', async () => {
      const p = phone()
      p.server.slow = 24 * 60 * 60_000
      const app = p.open()
      app.c.setUser('u1'); await settle()
      expect(app.seen).toEqual(['loading'])
      app.connection.lost(); await settle()
      expect(app.seen).toEqual(['loading', 'error'])
    })
    it('the last word about one person does not open it for the next, who signs in while it is being looked up', async () => {
      let found = (_: boolean) => {}
      const has = vi.fn(async () => false).mockImplementationOnce(() => new Promise<boolean>((r) => { found = r }))
      const m = make({}, { memory: { has, note: async () => {}, forget: async () => {} } })
      m.api.getState.mockRejectedValue(new TypeError('Network request failed'))
      m.c.setUser('u1'); await settle()
      m.c.setUser('u2'); await settle()
      found(true); await settle()
      expect(m.c.getSnapshot().status).toBe('error')
    })
    it('nor sooner than after its own moment', async () => {
      const p = phone()
      close(await p.start('u2'))
      p.server.slow = 9_000
      const app = p.open()
      app.c.setUser('u1')
      await vi.advanceTimersByTimeAsync(OPEN_AFTER_MS - 1_000)
      app.c.setUser('u2')
      await vi.advanceTimersByTimeAsync(OPEN_AFTER_MS - 1)
      expect(app.status()).toBe('loading')
      await vi.advanceTimersByTimeAsync(1)
      expect(app.status()).toBe('unchecked')
    })
    it('an answer that was overtaken by a newer one is dropped', async () => {
      const p = phone()
      close(await p.start())
      p.server.slow = 9_000
      const app = p.open()
      app.c.setUser('u1') // "no lock", on its way for 9 seconds
      Object.assign(p.server, { slow: 0, state: st({ locked: true }) })
      await vi.advanceTimersByTimeAsync(1_000)
      app.c.setUser('u1'); await settle()
      expect(app.status()).toBe('locked')
      await vi.advanceTimersByTimeAsync(10_000)
      expect(app.status()).toBe('locked')
      expect(await app.memory.has('u1')).toBe(false)
    })
  })

  describe('asking again', () => {
    it.each(['unchecked', 'error'])('later and later, until there is an answer (%s)', async (status) => {
      const p = phone()
      if (status === 'unchecked') close(await p.start())
      p.server.up(false)
      const app = await p.start()
      expect(app.status()).toBe(status)
      p.server.asked = 0
      const asked: number[] = []
      for (let s = 1; s <= 125; s++) {
        await vi.advanceTimersByTimeAsync(1_000)
        if (p.server.asked) { asked.push(s); p.server.asked = 0 }
      }
      expect(asked).toEqual([5, 15, 35, 65, 95, 125])
      expect(app.status()).toBe(status)
      p.server.up(true)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(app.status()).toBe('ready')
      expect(vi.getTimerCount()).toBe(0)
    })
    it('not while the app is in the background; at once when it comes back', async () => {
      const p = phone()
      close(await p.start())
      p.server.up(false)
      const app = await p.start()
      p.server.asked = 0
      app.c.appWentBackground()
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(p.server.asked).toBe(0)
      app.c.appCameBack(); await settle()
      expect(p.server.asked).toBe(1)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(p.server.asked).toBeGreaterThan(2)
    })
    it('no more once there is an answer, whoever asked', async () => {
      const p = phone()
      p.server.failure = err('PGRST301', 'JWT expired')
      const app = await p.start()
      expect(vi.getTimerCount()).toBe(1)
      p.server.up(true)
      app.c.appCameBack(); await settle()
      expect(app.status()).toBe('ready')
      expect(vi.getTimerCount()).toBe(0)
    })
    it('soon again after "Try again", and for another person', async () => {
      const p = phone()
      p.server.up(false)
      const app = await p.start()
      const next = async () => { p.server.asked = 0; await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS[0]); return p.server.asked }
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 10_000)
      expect(await next()).toBe(0) // every half minute by now
      await app.c.retry()
      expect(await next()).toBe(1)
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      app.c.setUser('u2'); await settle()
      expect(await next()).toBe(1)
    })
    it('ends when the app is closed, also for a question that is under way', async () => {
      const p = phone()
      p.server.slow = 1000
      p.server.up(false)
      const app = p.open()
      app.c.setUser('u1')
      close(app)
      await vi.advanceTimersByTimeAsync(600_000)
      expect([p.server.asked, vi.getTimerCount()]).toEqual([1, 0])
    })
    it('ends with signing out', async () => {
      const p = phone()
      p.server.up(false)
      const app = await p.start()
      app.c.setUser(null)
      expect(vi.getTimerCount()).toBe(0)
      p.server.asked = 0
      app.connection.lost(); app.connection.reached(); await settle()
      expect(p.server.asked).toBe(0)
    })
  })

  describe('an answer that says nothing about the lock', () => {
    const refusals: [string, unknown][] = [['a refusal', err('42501', 'permission denied')], ['a sign-in that is not accepted', err('PGRST301', 'JWT expired')], ['nonsense', new TypeError("null is not an object (evaluating 's.locked')")]]
    it.each(refusals)('%s never opens the app', async (_, failure) => {
      const p = phone()
      close(await p.start())
      p.server.failure = failure
      expect((await p.start()).status()).toBe('error')
    })
    it('does not close it either when it is open on the last word', async () => {
      const p = phone()
      close(await p.start())
      p.server.up(false)
      const app = await p.start()
      p.server.failure = err('PGRST301', 'JWT expired')
      app.connection.reached(); await settle()
      expect(app.seen).toEqual(['loading', 'unchecked'])
      p.server.up(true)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(app.status()).toBe('ready')
    })
    it('a server that is out of order is the same as one that cannot be reached', async () => {
      const p = phone()
      close(await p.start())
      p.server.failure = Object.assign(new Error('<html>Bad gateway</html>'), { status: 502 })
      expect((await p.start()).status()).toBe('unchecked')
    })
    it('a session that was ended elsewhere closes the app before anything else, and is not opened again', async () => {
      const p = phone()
      close(await p.start())
      p.server.up(false)
      const app = await p.start()
      app.signOut.mockImplementation(() => new Promise<void>((r) => { setTimeout(() => { app.c.setUser(null); r() }, 8_000) }))
      p.server.failure = err('28000')
      app.c.appCameBack(); await settle()
      expect(app.seen).toEqual(['loading', 'unchecked', 'loading'])
      await vi.advanceTimersByTimeAsync(20_000)
      expect(app.seen).toEqual(['loading', 'unchecked', 'loading', 'idle'])
      expect(app.signOut).toHaveBeenCalledTimes(1)
      p.server.up(false)
      expect((await p.start()).status()).toBe('error')
    })
    it('the same at the start, while the signing out takes its time', async () => {
      const p = phone()
      close(await p.start())
      p.server.failure = err('28000')
      const app = p.open()
      app.signOut.mockImplementation(() => new Promise<void>(() => {}))
      app.c.setUser('u1')
      await vi.advanceTimersByTimeAsync(20_000)
      expect(app.seen).toEqual(['loading'])
    })
    it('nor is the server asked again meanwhile', async () => {
      const p = phone()
      p.server.failure = err('PGRST301', 'JWT expired')
      const app = await p.start()
      app.signOut.mockImplementation(() => new Promise<void>(() => {}))
      p.server.failure = err('28000')
      app.c.appCameBack(); await settle()
      expect(vi.getTimerCount()).toBe(0)
      expect(app.signOut).toHaveBeenCalledTimes(1)
    })
  })

  describe('switching the lock on from this phone', () => {
    it('counts from the start: when the answer gets lost, the app no longer opens without a connection', async () => {
      const p = phone()
      const app = await p.start()
      const lost = app.c.switchOn(async () => { expect(await app.memory.has('u1')).toBe(false); throw new TypeError('Network request failed') })
      await expect(lost).rejects.toThrow('Network request failed')
      close(app)
      p.server.up(false)
      expect((await p.start()).status()).toBe('error')
    })
    it('an answer from before it, or from while it was under way, does not take that back; the next one does', async () => {
      const p = phone()
      const app = await p.start()
      p.server.slow = 1_000
      void app.c.refresh() // asked before
      expect(await app.c.switchOn(async () => { void app.c.refresh(); return 'done' })).toBe('done')
      await vi.advanceTimersByTimeAsync(2_000)
      expect(p.entries.size).toBe(0)
      void app.c.refresh(); await vi.advanceTimersByTimeAsync(1_000)
      expect(p.entries.size).toBe(1) // it did not come to a lock after all, and the server says so
    })
    it('nor one that comes while it is still under way', async () => {
      const p = phone()
      const app = await p.start()
      await app.c.switchOn(async () => { await app.c.refresh(); await settle(); expect(p.entries.size).toBe(0) })
    })
  })
})

describe('locked while the server cannot be reached', () => {
  /** "Lock now", and the request does not arrive: the server goes on calling the app open. */
  async function lockUnheard() {
    const m = await ready()
    m.api.lock.mockImplementation(async () => { if (m.server.lockFails) throw new TypeError('fetch failed'); m.server.state.locked = true })
    m.server.lockFails = true
    m.connection.lost()
    await m.c.lockNow()
    expect(m.c.getSnapshot().locked).toBe(true)
    return m
  }
  it('stays locked when the connection is back, and the server is told', async () => {
    const m = await lockUnheard()
    m.server.lockFails = false
    m.connection.reached()
    await settle()
    expect(m.server.state.locked).toBe(true)
    expect(m.c.getSnapshot()).toMatchObject({ status: 'ready', locked: true })
  })
  it('coming back to the app does not open it while the server still has not heard', async () => {
    const m = await lockUnheard()
    m.c.appWentBackground()
    m.c.appCameBack()
    await settle()
    expect(m.c.getSnapshot().locked).toBe(true)
  })
  it('the server is told by itself after a while, without news of the connection', async () => {
    const m = await lockUnheard()
    m.server.lockFails = false
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS[0])
    expect(m.server.state.locked).toBe(true)
    expect(m.c.getSnapshot().locked).toBe(true)
  })
  it('the right PIN opens it, and it is not locked again afterwards', async () => {
    const m = await lockUnheard()
    m.server.lockFails = false
    const before = m.api.lock.mock.calls.length
    expect((await m.c.unlockWithPin('1234')).ok).toBe(true)
    await m.c.finishUnlock()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(m.c.getSnapshot().locked).toBe(false)
    expect(m.api.lock).toHaveBeenCalledTimes(before)
  })
})

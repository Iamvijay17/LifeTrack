import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRealtime, REALTIME_DEFAULTS } from '../src/data/realtime'

const setup = (over: Partial<Parameters<typeof createRealtime>[0]> = {}) => {
  const handlers: { onChange?: (t: string) => void; onStatus?: (s: string) => void; tables?: string[] }[] = []
  const closed: number[] = []
  const db = { subscribe: vi.fn((onChange, onStatus, opts) => { const i = handlers.push({ onChange, onStatus, tables: opts.tables }) - 1; return () => { closed.push(i) } }) }
  const store = { invalidate: vi.fn(), refetchLoaded: vi.fn() }
  const rt = createRealtime({ db, store, tables: ['tasks', 'notifications', 'notes'], ...over })
  return { rt, db, store, handlers, closed }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('realtime sync timing', () => {
  it('does not connect at launch: the first screen gets the network first', () => {
    const { rt, db } = setup()
    rt.start()
    vi.advanceTimersByTime(REALTIME_DEFAULTS.firstConnectDelayMs - 1)
    expect(db.subscribe).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(db.subscribe).toHaveBeenCalledTimes(1)
  })

  it('leaving before the first connection cancels it; coming back connects at once', () => {
    const { rt, db, store } = setup()
    rt.start(); rt.stop()
    vi.advanceTimersByTime(60_000)
    expect(db.subscribe).not.toHaveBeenCalled()
    rt.start()
    expect(db.subscribe).toHaveBeenCalledTimes(1)
    expect(store.refetchLoaded).toHaveBeenCalledWith(REALTIME_DEFAULTS.freshMs) // events were missed while away
  })

  it('watches only the tables asked for, minus those the database is known not to have', () => {
    const { rt, handlers } = setup({ missing: () => ['notifications'] })
    rt.start(); vi.advanceTimersByTime(REALTIME_DEFAULTS.firstConnectDelayMs)
    expect(handlers[0].tables).toEqual(['tasks', 'notes'])
  })

  it('a burst of events for one table is one refetch', () => {
    const { rt, store, handlers } = setup()
    rt.start(); vi.advanceTimersByTime(REALTIME_DEFAULTS.firstConnectDelayMs)
    for (let i = 0; i < 30; i++) handlers[0].onChange!('tasks')
    handlers[0].onChange!('notes')
    expect(store.invalidate).not.toHaveBeenCalled()
    vi.advanceTimersByTime(REALTIME_DEFAULTS.debounceMs)
    expect(store.invalidate.mock.calls.map((c) => c[0]).sort()).toEqual(['notes', 'tasks'])
    handlers[0].onChange!('tasks') // a later change is heard again
    vi.advanceTimersByTime(REALTIME_DEFAULTS.debounceMs)
    expect(store.invalidate).toHaveBeenCalledTimes(3)
  })

  it('catches up only tables that are not fresh when the channel connects', () => {
    const { rt, store, handlers } = setup()
    rt.start(); vi.advanceTimersByTime(REALTIME_DEFAULTS.firstConnectDelayMs)
    handlers[0].onStatus!('SUBSCRIBED')
    expect(store.refetchLoaded).toHaveBeenCalledTimes(1)
    expect(store.refetchLoaded).toHaveBeenCalledWith(REALTIME_DEFAULTS.freshMs)
  })

  it('gives up on a channel the server keeps refusing, and tries again on the next foreground', () => {
    const { rt, db, handlers, closed } = setup()
    rt.start(); vi.advanceTimersByTime(REALTIME_DEFAULTS.firstConnectDelayMs)
    for (let i = 0; i < REALTIME_DEFAULTS.maxFailures; i++) handlers[0].onStatus!('CHANNEL_ERROR')
    expect(closed).toEqual([0])
    rt.stop(); rt.start()
    expect(db.subscribe).toHaveBeenCalledTimes(2)
  })

  it('or when the connection is back, unless the channel is still there, is about to be opened, or the app has left the screen', () => {
    const { rt, db, handlers } = setup()
    rt.reconnect()
    rt.start(); rt.reconnect()
    expect(db.subscribe).not.toHaveBeenCalled() // the first screen still gets the network first
    vi.advanceTimersByTime(REALTIME_DEFAULTS.firstConnectDelayMs)
    rt.reconnect()
    expect(db.subscribe).toHaveBeenCalledTimes(1)
    for (let i = 0; i < REALTIME_DEFAULTS.maxFailures; i++) handlers[0].onStatus!('TIMED_OUT')
    rt.reconnect(); rt.reconnect()
    expect(db.subscribe).toHaveBeenCalledTimes(2)
    for (let i = 1; i < REALTIME_DEFAULTS.maxFailures; i++) handlers[1].onStatus!('TIMED_OUT') // counted from the start again
    rt.reconnect()
    expect(db.subscribe).toHaveBeenCalledTimes(2)
    rt.stop(); rt.reconnect()
    expect(db.subscribe).toHaveBeenCalledTimes(2)
  })

  it('a success in between resets the failure count', () => {
    const { rt, handlers, closed } = setup()
    rt.start(); vi.advanceTimersByTime(REALTIME_DEFAULTS.firstConnectDelayMs)
    handlers[0].onStatus!('CHANNEL_ERROR'); handlers[0].onStatus!('CHANNEL_ERROR')
    handlers[0].onStatus!('SUBSCRIBED')
    handlers[0].onStatus!('CHANNEL_ERROR'); handlers[0].onStatus!('CHANNEL_ERROR')
    expect(closed).toEqual([])
  })

  it('stop closes the channel and drops events that were waiting', () => {
    const { rt, store, handlers, closed } = setup()
    rt.start(); vi.advanceTimersByTime(REALTIME_DEFAULTS.firstConnectDelayMs)
    handlers[0].onChange!('tasks')
    rt.stop()
    vi.advanceTimersByTime(10_000)
    expect(closed).toEqual([0])
    expect(store.invalidate).not.toHaveBeenCalled()
  })
})

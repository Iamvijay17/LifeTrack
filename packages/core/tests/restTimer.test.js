import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRestTimer, parseRest, parseRestLength, restClock, restLeft, restWords } from '../src/restTimer'

const NOW = 1_700_000_000_000
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW) })
afterEach(() => vi.useRealTimers())

const make = (over = {}) => {
  const d = { onChange: vi.fn(), onLength: vi.fn(), onDone: vi.fn(), ...over }
  return { t: createRestTimer(d), ...d }
}
const left = (t) => restLeft(t.get().rest, Date.now())

describe('rest helpers', () => {
  it('formats for eyes and for screen readers', () => {
    expect([60, 90, 5].map(restClock)).toEqual(['1:00', '1:30', '0:05'])
    expect([60, 90, 121, 0].map(restWords)).toEqual(['1 minute', '1 minute 30 seconds', '2 minutes 1 second', '0 seconds'])
  })
  it('falls back to 90 seconds for a missing or odd saved length', () => {
    expect([null, 'x', '45', '120', 180].map(parseRestLength)).toEqual([90, 90, 90, 120, 180])
  })
  it('only restores a rest that is really still running', () => {
    const raw = (seconds, endsAt) => JSON.stringify({ seconds, endsAt })
    expect(parseRest(raw(90, NOW + 30_000), NOW)).toEqual({ seconds: 90, endsAt: NOW + 30_000 })
    for (const bad of [null, '', '{', 'null', '3', raw(90, NOW), raw(90, NOW + 91_000), raw(0, NOW + 1), raw('90', NOW + 1), raw(9999, NOW + 1), raw(90, null)]) expect(parseRest(bad, NOW)).toBeNull()
  })
  it('never shows more than the length, even with a stale clock', () => {
    expect(restLeft({ seconds: 60, endsAt: NOW + 60_000 }, NOW - 5000)).toBe(60)
    expect(restLeft(null, NOW)).toBe(0)
  })
})

describe('rest timer', () => {
  it('starts with the chosen length, counts down from the end time and gives the cue once', () => {
    const { t, onChange, onLength, onDone } = make()
    t.subscribe(() => {})
    t.pick(60)
    expect(onLength).toHaveBeenCalledWith(60)
    t.start()
    expect(onChange).toHaveBeenLastCalledWith({ seconds: 60, endsAt: NOW + 60_000 }, 'start')
    vi.advanceTimersByTime(45_000)
    expect(left(t)).toBe(15)
    vi.advanceTimersByTime(60_000)
    expect(t.get()).toEqual({ length: 60, rest: null, done: true })
    expect(onChange).toHaveBeenLastCalledWith(null, 'done')
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onDone).toHaveBeenCalledWith({ watched: true, lateMs: 0 })
  })
  it('adds 15 seconds to a running rest, and 15 more after it ended', () => {
    const { t, onDone } = make()
    t.start()
    vi.advanceTimersByTime(80_000)
    t.add()
    expect(left(t)).toBe(25)
    expect(t.get().rest.seconds).toBe(105)
    vi.advanceTimersByTime(24_000)
    expect(onDone).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(onDone).toHaveBeenCalledTimes(1)
    t.add()
    expect(t.get().rest).toEqual({ seconds: 15, endsAt: Date.now() + 15_000 })
  })
  it('cannot be extended past an hour', () => {
    const { t } = make()
    t.start()
    for (let i = 0; i < 300; i++) t.add()
    expect(left(t)).toBe(3600)
  })
  it('skip stops it without a cue', () => {
    const { t, onChange, onDone } = make()
    t.start()
    t.skip()
    expect(onChange).toHaveBeenLastCalledWith(null, 'skip')
    vi.advanceTimersByTime(200_000)
    expect(onDone).not.toHaveBeenCalled()
    expect(t.get()).toMatchObject({ rest: null, done: false })
  })
  it('after sleeping past the end, says how late it is', () => {
    const { t, onDone } = make()
    t.start()
    vi.setSystemTime(NOW + 90_000 + 300_000)
    t.check()
    expect(onDone).toHaveBeenCalledWith({ watched: false, lateMs: 300_000 })
  })
  it('an ended rest is not shown again the next time the form opens', () => {
    const { t } = make()
    const close = t.subscribe(() => {})
    t.start()
    vi.advanceTimersByTime(90_000)
    expect(t.get().done).toBe(true)
    close()
    expect(t.get().done).toBe(false)
  })
  it('picks up a saved rest, unless the person already started one', () => {
    const saved = { rest: JSON.stringify({ seconds: 120, endsAt: NOW + 40_000 }), length: '120' }
    const a = make()
    a.t.restore(saved)
    expect(left(a.t)).toBe(40)
    vi.advanceTimersByTime(40_000)
    expect(a.onDone).toHaveBeenCalledTimes(1)
    const b = make()
    b.t.start()
    b.t.restore(saved)
    expect(b.t.get()).toMatchObject({ length: 90, rest: { seconds: 90 } })
  })
  it('follows another tab, and stays quiet when that tab already gave the cue', () => {
    const { t, onDone, onChange } = make({ claim: () => false })
    t.subscribe(() => {})
    t.follow(JSON.stringify({ seconds: 60, endsAt: NOW + 60_000 }))
    expect(left(t)).toBe(60)
    vi.advanceTimersByTime(60_000)
    expect(t.get()).toMatchObject({ rest: null, done: true })
    expect(onDone).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
    t.follow(JSON.stringify({ seconds: 60, endsAt: Date.now() + 60_000 }))
    t.follow(null) // skipped there
    expect(t.get()).toMatchObject({ rest: null, done: false })
  })
})

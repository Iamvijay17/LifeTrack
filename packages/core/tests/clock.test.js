import { describe, expect, it } from 'vitest'
import { clockOf } from '../src/clock'

describe('the clock of an account', () => {
  it('is the one chosen for the whole app', () => {
    expect(clockOf({ appearance_prefs: { time_format: '24h' } })).toBe('24h')
    expect(clockOf({ appearance_prefs: { time_format: '12h' }, calendar_prefs: { time_format: '24h' } })).toBe('12h')
  })
  it('is a 24-hour one chosen in the calendar earlier, as long as none is chosen for the app', () => {
    expect(clockOf({ appearance_prefs: { time_format: 'auto' }, calendar_prefs: { time_format: '24h' } })).toBe('24h')
    expect(clockOf({ calendar_prefs: { time_format: '24h' } })).toBe('24h')
  })
  it('is the 12-hour one otherwise', () => {
    for (const s of [undefined, null, {}, { appearance_prefs: null, calendar_prefs: null }, { appearance_prefs: { time_format: 5 }, calendar_prefs: { time_format: '12h' } }]) expect(clockOf(s)).toBe('12h')
  })
})

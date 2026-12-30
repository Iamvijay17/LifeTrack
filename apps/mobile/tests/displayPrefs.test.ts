import { afterAll, describe, expect, it } from 'vitest'
import { fmtDay, fmtTimeOfDay, setDisplayPrefs } from '@lifetrack/utils'
import { applyDisplayPrefs, displayPrefsOf, redated } from '../src/lib/displayPrefs'

afterAll(() => setDisplayPrefs({ date: 'auto', time: 'auto' }))

describe('the date and time format saved on the account', () => {
  it('is read from appearance_prefs; an unknown date style is auto, an unknown clock the 12-hour one', () => {
    expect(displayPrefsOf({ appearance_prefs: { date_format: 'ymd', time_format: '12h' } })).toEqual({ date: 'ymd', time: '12h' })
    for (const appearance_prefs of [undefined, null, {}, { date_format: 'bogus', time_format: 5 }]) expect(displayPrefsOf({ appearance_prefs })).toEqual({ date: 'auto', time: '12h' })
    expect(displayPrefsOf({ appearance_prefs: {}, calendar_prefs: { time_format: '24h' } }).time).toBe('24h') // chosen in the calendar, when it had a clock of its own
  })
  it('gives rows a new array once per change, and the same one until the next', () => {
    const rows = [{ id: 'a' }]
    expect(redated(rows)).toBe(rows)
    applyDisplayPrefs({ date: 'auto', time: 'auto' }) // no change
    expect(redated(rows)).toBe(rows)
    applyDisplayPrefs({ date: 'dmy', time: '12h' })
    expect([fmtDay('2026-11-24', 'd MMM yyyy'), fmtTimeOfDay('18:05')]).toEqual(['24/11/2026', '6:05 PM'])
    const first = redated(rows)
    expect(first).not.toBe(rows)
    expect(first[0]).toBe(rows[0])
    expect(redated(rows)).toBe(first)
    applyDisplayPrefs({ date: 'dmy', time: '24h' })
    expect(redated(rows)).not.toBe(first)
  })
})

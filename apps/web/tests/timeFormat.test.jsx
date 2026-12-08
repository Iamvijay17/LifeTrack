import { describe, it, expect, afterEach } from 'vitest'
import { fmtTimeOfDay, setDisplayPrefs } from '@/lib/dates'

describe('the 12/24-hour setting', () => {
  afterEach(() => setDisplayPrefs({ time: 'auto' }))

  it('shows stored times in 12-hour form when chosen', () => {
    setDisplayPrefs({ time: '12h' })
    expect(fmtTimeOfDay('18:05:00')).toBe('6:05 PM')
    expect(fmtTimeOfDay('00:30')).toBe('12:30 AM')
  })

  it('keeps 24-hour form otherwise, and shows nothing for no time', () => {
    expect(fmtTimeOfDay('18:05')).toBe('18:05')
    expect(fmtTimeOfDay(null)).toBe('')
  })
})

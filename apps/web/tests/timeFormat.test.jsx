import '@testing-library/jest-dom/vitest'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LiveClock } from '@/features/overview/DashboardHero'
import { fmtTimeOfDay, setDisplayPrefs } from '@/lib/dates'

describe('the 12/24-hour setting', () => {
  afterEach(() => setDisplayPrefs({ time: 'auto' }))

  it('shows stored times in 24-hour form when chosen', () => {
    setDisplayPrefs({ time: '24h' })
    expect(fmtTimeOfDay('18:05:00')).toBe('18:05')
    expect(fmtTimeOfDay('00:30')).toBe('00:30')
  })

  it('keeps 12-hour form otherwise, and shows nothing for no time', () => {
    expect(fmtTimeOfDay('18:05')).toBe('6:05 PM')
    expect(fmtTimeOfDay('00:30')).toBe('12:30 AM')
    expect(fmtTimeOfDay(null)).toBe('')
  })
})

describe('the dashboard clock', () => {
  afterEach(() => {
    setDisplayPrefs({ time: 'auto' })
    vi.useRealTimers()
  })
  const at = (iso) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(iso))
    render(<LiveClock tz="UTC" />)
  }

  it('follows the 24-hour choice', () => {
    setDisplayPrefs({ time: '24h' })
    at('2026-12-08T14:05:00Z')
    expect(screen.getByLabelText('Current time 14:05')).toBeInTheDocument()
  })

  it('stays 12-hour otherwise', () => {
    at('2026-12-08T14:05:00Z')
    expect(screen.getByLabelText('Current time 2:05 PM')).toBeInTheDocument()
  })
})

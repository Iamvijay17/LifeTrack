import '@testing-library/jest-dom/vitest'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { addDays } from '@lifetrack/utils'

const mocks = vi.hoisted(() => ({ save: vi.fn(), settings: {} }))
vi.mock('@/hooks/useSettings', () => ({ useSettings: () => ({ settings: mocks.settings, save: mocks.save }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { InsightsTab } from '@/features/health/InsightsTab'

const TODAY = '2026-12-16'
const log = (ago, o) => ({ log_date: addDays(TODAY, -ago), sleep_minutes: null, bedtime: null, water_ml: 0, steps: 0, ...o })
const show = (logs) =>
  render(
    <MemoryRouter>
      <InsightsTab logs={logs} workouts={[]} today={TODAY} settings={mocks.settings} />
    </MemoryRouter>,
  )

beforeEach(() => {
  mocks.save.mockReset().mockResolvedValue({})
  mocks.settings = { week_starts_on: 1, water_goal_ml: 3000, habit_prefs: { sleep_goal_minutes: 450 } }
})

describe('Health insights tab', () => {
  it('says what is missing instead of showing zeros', () => {
    show([])
    expect(screen.getByText('Nothing was logged in this period.')).toBeInTheDocument()
    expect(screen.getByText(/Not available yet: a comparison needs at least 5 days on each side/)).toBeInTheDocument()
    expect(screen.getByText('Nothing stands out from what was logged.')).toBeInTheDocument()
  })

  it('shows the recap, comparisons with their day counts and the not-a-cause note', async () => {
    const logs = Array.from({ length: 12 }, (_, i) =>
      log(i, i < 6 ? { sleep_minutes: 480, energy_level: 4 } : { sleep_minutes: 360, energy_level: 2 }),
    )
    show(logs)
    expect(screen.getByText('Sleep goal and energy')).toBeInTheDocument()
    expect(screen.getByText('At goal or more')).toBeInTheDocument()
    expect(screen.getAllByText('6 days')).toHaveLength(2)
    expect(screen.getByText(/not what caused what/)).toBeInTheDocument()
    expect(screen.getAllByText('Not available').length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('tab', { name: 'Last 30 days' }))
    expect(screen.getAllByText('12 days logged').length).toBeGreaterThan(0)
  })

  it('turns the weekly reminder on without touching other preferences', async () => {
    show([])
    const save = screen.getByRole('button', { name: 'Save reminder' })
    expect(save).toBeDisabled()
    await userEvent.click(screen.getByRole('switch', { name: 'Weekly recap reminder' }))
    await userEvent.click(save)
    expect(mocks.save).toHaveBeenCalledWith(
      {
        habit_prefs: { sleep_goal_minutes: 450, health_recap: { on: true, weekday: 1, time: '09:00' } },
      },
      expect.anything(),
    )
  })
})

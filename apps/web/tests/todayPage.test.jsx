import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import TodayPage from '@/features/today/TodayPage'
import { saveRow, setTaskStatus } from '@/services/api'

const task = {
  id: 't',
  title: 'File taxes',
  due_date: '2026-12-14',
  status: 'pending',
  priority: 'high',
  created_at: '2026-12-01',
  recurrence: 'none',
}
const reminder = {
  id: 'r',
  title: 'Water plants',
  active: true,
  remind_date: '2026-12-16',
  remind_time: '18:00:00',
  repeat: 'daily',
  last_fired_on: null,
}
let closed = []
const bill = { id: 'b', note: 'Rent', active: true, next_date: '2026-12-16', amount_paise: 100000, type: 'expense', category: 'Housing' }

vi.mock('@/services/api', () => ({
  saveRow: vi.fn(() => Promise.resolve()),
  setTaskStatus: vi.fn(() => Promise.resolve()),
  setHabitStatus: vi.fn(),
}))
vi.mock('@/hooks/store', () => ({
  useTables: () => ({
    data: {
      tasks: [task],
      reminders: [reminder],
      workouts: [],
      routines: [],
      job_applications: [],
      interview_events: [],
      learning_topics: [],
    },
    loading: false,
    error: null,
  }),
  useTable: (t) => ({ rows: t === 'recurring_rules' ? [bill] : [] }),
}))
vi.mock('@/features/habits/useHabits', () => ({ useHabitRows: () => ({ habits: [], logs: [], loading: false, error: null }) }))
vi.mock('@/hooks/useSettings', () => ({
  useSettings: () => ({ settings: { timezone: 'Asia/Kolkata', week_starts_on: 1, currency: 'INR', workout_plan: {} } }),
}))
vi.mock('@/hooks/useToday', () => ({ useToday: () => '2026-12-16' }))
vi.mock('@/features/quick/QuickActions', () => ({ useQuick: () => ({ open: vi.fn() }) }))
vi.mock('@/features/security/useModuleLocks', () => ({ useModuleLocks: () => ({ closed }) }))
vi.mock('@/features/security/ModuleUnlock', () => ({ LockedModulesNotice: () => null }))

const show = () =>
  render(
    <MemoryRouter initialEntries={['/today']}>
      <TodayPage />
    </MemoryRouter>,
  )

describe('TodayPage', () => {
  beforeEach(() => {
    closed = []
    vi.clearAllMocks()
  })

  it('completes an overdue task in place', async () => {
    show()
    expect(screen.getByRole('list', { name: 'Overdue' })).toHaveTextContent('File taxes')
    await userEvent.click(screen.getByRole('button', { name: 'Complete File taxes' }))
    expect(setTaskStatus).toHaveBeenCalledWith(task, 'done', '2026-12-16')
  })

  it('ticks a repeating reminder on to its next day', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Complete Water plants' }))
    expect(saveRow).toHaveBeenCalledWith('reminders', reminder, { last_fired_on: '2026-12-16', remind_date: '2026-12-17' })
  })

  it('leaves out what a locked module holds', () => {
    const view = show()
    expect(screen.getByText('Rent')).toBeInTheDocument()
    view.unmount()
    closed = ['finance'] // recurring_rules is one of its tables
    show()
    expect(screen.queryByText('Rent')).not.toBeInTheDocument()
  })
})

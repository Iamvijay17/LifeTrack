// Midnight passes while something is being entered: what was typed stays, and is saved on the day (or month) it was entered for.
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const clock = vi.hoisted(() => ({ today: '2026-12-24', hear: new Set() }))
vi.mock('@/services/db', () => import('@lifetrack/data/testing/tableServer'))
vi.mock('@/hooks/useToday', async () => {
  const { useSyncExternalStore } = await import('react')
  const subscribe = (f) => {
    clock.hear.add(f)
    return () => clock.hear.delete(f)
  }
  return { useToday: () => useSyncExternalStore(subscribe, () => clock.today) }
})
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

import { server } from '@lifetrack/data/testing/tableServer'
import { TODAY, click, open, row, startEmpty, type } from './savesKit'
import { ChallengeDialog } from '@/features/challenges/ChallengeDialog'
import FinancePage from '@/features/finance/FinancePage'
import HealthPage from '@/features/health/HealthPage'
import NotesPage from '@/features/notes/NotesPage'
import { TaskDialog } from '@/features/planner/TaskDialog'
import QuickDialogs from '@/features/quick/QuickDialogs'
import { useToday } from '@/hooks/useToday'

const TOMORROW = '2026-12-25'
const itIs = (day) =>
  act(async () => {
    clock.today = day
    clock.hear.forEach((f) => f())
  })
beforeEach(() => {
  startEmpty()
  clock.today = TODAY
})

describe('a day page', () => {
  const journal = async (tables = {}) => {
    await open(tables, null, () => <NotesPage />)
    await userEvent.click(await screen.findByRole('tab', { name: /journal/i }))
    return screen.findByLabelText(/reflection/i)
  }
  it('the journal keeps its text and its day, and goes to the new day once saved', async () => {
    const box = await journal()
    await userEvent.type(box, 'A long day')
    await itIs(TOMORROW)
    expect(screen.getByLabelText(/reflection/i)).toHaveValue('A long day')
    expect(screen.getByText('How was Thursday?')).toBeInTheDocument()
    await click(/save entry/i)
    await waitFor(() => expect(row('journal_entries')).toMatchObject({ entry_date: TODAY, content: 'A long day' }))
    await screen.findByText('How was Friday?')
    expect(screen.getByLabelText(/reflection/i)).toHaveValue('')
    expect(server.rows.journal_entries).toHaveLength(1)
  })
  it('with nothing typed the journal goes to the new day at once', async () => {
    await journal()
    await itIs(TOMORROW)
    expect(screen.getByText('How was Friday?')).toBeInTheDocument()
  })
  it('text that is cleared again does not hold the day', async () => {
    const box = await journal()
    await userEvent.type(box, 'A')
    await userEvent.clear(box)
    await itIs(TOMORROW)
    expect(screen.getByText('How was Friday?')).toBeInTheDocument()
  })
  it('the daily health log', async () => {
    await open({}, null, () => <HealthPage />)
    await screen.findByLabelText(/^weight/i)
    await type(/^weight/i, '69')
    await itIs(TOMORROW)
    expect(screen.getByLabelText(/^weight/i)).toHaveValue(69)
    await click('Save log')
    await waitFor(() => expect(row('health_logs')).toMatchObject({ log_date: TODAY, weight_kg: 69 }))
    await waitFor(() => expect(screen.getByLabelText(/^weight/i)).toHaveValue(null))
  })
  it('the mood check-in', async () => {
    await open({}, null, () => <HealthPage />)
    await userEvent.click(await screen.findByRole('tab', { name: /mood/i }))
    await screen.findByRole('button', { name: 'Calm' })
    await click('Calm')
    await itIs(TOMORROW)
    expect(screen.getByRole('button', { name: 'Calm' })).toHaveAttribute('aria-pressed', 'true')
    await click('Save check-in')
    await waitFor(() => expect(row('health_logs')).toMatchObject({ log_date: TODAY, mood_tags: ['Calm'] }))
  })
})

describe('an open dialog', () => {
  const task = {
    id: 't1',
    title: 'Milk',
    notes: '',
    category: 'Personal',
    priority: 'medium',
    status: 'todo',
    due_date: TODAY,
    recurrence: 'none',
  }
  const title = () => screen.getByLabelText('Title')

  it('a new task, from Quick add', async () => {
    await open({}, null, () => <QuickDialogs kind="task" onClose={() => {}} />)
    await userEvent.type(title(), 'Buy milk')
    await itIs(TOMORROW)
    expect(title()).toHaveValue('Buy milk')
  })
  it('a task being edited', async () => {
    const Dialog = () => <TaskDialog open onOpenChange={() => {}} task={task} defaultDate={useToday()} />
    await open({}, null, () => <Dialog />)
    await userEvent.type(title(), ' and bread')
    await itIs(TOMORROW)
    expect(title()).toHaveValue('Milk and bread')
  })
  it('a workout, from Quick add', async () => {
    await open({}, null, () => <QuickDialogs kind="workout" onClose={() => {}} />)
    await userEvent.type(await screen.findByLabelText('Name'), ' legs')
    await itIs(TOMORROW)
    expect(screen.getByLabelText('Name')).toHaveValue('Workout legs')
  })
  it('a challenge', async () => {
    const Dialog = () => <ChallengeDialog open onOpenChange={() => {}} templates={[]} habits={[]} today={useToday()} />
    await open({}, null, () => <Dialog />)
    await userEvent.type(screen.getByLabelText('Name'), 'Read daily')
    await itIs(TOMORROW)
    expect(screen.getByLabelText('Name')).toHaveValue('Read daily')
  })
  it("the month's budget is kept, for the month it was typed for", async () => {
    clock.today = '2026-12-31'
    await open({}, null, () => <FinancePage />)
    await userEvent.click((await screen.findAllByRole('button', { name: /budget/i }))[0])
    const amount = await screen.findByLabelText('Monthly expense budget')
    await userEvent.clear(amount)
    await userEvent.type(amount, '25000')
    await itIs('2027-01-01')
    expect(screen.getByLabelText('Monthly expense budget')).toHaveValue('25000')
    expect(screen.getByRole('dialog')).toHaveTextContent('December 2026')
    await click('Save')
    await waitFor(() => expect(row('budgets')).toMatchObject({ month: '2026-12-01', amount_paise: 2500000 }))
  })
  it("a category's budget too", async () => {
    clock.today = '2026-12-31'
    await open({}, null, () => <FinancePage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Budget' }))
    await userEvent.type(await screen.findByLabelText('Monthly budget'), '8000')
    await itIs('2027-01-01')
    expect(screen.getByLabelText('Monthly budget')).toHaveValue('8000')
    await click('Save')
    await waitFor(() => expect(row('budgets')).toMatchObject({ month: '2026-12-01', amount_paise: 800000 }))
  })
})

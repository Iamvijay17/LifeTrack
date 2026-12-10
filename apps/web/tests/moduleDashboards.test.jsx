import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addDays } from '@lifetrack/utils'

const mocks = vi.hoisted(() => ({ rows: {} }))
vi.mock('@/hooks/store', () => ({
  useTable: (t) => ({ rows: mocks.rows[t] ?? [], loading: false, error: null, refetch: vi.fn() }),
}))

import PlannerDashboard from '@/features/planner/PlannerDashboard'
import GoalsDashboard from '@/features/goals/GoalsDashboard'
import NotesDashboard from '@/features/notes/NotesDashboard'

const today = '2026-12-10'
const settings = { timezone: 'Asia/Kolkata', week_starts_on: 1 }
const base = { created_at: '2026-12-01T05:00:00Z' }

beforeEach(() => {
  mocks.rows = {}
})

describe('PlannerDashboard', () => {
  const task = (o) => ({ ...base, id: o.title, status: 'pending', priority: 'medium', category: 'Gym', ...o })
  it('shows dashes, not zero percent, before anything was due', () => {
    render(<PlannerDashboard tasks={[]} today={today} settings={settings} onOpenDay={() => {}} />)
    expect(screen.getAllByText('—')).toHaveLength(2)
    expect(screen.getByText('no tasks were due')).toBeInTheDocument()
  })
  it('changes with the period and opens a day of the coming week', async () => {
    const open = vi.fn()
    const tasks = [
      task({ title: 'a', status: 'done', due_date: '2026-12-09', completed_at: '2026-12-09T05:00:00Z' }),
      task({ title: 'b', status: 'done', due_date: '2026-11-20', completed_at: '2026-11-20T05:00:00Z' }),
      task({ title: 'c', due_date: addDays(today, 1) }),
    ]
    render(<PlannerDashboard tasks={tasks} today={today} settings={settings} onOpenDay={open} />)
    expect(screen.getByRole('img', { name: /Tasks completed/ })).toBeInTheDocument()
    expect(screen.getByText('2 done · 1 open')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: '7 days' }))
    expect(screen.getByText('1 done · 1 open')).toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('list', { name: /next 7 days/ })).getByRole('button', { name: /Fri/ }))
    expect(open).toHaveBeenCalledWith('2026-12-11')
  })
})

describe('GoalsDashboard', () => {
  it('names the goals that are behind or late and lists their milestones', () => {
    const goal = (o) => ({ ...base, status: 'active', category: 'Career', manual_progress: 0, start_date: '2026-12-01', ...o })
    render(
      <GoalsDashboard
        goals={[goal({ id: 'g1', title: 'Ship', due_date: '2026-12-12' }), goal({ id: 'g2', title: 'Read', due_date: '2026-12-05' })]}
        milestones={[{ id: 'm', goal_id: 'g1', title: 'Beta', done: false, due_date: '2026-12-11' }]}
        sessions={[]}
        today={today}
        settings={settings}
      />,
    )
    const [first, second] = within(screen.getByRole('list', { name: 'Pace of active goals' })).getAllByRole('listitem')
    expect(first).toHaveTextContent('ReadOverdue')
    expect(second).toHaveTextContent(/ShipBehind.*82% expected by now/)
    expect(within(screen.getByRole('list', { name: 'Next milestones' })).getByText('Beta')).toBeInTheDocument()
  })
})

describe('NotesDashboard', () => {
  it('reads the journal, and a category or tag opens its notes', async () => {
    mocks.rows = {
      journal_entries: [
        { entry_date: today, mood: 4 },
        { entry_date: '2026-12-09', mood: null },
      ],
    }
    const onCategory = vi.fn()
    const onTag = vi.fn()
    const notes = [{ ...base, id: 'n', category: 'Ideas', tags: ['react'], pinned: false }]
    render(<NotesDashboard notes={notes} today={today} settings={settings} onCategory={onCategory} onTag={onTag} />)
    expect(screen.getByText('days in a row')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /^Mood:/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Ideas/ }))
    await userEvent.click(screen.getByRole('button', { name: /#react/ }))
    expect(onCategory).toHaveBeenCalledWith('Ideas')
    expect(onTag).toHaveBeenCalledWith('react')
  })
})

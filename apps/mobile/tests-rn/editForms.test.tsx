// The phone's edit forms with the real store: another device changes the row while the form is open, and a refetch brings it in. Saving must send
// only what was changed in the form, compared with the row the form was filled from.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'

const mockServer: { rows: Record<string, any[]>; sent: [string, any][] } = { rows: {}, sent: [] }
jest.mock('../src/lib/supabase', () => ({
  supabase: null,
  db: {
    list: async (t: string) => (mockServer.rows[t] ?? []).map((r) => ({ ...r })),
    update: async (t: string, id: string, patch: any) => {
      mockServer.sent.push([t, patch])
      const row = mockServer.rows[t].find((r) => r.id === id)
      return { ...Object.assign(row, patch) }
    },
  },
}))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))

import { SafeAreaProvider } from 'react-native-safe-area-context'
import { queryClient, store } from '../src/data/client'
import { useTable } from '../src/data/useTable'
import { TransactionForm } from '../src/features/finance/forms'
import { GoalForm } from '../src/features/goals/GoalForm'
import { HabitForm } from '../src/features/habits/HabitForm'
import { TaskForm } from '../src/features/planner/TaskForm'
import { ReminderForm } from '../src/features/reminders/ReminderForm'
import { ThemeProvider } from '../src/providers/ThemeProvider'

const TODAY = '2026-12-24'
const onClose = jest.fn()
const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const wrapper = ({ children }: any) => <SafeAreaProvider initialMetrics={metrics}><QueryClientProvider client={queryClient}><ThemeProvider>{children}</ThemeProvider></QueryClientProvider></SafeAreaProvider>
function Edit({ table, form }: { table: string; form: (row: any) => React.ReactElement }) {
  const { rows } = useTable<any>(table)
  return rows.length ? form(rows[0]) : null
}
const open = async (table: string, row: object, field: string, form: (row: any) => React.ReactElement) => {
  mockServer.rows = { [table]: [{ id: 'r1', user_id: 'u1', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...row }] }
  await render(<Edit table={table} form={form} />, { wrapper })
  await screen.findByLabelText(field)
}
const elsewhere = async (table: string, patch: object) => {
  Object.assign(mockServer.rows[table][0], patch, { updated_at: '2026-12-24T08:00:00Z' })
  await act(async () => { await store.refetch(table) })
}
const save = async (button = 'Save changes') => {
  await fireEvent.press(screen.getByText(button))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
}

beforeEach(() => { Object.assign(mockServer, { rows: {}, sent: [] }); onClose.mockClear() })
afterEach(async () => { await cleanup(); queryClient.clear() })

const TASK = { title: 'Pay rent', notes: '', category: 'Personal', priority: 'medium', status: 'pending', due_date: TODAY, recurrence: 'none', recurrence_until: null, start_time: '09:00:00', end_time: '10:00:00' }
const taskForm = (r: any) => <TaskForm visible task={r} defaultDate={TODAY} onClose={onClose} />

it('task: a new title does not put the old due date back', async () => {
  await open('tasks', TASK, 'Title', taskForm)
  await elsewhere('tasks', { due_date: '2026-12-30' })
  await fireEvent.changeText(screen.getByLabelText('Title'), 'Pay the rent')
  await save()
  expect(mockServer.sent).toEqual([['tasks', { title: 'Pay the rent' }]])
  expect(mockServer.rows.tasks[0].due_date).toBe('2026-12-30')
})
it('nothing changed: the form closes and nothing is sent, even when the row changed meanwhile', async () => {
  await open('tasks', TASK, 'Title', taskForm)
  await elsewhere('tasks', { title: 'Renamed elsewhere', due_date: null, start_time: null, end_time: null })
  await save()
  expect(mockServer.sent).toEqual([])
})
it('task: a new repeat goes with its date', async () => {
  await open('tasks', TASK, 'Title', taskForm)
  await elsewhere('tasks', { due_date: '2026-12-30' })
  await fireEvent.press(screen.getByText('Every week'))
  await save()
  expect(mockServer.sent).toEqual([['tasks', { due_date: TODAY, recurrence: 'weekly', recurrence_until: null }]])
})
it('transaction: a new note keeps the amount corrected elsewhere', async () => {
  await open('transactions', { type: 'expense', amount_paise: 50000, category: 'Food', txn_date: TODAY, payment_method: 'UPI', note: '' }, 'Note', (r) => <TransactionForm visible txn={r} defaultType="expense" today={TODAY} onClose={onClose} />)
  await elsewhere('transactions', { amount_paise: 55000 })
  await fireEvent.changeText(screen.getByLabelText('Note'), 'Lunch')
  await save()
  expect(mockServer.sent).toEqual([['transactions', { note: 'Lunch' }]])
})
it('goal and habit: a new name keeps the dates and the schedule changed elsewhere', async () => {
  await open('goals', { title: 'Run', notes: '', category: 'Fitness', period: 'monthly', start_date: '2026-12-01', due_date: null, target_minutes: 90, manual_progress: 10 }, 'Goal', (r) => <GoalForm visible goal={r} today={TODAY} onClose={onClose} />)
  await elsewhere('goals', { due_date: '2026-12-31', manual_progress: 40 })
  await fireEvent.changeText(screen.getByLabelText('Goal'), 'Run 5k')
  await save()
  expect(mockServer.sent).toEqual([['goals', { title: 'Run 5k' }]])
  await cleanup(); onClose.mockClear(); mockServer.sent = []
  await open('habits', { name: 'Read', description: '', color: '#14B8A6', frequency: 'daily', days_of_week: [], weekly_target: 3, start_date: '2026-01-01' }, 'Name', (r) => <HabitForm visible habit={r} today={TODAY} onClose={onClose} />)
  await elsewhere('habits', { frequency: 'weekly', weekly_target: 5 })
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Read books')
  await save()
  expect(mockServer.sent).toEqual([['habits', { name: 'Read books' }]])
})
it('reminder: new wording keeps the date moved elsewhere', async () => {
  await open('reminders', { kind: 'custom', title: 'Bill', remind_date: '2027-02-28', remind_time: '09:00:00', repeat: 'monthly', anchor_day: 31, priority: 'normal', body: '', active: true, last_fired_on: '2027-01-31' }, 'Remind me to', (r) => <ReminderForm visible reminder={r} today={TODAY} onClose={onClose} />)
  await elsewhere('reminders', { remind_date: '2027-03-05', anchor_day: 5 })
  await fireEvent.changeText(screen.getByLabelText('Remind me to'), 'Pay the bill')
  await save()
  expect(mockServer.sent).toEqual([['reminders', { title: 'Pay the bill' }]])
})

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { QueryClientProvider } from '@tanstack/react-query'

// The real forms and screens without a connection: they save, close and show the change as they do with one, and the server has it once it is back.
jest.mock('../src/lib/supabase', () => {
  const { createTestServer } = jest.requireActual('@lifetrack/data/testing/offlineDevice')
  const server = createTestServer('u1', { links: true })
  ;(globalThis as any).__server = server
  return { db: server.db, supabase: null, authService: null }
})
jest.mock('../src/lib/security', () => ({ security: null }))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }), useSegments: () => [], useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }))
jest.mock('../src/features/smart/BannerSlot', () => ({ BannerSlot: () => null }))
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default)

import Habits from '../app/(app)/(tabs)/habits'
import { connection } from '../src/data/connection'
import { queryClient, store } from '../src/data/client'
import { sync } from '../src/data/syncDevice'
import { useTable } from '../src/data/useTable'
import { TransactionForm } from '../src/features/finance/forms'
import { MeasurementForm } from '../src/features/fitness/forms'
import { SleepTab } from '../src/features/health/SleepTab'
import { WellnessTab } from '../src/features/health/WellnessTab'
import { Journal } from '../src/features/notes/Journal'
import { NoteForm } from '../src/features/notes/NoteForm'
import { TaskForm } from '../src/features/planner/TaskForm'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { rowOf } from '../tests/rows'

const { todayStr } = require('@lifetrack/utils')
const TODAY: string = todayStr('Asia/Kolkata')
const server = (globalThis as any).__server
const TABLES = ['tasks', 'habits', 'habit_logs', 'transactions', 'notes', 'journal_entries', 'health_logs', 'sleep_sessions', 'body_measurements']
const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
const onClose = jest.fn()
const show = (el: React.ReactElement) => render(el, { wrapper: ({ children }: any) => <ThemeProvider><QueryClientProvider client={queryClient}>{children}</QueryClientProvider></ThemeProvider> })
/** What was on the server and loaded into the app before the connection went. */
const had = async (table: string, row: object) => { const [r] = await server.other.insert(table, [row]); await store.load(table); server.online = false; return r }
const gone = async (...tables: string[]) => { for (const t of tables) await store.load(t); server.online = false }
const press = async (name: string | RegExp) => { await fireEvent.press(screen.getByRole('button', { name })) }
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text)
const closed = async () => { await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1)); onClose.mockClear() }
/** Nothing has reached the server yet; then the connection is back. */
const arrives = async (table: string, rows: object[]) => {
  expect(alert).not.toHaveBeenCalled()
  expect(sync.getStatus()).toMatchObject({ offline: true, failed: 0, conflicts: 0 })
  expect(sync.getStatus().waiting).toBeGreaterThan(0)
  await act(async () => { server.online = true; sync.tryNow(); await new Promise((r) => setTimeout(r, 50)) })
  await waitFor(() => expect(sync.getStatus()).toMatchObject({ offline: false, total: 0 }))
  expect(server.rows(table)).toMatchObject(rows)
  expect(server.rows(table)).toHaveLength(rows.length)
}

beforeEach(async () => {
  jest.clearAllMocks()
  server.online = true
  for (const t of TABLES) await server.other.removeMany(t, server.rows(t).map((r: any) => r.id))
  sync.setOwner('u1')
  sync.setAccess(true)
})
afterEach(async () => {
  await cleanup()
  await sync.wipe('u1')
  sync.setOwner(null)
  connection.reached()
  queryClient.clear()
})

it('a task: added, then edited', async () => {
  await gone('tasks')
  const form = (task: any) => <TaskForm visible task={task} defaultDate={TODAY} onClose={onClose} />
  await show(form(null))
  await type('Title', 'Milk')
  await press('Add task')
  await closed()
  await cleanup()
  const [task] = store.peek('tasks')
  expect(task).toMatchObject({ title: 'Milk', due_date: TODAY })
  await show(form(task))
  await type('Title', 'Oat milk')
  await press('Save changes')
  await closed()
  await arrives('tasks', [{ id: task!.id, title: 'Oat milk', due_date: TODAY }])
})
it('a transaction and a note', async () => {
  await gone('transactions', 'notes')
  await show(<TransactionForm visible txn={null} defaultType="expense" today={TODAY} onClose={onClose} />)
  await fireEvent.changeText(screen.getByPlaceholderText('0.00'), '120')
  await press('Add')
  await closed()
  await cleanup()
  await show(<NoteForm visible note={null} goals={[]} tasks={[]} categories={[]} onClose={onClose} />)
  await type('Title', 'Idea')
  await type('Content (Markdown)', 'x')
  await press('Save note')
  await closed()
  await arrives('transactions', [{ amount_paise: 12000, txn_date: TODAY }])
  expect(server.rows('notes')).toMatchObject([{ title: 'Idea', body: 'x' }])
})
it('a note of a task that was deleted meanwhile opens and is saved, without the link', async () => {
  const [task] = await server.other.insert('tasks', [{ title: 'Trip' }])
  await store.load('tasks')
  const note = await had('notes', { title: 'Packing', body: 'x', task_id: task.id })
  await act(async () => { await store.remove('tasks', task.id) })
  await show(<NoteForm visible note={store.peek('notes')[0]} goals={[]} tasks={store.peek('tasks')} categories={[]} onClose={onClose} />)
  expect(screen.getByLabelText('Attach to task: none')).toBeOnTheScreen()
  await type('Title', 'Packing list')
  await press('Save changes')
  await closed()
  await arrives('notes', [{ id: note.id, title: 'Packing list', body: 'x', task_id: null }])
  expect(server.rows('tasks')).toEqual([])
})
it('the journal: two saves of one day, and what was not changed stays as it is on the server', async () => {
  const entry = await had('journal_entries', { entry_date: TODAY, content: 'Good day', wins: '', mood: null })
  await show(<Journal date={TODAY} />)
  await type('Reflection', 'Good day, and a walk')
  await press('Save entry')
  await waitFor(() => expect(screen.getByText('Saved')).toBeOnTheScreen())
  await type('Wins', 'Walked')
  await press('Save entry')
  await waitFor(() => expect(screen.getByText('Saved')).toBeOnTheScreen())
  expect(screen.getByLabelText('Reflection').props.value).toBe('Good day, and a walk')
  await server.other.update('journal_entries', entry.id, { mood: 5 }) // meanwhile, on the web
  await arrives('journal_entries', [{ id: entry.id, content: 'Good day, and a walk', wins: 'Walked', mood: 5 }])
  expect(screen.getByLabelText('Wins').props.value).toBe('Walked')
})
it('a habit is ticked', async () => {
  await had('habits', { id: 'h1', name: 'Read', frequency: 'daily', days_of_week: [], start_date: '2026-01-01', color: '#14B8A6', archived_at: null })
  server.online = true
  await gone('habit_logs')
  await show(<Habits />)
  await fireEvent.press(await screen.findByLabelText('Complete Read'))
  await waitFor(() => expect(screen.getByLabelText('Undo Read')).toBeOnTheScreen())
  await arrives('habit_logs', [{ habit_id: 'h1', log_date: TODAY, status: 'done' }])
})
it('the check-in, a nap and body measurements', async () => {
  await gone('health_logs', 'sleep_sessions', 'body_measurements')
  const Check = () => <WellnessTab logs={useTable('health_logs').rows} today={TODAY} settings={rowOf('user_settings', { week_starts_on: 1 })} />
  await show(<Check />)
  await type('Notes', 'Rested')
  await press('Save check-in')
  await waitFor(() => expect(store.peek('health_logs')).toMatchObject([{ log_date: TODAY, notes: 'Rested' }]))
  await cleanup()
  await show(<MeasurementForm visible today={TODAY} onClose={onClose} />)
  await type('Weight (kg)', '70.5')
  await type('Waist (cm)', '80')
  await press('Save')
  await closed()
  expect(store.peek('health_logs')).toMatchObject([{ notes: 'Rested', weight_kg: 70.5 }]) // still one log for the day
  await cleanup()
  await act(async () => { await store.insert('sleep_sessions', { log_date: TODAY, kind: 'nap', start_time: '14:00', end_time: '14:30', duration_minutes: 30, notes: '' }) })
  await show(<SleepTab logs={[]} today={TODAY} goalMinutes={480} />)
  await press(/^Edit /)
  await type('Notes', 'Short')
  await press(/^(Save|Update)/)
  await waitFor(() => expect(store.peek('sleep_sessions')).toMatchObject([{ notes: 'Short' }]))
  await arrives('health_logs', [{ log_date: TODAY, notes: 'Rested', weight_kg: 70.5 }])
  expect(server.rows('body_measurements')).toMatchObject([{ measured_on: TODAY, waist_cm: 80 }])
  expect(server.rows('sleep_sessions')).toMatchObject([{ notes: 'Short', start_time: '14:00' }])
})

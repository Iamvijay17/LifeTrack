// What one tap does on single screens, with the real store: it can be taken back, it is seen at once, it leads to what it names. (The kit is savesKit.tsx.)
import { Alert } from 'react-native'
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native'

const mockClock = { today: '2026-12-24', hear: new Set<() => void>() }
const mockParams: { tab?: string } = {}
jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('expo-notifications', () => ({ getPermissionsAsync: async () => ({ granted: false }) }))
jest.mock('../src/hooks/useToday', () => {
  const { useSyncExternalStore } = require('react')
  const subscribe = (f: () => void) => { mockClock.hear.add(f); return () => { mockClock.hear.delete(f) } }
  return { useToday: () => useSyncExternalStore(subscribe, () => mockClock.today) }
})
jest.mock('expo-router', () => ({ usePreventRemove: () => {}, useRouter: () => ({ push: jest.fn(), back: jest.fn(), setParams: jest.fn(), canGoBack: () => true }), useSegments: () => [], useFocusEffect: () => {}, useLocalSearchParams: () => mockParams }))

import { TEMPLATES } from '@lifetrack/core/automation'
import { server } from '@lifetrack/data/testing/tableServer'
import { TODAY, endClean, open, press, row, slow, tap, type, value } from './savesKit'
import Finance from '../app/(app)/(tabs)/finance'
import Calendar from '../app/(app)/module/calendar'
import Nutrition from '../app/(app)/module/nutrition'
import Routines from '../app/(app)/module/routines'
import TimeAudit from '../app/(app)/module/time'
import { ApplicationDetail } from '../src/features/jobs/ApplicationDetail'
import { WorkoutForm } from '../src/features/fitness/forms'
import { SmartToastHost, resetSmartToasts } from '../src/features/smart/SmartToast'

let alert: jest.SpyInstance
const answer = (label: string) => act(async () => { alert.mock.lastCall![2].find((b: { text: string }) => b.text === label).onPress() })
beforeEach(() => { mockClock.today = TODAY; delete mockParams.tab; resetSmartToasts(); alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {}) })
afterEach(async () => { await endClean(); alert.mockRestore() })
afterAll(() => new Promise((done) => setTimeout(done, 800))) // the sheet's animation
const T8 = { timeout: 8000 }
const show = (tables: Record<string, object[]>, page: React.ReactElement) => open(tables, null, () => <>{page}<SmartToastHost /></>)

it('calendar: a ticked task can be taken back', async () => {
  await show({ tasks: [{ title: 'Milk', due_date: TODAY, status: 'pending', priority: 'medium', category: 'Personal' }] }, <Calendar />)
  await fireEvent.press(await screen.findByLabelText('Complete Milk', {}, T8))
  await waitFor(() => expect(row('tasks').status).toBe('done'))
  await fireEvent.press(await screen.findByLabelText('Undo'))
  await waitFor(() => expect(row('tasks').status).toBe('pending'))
}, 60000)

it('finance: a duplicated transaction says where it went, and can be taken back', async () => {
  await show({ transactions: [{ type: 'expense', amount_paise: 25000, category: 'Food', txn_date: '2026-12-20', payment_method: 'UPI', note: 'Lunch out' }] }, <Finance />)
  await fireEvent.press(await screen.findByLabelText(/^Lunch out, .*Options/, {}, T8))
  await fireEvent.press(screen.getByText(/^Duplicate/))
  await screen.findByText('Added again for today')
  expect(server.rows.transactions!.map((t) => t.txn_date)).toEqual(['2026-12-20', TODAY])
  await fireEvent.press(screen.getByLabelText('Undo'))
  await waitFor(() => expect(server.rows.transactions).toHaveLength(1))
}, 60000)

it('food: a quickly added one can be taken back, and Back in the picker returns to the search', async () => {
  await show({ food_logs: [{ name: 'Idli', log_date: '2026-12-23', meal_type: 'lunch', kcal: 100, base_key: 'idli' }] }, <Nutrition />)
  await fireEvent.press(await screen.findByLabelText('Idli · 100', {}, T8))
  await screen.findByText(/^Added Idli to /)
  expect(server.rows.food_logs).toHaveLength(2)
  await fireEvent.press(screen.getByLabelText('Undo'))
  await waitFor(() => expect(server.rows.food_logs).toHaveLength(1))
  await fireEvent.press(screen.getAllByRole('button', { name: 'Log food' })[0]!)
  await type('Search foods', 'idli')
  await fireEvent.press(screen.getByLabelText(/^Rava idli, /))
  await tap('Back to results')
  expect(value('Search foods')).toBe('idli')
}, 60000)

it('jobs: the stage that is tapped is marked at once, and goes back when it was not saved', async () => {
  const app = { company: 'Acme', job_title: 'Dev', status: 'applied', applied_date: TODAY, prep_checklist: [{ id: 'p1', text: 'Resume', done: false }] }
  const none = () => {}
  await open({ job_applications: [app] }, 'job_applications', (rows) => <ApplicationDetail app={rows[0]} history={[]} events={[]} tz="Asia/Kolkata" today={TODAY} onClose={none} onEdit={none} onSchedule={none} onEditInterview={none} />, 'Resume')
  const go = slow('writes')
  await press('Rejected')
  expect(screen.getByRole('button', { name: 'Rejected' })).toBeSelected()
  expect(row('job_applications').status).toBe('applied')
  await go()
  await waitFor(() => expect(row('job_applications').status).toBe('rejected'))
  await fireEvent.press(screen.getByLabelText('Resume'))
  await waitFor(() => expect(row('job_applications').prep_checklist[0].done).toBe(true))
}, 60000)

it('time audit: goes to the new day after midnight', async () => {
  await show({}, <TimeAudit />)
  await screen.findByText('Nothing logged yet today', {}, T8)
  const itIs = (day: string) => act(async () => { mockClock.today = day; mockClock.hear.forEach((f) => f()) })
  await itIs('2026-12-25')
  screen.getByText('Nothing logged yet today')
  await tap('Previous day')
  await itIs('2026-12-26')
  screen.getByText('Thursday, 24 December') // a day that was chosen stays
}, 60000)

describe('routines', () => {
  const run = { workflow_id: 'w1', workflow_name: 'Weekly plan', status: 'failed', retryable: true, error: 'No answer.', trigger_kind: 'schedule', trigger_info: {}, source: 'app' }
  it('a notification about a failed one opens the history', async () => {
    mockParams.tab = 'history'
    await show({ automation_executions: [run] }, <Routines />)
    await screen.findByText('Weekly plan', {}, T8)
    screen.getByText('Failed')
  }, 60000)
  it('two ready-made ones tapped quickly are both added, one tapped twice is not', async () => {
    await show({}, <Routines />)
    await fireEvent.press(await screen.findByText('Browse routines', {}, T8))
    const [a, b] = TEMPLATES.filter((t) => t.group === 'Routines').map((t) => t.name) as [string, string]
    const card = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) })
    const add = (name: string) => act(async () => { card(name).props.onClick({ stopPropagation() {}, nativeEvent: {} }) })
    const go = slow('writes')
    await add(a); await add(a); await add(b)
    expect(screen.getAllByText('Adding…')).toHaveLength(2)
    await go()
    await waitFor(() => expect(server.rows.automation_workflows!.map((w) => w.name).sort()).toEqual([a, b].sort()))
  }, 60000)
})

describe('a workout that is being entered', () => {
  const routine = (id: string, name: string, exercise: string) => ({ id, name, notes: '', exercises: [{ name: exercise, sets: 1, reps: 5, weight_kg: 60 }] }) as never
  const PUSH = routine('r1', 'Push', 'Bench'), PULL = routine('r2', 'Pull', 'Row')
  const form = () => open({}, null, () => <WorkoutForm visible workout={null} sets={[]} routines={[PUSH, PULL]} library={[]} date={TODAY} routineId="r1" onClose={() => {}} />, 'Duration (min)')
  const choose = async (name: string) => {
    await fireEvent.press(screen.getByRole('button', { name: /^Routine/ }))
    await act(async () => { screen.getByRole('radio', { name }).props.onClick({ stopPropagation() {}, nativeEvent: {} }) })
  }
  it('another routine asks before it replaces the sets that were entered', async () => {
    await form()
    await choose('Pull')
    expect(alert).not.toHaveBeenCalled() // nothing was entered yet
    await tap('＋ Set')
    await choose('Push')
    expect(alert.mock.lastCall![0]).toBe('Use the exercises of “Push”?')
    await answer('Cancel')
    screen.getByDisplayValue('Row')
    await choose('Push')
    await answer('Replace')
    screen.getByDisplayValue('Bench')
  }, 60000)
  it('Remove asks before an exercise goes with its sets', async () => {
    await form()
    await press('Remove')
    expect(alert.mock.lastCall![0]).toBe('Remove Bench?')
    await answer('Remove')
    expect(screen.queryByDisplayValue('Bench')).toBeNull()
  }, 60000)
})

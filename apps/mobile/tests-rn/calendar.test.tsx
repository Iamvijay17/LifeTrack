import { Alert } from 'react-native'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { api, queryClient } from '../src/data/client'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { Accent } from '../src/ui/accent'
import Calendar from '../app/(app)/module/calendar'
import Dashboard from '../app/(app)/(tabs)/index'

// The Calendar screen on the same data path as the app, against a small in-memory database. Today is Wednesday 23 December 2026 in Kolkata.
const TZ = 'Asia/Kolkata'
let mockTables: Record<string, any[]> = {}
let mockFail: Record<string, Error> = {}
let mockParams: Record<string, string> = {}
const mockPush = jest.fn()
const mockNavigate = jest.fn()

jest.mock('../src/lib/supabase', () => {
  const rows = (t: string) => (mockTables[t] ??= [])
  const guard = (t: string) => { if (mockFail[t]) throw mockFail[t] }
  return {
    db: {
      list: async (t: string) => { guard(t); return rows(t).map((r) => ({ ...r })) },
      rpc: async () => null,
      insert: async (t: string, input: any[]) => { guard(t); return input.map((r) => { const row = { id: `new-${rows(t).length}`, ...r }; rows(t).push(row); return row }) },
      update: async (t: string, id: string, patch: any) => { guard(t); return { ...Object.assign(rows(t).find((r) => r.id === id), patch) } },
      upsert: async (t: string, input: any[]) => { guard(t); return input.map((r) => { const row = { id: `x-${rows(t).length}`, ...r }; rows(t).push(row); return row }) },
      remove: async (t: string, id: string) => { guard(t); mockTables[t] = rows(t).filter((r) => r.id !== id) },
      removeMany: async (t: string, ids: string[]) => { guard(t); mockTables[t] = rows(t).filter((r) => !ids.includes(r.id)) },
    },
    supabase: null,
    authService: null,
  }
})
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, navigate: mockNavigate, replace: jest.fn(), back: jest.fn(), canGoBack: () => true }),
  useSegments: () => [],
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => {},
}))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-12-23' }))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: {}, loading: false, email: 'ann@example.com', displayName: 'Ann Lee' }) }))

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const show = (Screen: React.ComponentType = Calendar) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider><QueryClientProvider client={queryClient}><Accent module="planner"><Screen /></Accent></QueryClientProvider></ThemeProvider>
    </SafeAreaProvider>,
  )
const event = (o = {}) => ({ id: 'e1', title: 'Standup', description: '', location: '', category: 'personal', category_label: '', priority: 'medium', color: null, all_day: false, starts_at: '2026-12-21T03:30:00.000Z', ends_at: '2026-12-21T04:00:00.000Z', timezone: TZ, rrule: null, alert_minutes: [], goal_id: null, topic_id: null, application_id: null, routine_id: null, ...o })
const DAILY = { rrule: { freq: 'daily' } }
const task = (o = {}) => ({ id: 't1', title: 'Pay rent', notes: '', category: 'Finance', priority: 'high', status: 'pending', due_date: '2026-12-23', recurrence: 'none', recurrence_until: null, start_time: null, end_time: null, alert_minutes: [], color: null, location: '', created_at: '2026-12-20T00:00:00Z', ...o })
const settings = (o = {}) => [{ id: 's', user_id: 'u', timezone: TZ, week_starts_on: 1, currency: 'INR', ...o }]
const press = async (el: any) => { await fireEvent.press(el) }
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const openItem = async (name: RegExp) => press(await screen.findByRole('button', { name }, { timeout: 8000 }))

beforeEach(() => { mockTables = { user_settings: settings() }; mockFail = {}; mockParams = {}; jest.clearAllMocks() })
afterEach(async () => { await cleanup(); queryClient.clear(); jest.restoreAllMocks() })
afterAll(() => new Promise((done) => setTimeout(done, 1200)))

describe('the month and the day', () => {
  it('marks days, says how much is on them, and lists the chosen day', async () => {
    mockTables.calendar_events = [event({ starts_at: '2026-12-23T03:30:00.000Z', ends_at: '2026-12-23T04:00:00.000Z' }), event({ id: 'e2', title: 'Trip', all_day: true, starts_at: '2026-12-23T18:30:00.000Z', ends_at: '2026-12-25T18:30:00.000Z' })]
    mockTables.tasks = [task()]
    await show()
    expect(await screen.findByRole('button', { name: 'Wednesday, 23 December 2026, today, 2 items' }, { timeout: 8000 })).toBeSelected()
    expect(button('Event: Standup, 9:00 AM – 9:30 AM')).toBeTruthy()
    expect(button('Task: Pay rent, Due')).toBeTruthy()
    await press(button('Friday, 25 December 2026, 1 item'))
    expect(screen.getByText('Fri, 25 Dec')).toBeTruthy()
    expect(button(/^Event: Trip, 24 Dec – 25 Dec/)).toBeTruthy()
    expect(screen.queryByText('Standup')).toBeNull()
  })
  it('starts the week where the user chose and uses the 24 hour clock when asked', async () => {
    mockTables.user_settings = settings({ week_starts_on: 0, calendar_prefs: { time_format: '24h' } })
    mockTables.calendar_events = [event({ starts_at: '2026-12-23T09:30:00.000Z', ends_at: '2026-12-23T10:30:00.000Z' })]
    await show()
    expect(await screen.findByRole('button', { name: 'Event: Standup, 15:00 – 16:00' }, { timeout: 8000 })).toBeTruthy()
    expect(screen.getAllByTestId(/^day-/)[0].props.testID).toBe('day-2026-11-29')
  })
  it('pages months and comes back', async () => {
    await show()
    await press(await screen.findByRole('button', { name: 'Next month' }, { timeout: 8000 }))
    expect(screen.getByText('January 2027')).toBeTruthy()
    expect(screen.getByTestId('day-2027-01-23')).toBeSelected()
    await press(button('This month'))
    expect(screen.getByTestId('day-2026-12-23')).toBeSelected()
  })
  it('opens on the day a link names', async () => {
    mockParams = { date: '2027-02-14' }
    await show()
    expect(await screen.findByText('February 2027', {}, { timeout: 8000 })).toBeTruthy()
  })
  it('ticks a task from the list', async () => {
    mockTables.tasks = [task()]
    const spy = jest.spyOn(api, 'setTaskStatus').mockResolvedValue({} as never)
    await show()
    await press(await screen.findByLabelText('Complete Pay rent', {}, { timeout: 8000 }))
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), 'done', '2026-12-23')
  })
})

describe('creating', () => {
  it('needs a title, then saves the event on the chosen day', async () => {
    await show()
    await press(await screen.findByTestId('day-2026-12-24', {}, { timeout: 8000 }))
    await press(button('Add to Thursday, 24 December'))
    await press(button('Add event'))
    expect(await screen.findByText('Give it a title')).toBeTruthy()
    await fireEvent.changeText(screen.getByLabelText('Title'), 'Dentist')
    await fireEvent(screen.getByRole('switch', { name: 'All day' }), 'valueChange', true)
    await press(button('10 minutes before'))
    await press(button('Teal'))
    await press(button('Add event'))
    await waitFor(() => expect(mockTables.calendar_events).toHaveLength(1))
    expect(mockTables.calendar_events[0]).toMatchObject({ title: 'Dentist', all_day: true, starts_at: '2026-12-23T18:30:00.000Z', ends_at: '2026-12-24T18:30:00.000Z', timezone: TZ, alert_minutes: [10], color: '#14B8A6', rrule: null })
    expect(await screen.findByRole('button', { name: 'Event: Dentist, All day' })).toBeTruthy()
  })
  it('a custom weekly repeat starts with the day it is on', async () => {
    await show()
    await press(await screen.findByRole('button', { name: 'New event or task' }, { timeout: 8000 }))
    await fireEvent.changeText(screen.getByLabelText('Title'), 'Class')
    await press(button('Repeat: Does not repeat'))
    await press(screen.getByRole('radio', { name: 'Custom…' }))
    await fireEvent.changeText(screen.getByLabelText('Repeat every'), '2')
    await press(button('Fri'))
    await press(button('Add event'))
    await waitFor(() => expect(mockTables.calendar_events).toHaveLength(1))
    expect(mockTables.calendar_events[0].rrule).toEqual({ freq: 'weekly', interval: 2, byWeekday: [3, 5] })
  })
  it('a failed save says so and keeps what was typed', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    await show()
    await press(await screen.findByRole('button', { name: 'New event or task' }, { timeout: 8000 }))
    await fireEvent.changeText(screen.getByLabelText('Title'), 'Dentist')
    mockFail.calendar_events = new TypeError('Network request failed')
    await press(button('Add event'))
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not save', expect.any(String)))
    expect(screen.getByLabelText('Title').props.value).toBe('Dentist')
  })
})

describe('repeating events', () => {
  beforeEach(() => { mockTables.calendar_events = [event(DAILY)]; mockTables.calendar_event_exceptions = [] })
  const editTitle = async (title: string) => {
    await show()
    await openItem(/^Event: Standup/)
    await press(button('Edit'))
    await fireEvent.changeText(await screen.findByLabelText('Title'), title)
    await press(button('Save changes'))
  }
  it('asks how far an edit reaches; one event becomes an exception', async () => {
    await editTitle('Retro')
    expect(await screen.findByRole('radio', { name: 'This event' })).toBeChecked()
    await press(button('Save chosen events'))
    await waitFor(() => expect(mockTables.calendar_event_exceptions).toHaveLength(1))
    expect(mockTables.calendar_event_exceptions[0]).toMatchObject({ event_id: 'e1', occurrence_date: '2026-12-23', status: 'modified', title: 'Retro', starts_at: null })
    expect(await screen.findByRole('button', { name: /^Event: Retro/ })).toBeTruthy()
  })
  it('this and following cuts the series and starts a new one', async () => {
    await editTitle('Sync')
    await press(await screen.findByRole('radio', { name: 'This and following events' }))
    await press(button('Save chosen events'))
    await waitFor(() => expect(mockTables.calendar_events).toHaveLength(2))
    expect(mockTables.calendar_events.map((e) => [e.title, e.rrule.until ?? null])).toEqual([['Standup', '2026-12-22'], ['Sync', null]])
  })
  it('cancelling the question saves nothing and leaves the form open', async () => {
    await editTitle('Sync')
    await screen.findByRole('radio', { name: 'This event' })
    await press(screen.getAllByText('Cancel').at(-1))
    expect(mockTables.calendar_event_exceptions).toEqual([])
    expect(mockTables.calendar_events[0].title).toBe('Standup')
    expect(screen.getByLabelText('Title').props.value).toBe('Sync')
  })
  it('a new repeat rule cannot apply to one event', async () => {
    await show()
    await openItem(/^Event: Standup/)
    await press(button('Edit'))
    await press(await screen.findByRole('button', { name: 'Repeat: Every day' }))
    await press(screen.getByRole('radio', { name: 'Every week' }))
    await press(button('Save changes'))
    expect(await screen.findByRole('radio', { name: 'This event' })).toBeDisabled()
    expect(screen.getByRole('radio', { name: 'This and following events' })).toBeChecked()
  })
  it('deletes one day of the series', async () => {
    await show()
    await openItem(/^Event: Standup/)
    await press(button('Delete'))
    await press(await screen.findByRole('button', { name: 'Delete chosen events' }))
    await waitFor(() => expect(mockTables.calendar_event_exceptions).toHaveLength(1))
    expect(mockTables.calendar_event_exceptions[0]).toMatchObject({ occurrence_date: '2026-12-23', status: 'cancelled' })
    expect(await screen.findByText('A free day. Add an event or a task.')).toBeTruthy()
  })
})

describe('when something cannot be read', () => {
  it('an interview table that fails leaves the calendar working', async () => {
    mockTables.calendar_events = [event({ starts_at: '2026-12-23T03:30:00.000Z', ends_at: '2026-12-23T04:00:00.000Z' })]
    mockFail.interview_events = new Error('gone') // not a "missing table" code: the app remembers those, and the next test would inherit it
    await show()
    expect(await screen.findByText('Some interviews, reminders or deadlines could not be loaded.', {}, { timeout: 8000 })).toBeTruthy()
    expect(button(/^Event: Standup/)).toBeTruthy()
  })
  it('losing the connection keeps what was loaded on screen', async () => {
    mockTables.calendar_events = [event({ starts_at: '2026-12-23T03:30:00.000Z', ends_at: '2026-12-23T04:00:00.000Z' })]
    await show()
    await screen.findByRole('button', { name: /^Event: Standup/ }, { timeout: 8000 })
    mockFail.calendar_events = new TypeError('Network request failed')
    await act(async () => { await queryClient.refetchQueries({ queryKey: ['table', 'calendar_events'] }) })
    await waitFor(() => expect(queryClient.getQueryState(['table', 'calendar_events'])?.status).toBe('error'))
    expect(button(/^Event: Standup/)).toBeTruthy() // and the line under the app says how old it is (savedCopy.test.tsx)
    expect(screen.queryByText('Try again')).toBeNull()
  })
})

describe('the home agenda', () => {
  it('lists today’s events without counting them, and opens the calendar on today', async () => {
    mockTables.calendar_events = [event(DAILY)]
    mockTables.tasks = [task(), task({ id: 't2', title: 'Call', status: 'done', completed_at: '2026-12-23T04:00:00Z' })]
    await show(Dashboard)
    const row = await screen.findByRole('link', { name: 'Event: Standup, 9:00 AM' }, { timeout: 8000 })
    expect(screen.getByText('1 of 2 done')).toBeTruthy()
    expect(within(row).getByText('Standup')).toBeTruthy()
    await press(row)
    expect(mockNavigate).toHaveBeenCalledWith('/module/calendar?date=2026-12-23&on=2026-12-23')
  })
})

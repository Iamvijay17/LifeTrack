import { Text } from 'react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { Stack, router } from 'expo-router'
import { act, cleanup, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { resultFromRow } from '@lifetrack/core/globalSearch'
import { AppError } from '@lifetrack/data'

// Following a search result with the real router and the real screens: the right screen opens with that record's sheet on it, once, and Back returns to the results.
const mockServer: { rows: Record<string, any[]>; error: unknown; hold: Promise<void> | null; asked: string[] } = { rows: {}, error: null, hold: null, asked: [] }
const mockDisk = new Map<string, string>()

jest.mock('../src/data/savedCopyDevice', () => {
  const { createSavedCopy } = jest.requireActual('../src/data/savedCopy')
  const cipher = { seal: async (text: string) => text, open: async (text: string) => text }
  return {
    savedCopy: createSavedCopy({
      delayMs: 5,
      files: { read: async (n: string) => mockDisk.get(n) ?? null, write: async () => {}, remove: async (n: string) => { mockDisk.delete(n) }, clear: async () => { mockDisk.clear() } },
      vault: { find: async () => ({ uid: 'u1', cipher }), create: async () => cipher, destroy: async () => {} },
    }),
  }
})
jest.mock('../src/lib/supabase', () => ({
  db: {
    list: async (t: string) => { mockServer.asked.push(t); await mockServer.hold; if (mockServer.error) throw mockServer.error; return (mockServer.rows[t] ?? []).map((r) => ({ ...r })) },
    rpc: async () => null, insert: async () => [], update: async () => [], upsert: async () => [], remove: async () => {}, removeMany: async () => {},
  },
  supabase: null,
  authService: null,
}))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-11-02' }))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/features/notifications', () => ({ askForTimerNotificationsOnce: jest.fn(), timerNotifier: { sync: jest.fn(async () => {}), cancel: jest.fn(async () => {}) } }))
jest.mock('../src/features/notifications/PushDeviceCard', () => ({ PushDeviceCard: () => null }))
jest.mock('../src/features/smart/BannerSlot', () => ({ BannerSlot: () => null }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: {}, loading: false, email: 'ann@example.com', displayName: 'Ann Lee' }) }))

const { queryClient, store } = require('../src/data/client')
const { savedCopy } = require('../src/data/savedCopyDevice')
const { ThemeProvider } = require('../src/providers/ThemeProvider')
const { SmartToastHost, resetSmartToasts } = require('../src/features/smart/SmartToast')
const { routeOf } = require('../src/features/search/search')
// Loaded here, not in the first test: on a busy machine that alone can take longer than a test may.
const TabsLayout = require('../app/(app)/(tabs)/_layout').default
const Planner = require('../app/(app)/(tabs)/planner').default
const Habits = require('../app/(app)/(tabs)/habits').default
const Finance = require('../app/(app)/(tabs)/finance').default
const SCREENS = {
  '(app)/module/notes': require('../app/(app)/module/notes').default, '(app)/module/goals': require('../app/(app)/module/goals').default,
  '(app)/module/jobs': require('../app/(app)/module/jobs').default, '(app)/module/fitness': require('../app/(app)/module/fitness').default,
  '(app)/module/learning': require('../app/(app)/module/learning').default, '(app)/module/calendar': require('../app/(app)/module/calendar').default,
  '(app)/module/notifications': require('../app/(app)/module/notifications').default, '(app)/module/nutrition': require('../app/(app)/module/nutrition').default,
}
const { TABLES, SETTINGS } = require('../../../packages/core/tests/fixtures/dataset.js')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOTE = { id: id(200), title: 'Tea notes', body: 'Steep for **three** minutes', category: 'Personal', tags: [], pinned: false, goal_id: null, task_id: null, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z' }
const EVENT = { title: 'Standup', description: '', location: '', category: 'personal', category_label: '', priority: 'medium', color: null, all_day: false, timezone: 'Asia/Kolkata', rrule: null, alert_minutes: [], goal_id: null, topic_id: null, application_id: null, routine_id: null }
const ROWS = {
  ...TABLES,
  user_settings: [{ id: 's', user_id: 'u', ...SETTINGS }],
  habits: [...TABLES.habits, { ...TABLES.habits[0], id: id(22), name: 'Old habit', archived_at: '2026-10-25T00:00:00Z' }],
  goals: [...TABLES.goals, { ...TABLES.goals[0], id: id(92), title: 'Learn Go', status: 'completed', completed_at: '2026-10-01T00:00:00Z' }],
  notes: [NOTE],
  journal_entries: [{ id: id(210), entry_date: '2026-10-05', mood: 4, content: 'A calm day', wins: '', updated_at: '2026-10-05T00:00:00Z' }],
  reminders: [{ id: id(220), title: 'Pay rent', kind: 'custom', remind_date: '2026-11-05', remind_time: '09:00:00', repeat: 'none', priority: 'normal', active: true }],
  food_logs: [{ id: id(230), log_date: '2026-10-20', log_time: null, meal_type: 'lunch', name: 'Dal', category: 'Curries & Dal', food_id: null, base_key: 'dal', variant: '', quantity: 1, serving_label: '1 katori', kcal: 160, protein_g: 8, carbs_g: 22, fat_g: 4, fiber_g: 5, notes: '', created_at: '2026-10-20T00:00:00Z' }],
  learning_topics: [{ id: id(240), group_name: 'DSA', name: 'Graphs', notes: '', archived: false, revisions: [], revision_dates: [], created_at: '2026-10-01T00:00:00Z' }],
  calendar_events: [
    // 2:00 AM on the 21st in Kolkata is still the 20th in UTC, which is the day the search result carries.
    { ...EVENT, id: id(250), starts_at: '2026-11-20T20:30:00.000Z', ends_at: '2026-11-20T21:00:00.000Z' },
    { ...EVENT, id: id(251), title: 'Gym', rrule: { freq: 'daily' }, starts_at: '2026-10-07T03:30:00.000Z', ends_at: '2026-10-07T04:00:00.000Z' },
  ],
  calendar_event_exceptions: [{ id: id(260), event_id: id(251), occurrence_date: '2026-10-07', status: 'cancelled' }],
}

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const wrapper = ({ children }: any) => <SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}>{children}<SmartToastHost /></QueryClientProvider></ThemeProvider></SafeAreaProvider>
const T8 = { timeout: 8000 }
/** The app's own routes, started on the Dashboard with the search results opened from it. */
async function start() {
  const stub = (text: string) => () => <Text>{text}</Text>
  const tabs = '(app)/(tabs)'
  await renderRouter({
    '(app)/_layout': { unstable_settings: { initialRouteName: '(tabs)' }, default: () => <Stack screenOptions={{ headerShown: false }} /> },
    [`${tabs}/_layout`]: TabsLayout, [`${tabs}/index`]: stub('the dashboard'), [`${tabs}/planner`]: Planner, [`${tabs}/habits`]: Habits, [`${tabs}/finance`]: Finance, [`${tabs}/more`]: stub('more'),
    '(app)/module/search': stub('the results'),
    ...SCREENS,
  } as any, { wrapper })
  await go('/module/search')
}
const go = (route: string) => act(async () => { router.push(route as never) })
const back = () => act(async () => { router.back() })
const path = () => (screen as any).getPathname()
/** What tapping that result does. */
const openResult = (kind: string, rowId: string, day: string | null = null) => go(routeOf(resultFromRow({ kind, id: rowId, day })))
const sheet = (title: string | RegExp) => screen.findByRole('header', { name: title }, T8)
const noSheet = () => expect(screen.queryAllByLabelText('Close')).toEqual([])
const close = async () => { await fireEvent.press(screen.getAllByLabelText('Close')[0]!); await waitFor(noSheet) }
const settle = (ms = 200) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
let release = () => {}
const holdServer = () => { mockServer.hold = new Promise((r) => { release = () => { mockServer.hold = null; r() } }) }
const saveOnPhone = (table: string, rows: unknown[]) => mockDisk.set(`${table}.copy`, JSON.stringify({ savedAt: 5, rows }))

beforeEach(() => {
  Object.assign(mockServer, { rows: ROWS, error: null, hold: null, asked: [] })
  resetSmartToasts()
})
afterEach(async () => { release(); await cleanup(); queryClient.clear(); await savedCopy.wipe(); mockDisk.clear(); jest.useRealTimers() })

describe('a result opens its record on its module', () => {
  // [kind, id, the day the result carries, the sheet's title, what is on the screen under it once the sheet is closed]
  it.each([
    ['task', id(6), '2026-11-04', 'Task 6', () => screen.getByLabelText('Edit Task 6')],
    ['habit', id(22), null, 'Old habit', () => screen.getByLabelText('Options for Old habit')],
    ['transaction', id(82), '2026-10-15', /999.*Bills$/, () => screen.getByText('October 2026')],
    ['workout', id(61), '2026-10-28', 'Legs', () => screen.getByRole('button', { name: 'Actions…' })],
    ['study', id(51), '2026-10-28', 'Session', () => screen.getAllByLabelText(/^Session actions/)],
    ['topic', id(240), null, 'Graphs', () => screen.getByRole('button', { name: 'Add topic' })],
    ['goal', id(90), null, 'Learn React', () => screen.getByLabelText('Options for Learn React')],
    ['goal', id(92), null, 'Learn Go', () => screen.getByLabelText('Options for Learn Go')],
    ['note', id(200), null, 'Tea notes', () => screen.getByLabelText('Search notes')],
    ['application', id(100), null, /Acme/, () => screen.getByLabelText('Search applications')],
    ['reminder', id(220), null, 'Pay rent', () => screen.getByLabelText(/^Options for Pay rent/)],
    ['food', id(230), '2026-10-20', 'Dal', () => screen.getByLabelText(/^Dal, 160 calories/)],
    ['event', id(250), '2026-11-20', 'Standup', () => screen.getByTestId('day-2026-11-21')],
    ['event', id(251), '2026-10-07', 'Gym', () => screen.getByTestId('day-2026-10-08')],
  ] as [string, string, string | null, string | RegExp, () => any][])('%s %s', async (kind, rowId, day, title, under) => {
    await start()
    await openResult(kind, rowId, day)
    expect(await sheet(title)).toBeTruthy()
    await close()
    expect(under()).toBeTruthy()
    if (kind === 'event') expect(under()).toBeSelected()
    await back()
    expect(path()).toBe('/module/search')
  })

  it('a journal entry opens the journal on its day, where it is written', async () => {
    await start()
    await openResult('journal', id(210), '2026-10-05')
    expect(await screen.findByText('How was Monday?', {}, T8)).toBeTruthy()
    expect(await screen.findByDisplayValue('A calm day', {}, T8)).toBeTruthy()
    noSheet()
  })
  it('a study session that is still running opens the timer', async () => {
    await start()
    await openResult('study', id(52))
    expect(await screen.findByText('This week (hours)', {}, T8)).toBeTruthy()
    await settle()
    noSheet()
  })
})

describe('once, and again when asked again', () => {
  it('a refresh or a realtime change does not bring the sheet back; the same result does', async () => {
    await start()
    await openResult('note', id(200))
    await sheet('Tea notes')
    await close()
    await act(async () => { store.patch('notes', [{ ...NOTE, title: 'Tea notes, edited' }]) })
    await act(async () => { await store.refetchLoaded() })
    await settle()
    noSheet()
    await back()
    await openResult('note', id(200))
    expect(await sheet('Tea notes')).toBeTruthy()
  })
  it('also on a tab, which stays mounted', async () => {
    await start()
    await back()
    for (let i = 0; i < 2; i++) {
      await openResult('task', id(8))
      expect(await sheet('Task 8')).toBeTruthy()
      await close()
    }
    await openResult('task', id(6))
    expect(await sheet('Task 6')).toBeTruthy()
  })
})

describe('with the copy saved on the phone', () => {
  beforeEach(() => { savedCopy.setOwner('u1'); savedCopy.setAccess({ open: true, closed: () => false }) })
  const saveModule = (notes: unknown[]) => { saveOnPhone('notes', notes); saveOnPhone('goals', []); saveOnPhone('tasks', []) }

  it('a record in the copy opens before the server has answered', async () => {
    saveModule([NOTE]); holdServer()
    await start()
    await openResult('note', id(200))
    expect(await sheet('Tea notes')).toBeTruthy()
    await close()
    await act(async () => release())
    await settle()
    noSheet()
  })
  it('one that is not in it waits for the server', async () => {
    saveModule([{ ...NOTE, id: id(201), title: 'Older note' }]); holdServer()
    await start()
    await openResult('note', id(200))
    expect(await screen.findByText('Older note', {}, T8)).toBeTruthy()
    await settle()
    noSheet()
    expect(screen.queryByText(/no longer exists/)).toBeNull()
    await act(async () => release())
    expect(await sheet('Tea notes')).toBeTruthy()
  })
  it('with no connection it says so instead of waiting for ever', async () => {
    saveModule([{ ...NOTE, id: id(201), title: 'Older note' }])
    mockServer.error = new AppError('offline', { isNetwork: true })
    await start()
    await openResult('note', id(200))
    expect(await screen.findByText('That note is not saved on this phone', {}, T8)).toBeTruthy()
    expect(screen.getByText('Older note')).toBeTruthy()
    noSheet()
  })
})

describe('when there is nothing to open', () => {
  it('a deleted record: the server is asked again, then the module says so', async () => {
    await start()
    await openResult('note', id(299))
    expect(await screen.findByText('That note no longer exists', {}, T8)).toBeTruthy()
    expect(mockServer.asked.filter((t) => t === 'notes')).toHaveLength(2)
    expect(screen.getByText('Tea notes')).toBeTruthy()
    noSheet()
  })
  it('a record made elsewhere since the list was loaded is found', async () => {
    await start()
    await openResult('note', id(200))
    await sheet('Tea notes')
    await close()
    await back()
    mockServer.rows = { ...ROWS, notes: [NOTE, { ...NOTE, id: id(202), title: 'From the web' }] }
    await openResult('note', id(202))
    expect(await sheet('From the web')).toBeTruthy()
  })
  it('a failed load is not a deleted record: it opens after Try again', async () => {
    mockServer.error = new AppError('Something went wrong.')
    await start()
    await openResult('note', id(200))
    const again = await screen.findByRole('button', { name: /try again|retry/i }, T8)
    expect(screen.queryByText(/no longer exists/)).toBeNull()
    mockServer.error = null
    await fireEvent.press(again)
    expect(await sheet('Tea notes')).toBeTruthy()
  })
  it.each(['note:nope', `task:${id(6)}`, 'constructor:x', ''])('a link with a bad record (%s) just opens the module', async (open) => {
    await start()
    await go(`/module/notes?open=${open}`)
    expect(await screen.findByText('Tea notes', {}, T8)).toBeTruthy()
    await settle()
    noSheet()
    expect(screen.queryByText(/no longer exists/)).toBeNull()
  })
})

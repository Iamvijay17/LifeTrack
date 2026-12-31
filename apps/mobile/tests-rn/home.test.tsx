import { StyleSheet, Text } from 'react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { router, Stack } from 'expo-router'
import { act, cleanup, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { DEFAULTS } from '@lifetrack/constants/schema'
import { addDays, fmtDay, setDisplayPrefs, timeStrInTz, todayStr, zonedToIso } from '@lifetrack/utils'

// Home and the Planner with the real router, screens, cache and shared operations: only the server and the phone's files are replaced.
const mockServer: { rows: Record<string, any[]>; hold: Promise<void> | null; writes: any[]; n: number } = { rows: {}, hold: null, writes: [], n: 0 }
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
    list: async (t: string) => { await mockServer.hold; return (mockServer.rows[t] ?? []).map((r) => ({ ...r })) },
    rpc: async () => null, upsert: async () => [], remove: async () => {}, removeMany: async () => {},
    insert: async (t: string, rows: any[]) => rows.map((r) => {
      const row = { id: `00000000-0000-4000-8000-${String(900 + ++mockServer.n).padStart(12, '0')}`, ...r }
      mockServer.writes.push(['insert', t, r]); mockServer.rows[t] = [...(mockServer.rows[t] ?? []), row]
      return row
    }),
    update: async (t: string, id: string, patch: any) => {
      mockServer.writes.push(['update', t, id, patch])
      mockServer.rows[t] = mockServer.rows[t]!.map((r) => (r.id === id ? { ...r, ...patch } : r))
      return { ...mockServer.rows[t]!.find((r) => r.id === id) }
    },
  },
  supabase: null,
  authService: null,
}))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/features/notifications', () => ({ askForTimerNotificationsOnce: jest.fn(), timerNotifier: { sync: jest.fn(async () => {}), cancel: jest.fn(async () => {}) } }))
jest.mock('../src/features/notifications/PushDeviceCard', () => ({ PushDeviceCard: () => null }))
jest.mock('../src/features/smart/BannerSlot', () => ({ BannerSlot: () => null }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: {}, loading: false, email: 'ann@example.com', displayName: 'Ann Lee' }) }))

const { queryClient, store } = require('../src/data/client')
const { savedCopy } = require('../src/data/savedCopyDevice')
const { ThemeProvider } = require('../src/providers/ThemeProvider')
const { ThemeSync } = require('../src/providers/ThemeSync')
const { QuickActionsProvider } = require('../src/features/quick/QuickActions')
const { SmartToastHost, resetSmartToasts, dismissSmartToast } = require('../src/features/smart/SmartToast')
const TabsLayout = require('../app/(app)/(tabs)/_layout').default
const tabs = '(app)/(tabs)'
const SCREENS = {
  [`${tabs}/index`]: require('../app/(app)/(tabs)/index').default, [`${tabs}/planner`]: require('../app/(app)/(tabs)/planner').default,
  [`${tabs}/habits`]: require('../app/(app)/(tabs)/habits').default, [`${tabs}/finance`]: require('../app/(app)/(tabs)/finance').default,
  '(app)/module/goals': require('../app/(app)/module/goals').default, '(app)/module/jobs': require('../app/(app)/module/jobs').default,
  '(app)/module/fitness': require('../app/(app)/module/fitness').default, '(app)/module/learning': require('../app/(app)/module/learning').default,
  '(app)/module/calendar': require('../app/(app)/module/calendar').default, '(app)/module/notifications': require('../app/(app)/module/notifications').default,
}

const TZ = 'Asia/Kolkata'
const TODAY = todayStr(TZ)
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const row = (table: string, n: number, o: object) => ({ ...(DEFAULTS as any)[table], id: id(n), created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', ...o })
const task = (n: number, title: string, o = {}) => row('tasks', n, { title, category: 'Personal', priority: 'medium', status: 'pending', recurrence: 'none', due_date: TODAY, started_at: null, completed_at: null, ...o })
const event = (n: number, title: string, from: string, o = {}) => row('calendar_events', n, { title, description: '', location: '', category: 'personal', category_label: '', all_day: true, timezone: TZ, rrule: null, alert_minutes: [], starts_at: zonedToIso(from, '00:00', TZ), ends_at: zonedToIso(addDays(from, 1), '00:00', TZ), ...o })
const rule = (n: number, note: string, o = {}) => row('recurring_rules', n, { type: 'expense', amount_paise: 120000, category: 'Bills', payment_method: 'UPI', note, frequency: 'monthly', anchor_day: 1, next_date: TODAY, end_date: null, active: true, ...o })
/** Something entered before: an account without anything sees the guide instead of its lists. */
const USED = { tasks: [task(19, 'Long ago', { status: 'done', due_date: '2026-01-01', completed_at: '2026-01-01T00:00:00Z' })] }
const app = (o = {}) => row('job_applications', 60, { company: 'Acme', role: 'Engineer', status: 'applied', applied_date: addDays(TODAY, -5), ...o })
const settings = (o = {}) => [row('user_settings', 1, { timezone: TZ, ...o })]

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const wrapper = ({ children }: any) => <SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}><ThemeSync /><QuickActionsProvider>{children}</QuickActionsProvider><SmartToastHost /></QueryClientProvider></ThemeProvider></SafeAreaProvider>
const T8 = { timeout: 8000 }
const settle = (ms = 500 /* a sheet's action waits 400 ms for the sheet to close */) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
async function start(rows: Record<string, any[]>, at = '/') {
  mockServer.rows = { user_settings: settings(), ...rows }
  await renderRouter({
    '(app)/_layout': { unstable_settings: { anchor: '(tabs)' }, default: () => <Stack screenOptions={{ headerShown: false }} /> },
    [`${tabs}/_layout`]: TabsLayout, [`${tabs}/more`]: () => <Text>more</Text>, ...SCREENS,
  } as any, { wrapper, initialUrl: at })
}
const press = async (el: any) => { await fireEvent.press(el); await settle() }
const sheet = (title: string | RegExp) => screen.findByRole('header', { name: title }, T8)
const noSheet = () => expect(screen.queryAllByLabelText('Close')).toEqual([])
const path = () => (screen as any).getPathname()
let release = () => {}
const holdServer = () => { mockServer.hold = new Promise((r) => { release = () => { mockServer.hold = null; r() } }) }
const serverTask = (n: number) => mockServer.rows.tasks!.find((t) => t.id === id(n))

beforeEach(() => { Object.assign(mockServer, { rows: {}, hold: null, writes: [], n: 0 }); resetSmartToasts() })
afterEach(async () => { release(); await act(async () => { dismissSmartToast() }); await cleanup(); queryClient.clear(); await savedCopy.wipe(); mockDisk.clear(); setDisplayPrefs({ date: 'auto', time: 'auto' }); jest.useRealTimers() })

describe('a row on Home opens its record', () => {
  const d = (n: number) => addDays(TODAY, n)
  const goal = row('goals', 40, { title: 'Learn Go', status: 'active', period: 'monthly', progress_mode: 'manual', due_date: d(4) })
  // [the row, the tables, the sheet that opens, where]
  it.each([
    ['Call bank', { tasks: [task(10, 'Call bank', { due_date: d(2) })] }, 'Call bank', '/planner'],
    ['Pay rent', { tasks: [task(11, 'Pay rent')] }, 'Pay rent', '/planner'],
    ['Read', { habits: [row('habits', 20, { name: 'Read', frequency: 'daily', start_date: d(-3), archived_at: null })] }, 'Read', '/habits'],
    ['Acme · Round 1', { job_applications: [app()], interview_events: [row('interview_events', 61, { application_id: id(60), round_name: 'Round 1', status: 'scheduled', mode: 'Video', scheduled_at: zonedToIso(d(2), '10:00', TZ) })] }, /Acme/, '/module/jobs'],
    ['Follow up with Acme', { job_applications: [app({ followup_date: d(1) })] }, /Acme/, '/module/jobs'],
    ['Learn Go', { goals: [goal] }, 'Learn Go', '/module/goals'],
    ['Finish the tour', { goals: [{ ...goal, due_date: null }], milestones: [row('milestones', 41, { goal_id: id(40), title: 'Finish the tour', done: false, due_date: d(3) })] }, 'Learn Go', '/module/goals'],
    ['Water plants', { reminders: [row('reminders', 50, { title: 'Water plants', kind: 'custom', remind_date: d(1), remind_time: '09:00:00', repeat: 'none', priority: 'normal', active: true })] }, 'Water plants', '/module/notifications'],
    ['Revise Graphs', { ...USED, learning_topics: [row('learning_topics', 70, { name: 'Graphs', group_name: 'DSA', archived: false, revisions: [], revision_dates: [TODAY] })] }, 'Graphs', '/module/learning'],
    ['Rent', { recurring_rules: [rule(80, 'Rent', { next_date: d(2) })] }, 'Rent', '/finance'],
    ['Salary', { recurring_rules: [rule(81, 'Salary', { type: 'income', category: 'Salary', next_date: d(3) })] }, /Salary/, '/finance'],
    ['Trip', { calendar_events: [event(90, 'Trip', d(3))] }, 'Trip', '/module/calendar'],
  ] as [string, Record<string, any[]>, string | RegExp, string][])('%s', async (label, rows, title, where) => {
    await start(rows)
    await press((await screen.findAllByText(label, {}, T8))[0])
    expect(await sheet(title)).toBeTruthy()
    expect(path()).toBe(where)
    await press(screen.getAllByLabelText('Close')[0])
    await waitFor(noSheet)
  })

  it('the overdue row opens the Planner on today, also when it was left on another day', async () => {
    await start({ tasks: [task(10, 'Call bank', { due_date: d(2) }), task(12, 'Old bill', { due_date: d(-3) })] })
    for (let i = 0; i < 2; i++) {
      await press((await screen.findAllByText('Call bank', {}, T8))[0])
      await sheet('Call bank')
      await press(screen.getAllByLabelText('Close')[0])
      await waitFor(noSheet)
      expect(screen.queryByText('Old bill')).toBeNull()
      await act(async () => { router.navigate('/' as never) })
      await press(await screen.findByText('1 overdue task', {}, T8))
      expect(path()).toBe('/planner')
      expect(await screen.findByText('Old bill', {}, T8)).toBeTruthy()
      await act(async () => { router.navigate('/' as never) })
    }
  })
  it('of a repeating event, the one on the day it was tapped', async () => {
    await start({ calendar_events: [event(91, 'Yoga', d(-10), { rrule: { freq: 'daily' } })] })
    await press(await screen.findByLabelText('Event: Yoga', {}, T8))
    await sheet('Yoga')
    expect(screen.getByText(fmtDay(TODAY, 'EEEE, d MMMM yyyy'))).toBeTruthy()
  })
  it('a workout that is only planned opens Fitness without a sheet', async () => {
    await start({ ...USED, user_settings: settings({ workout_plan: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((n) => [n, id(30)])) }), routines: [row('routines', 30, { name: 'Push day', exercises: [] })] })
    await press(await screen.findByLabelText('Push day', {}, T8))
    await settle()
    expect(path()).toBe('/module/fitness')
    noSheet()
    expect(screen.queryByText(/no longer exists/)).toBeNull()
  })
  it('from the copy saved on the phone the sheet still waits for the server', async () => {
    savedCopy.setOwner('u1'); savedCopy.setAccess({ open: true, closed: () => false })
    const { MOBILE_TABLES } = require('../src/data/realtimeTables')
    for (const t of [...MOBILE_TABLES, 'food_logs', 'nutrition_settings', 'water_logs']) mockDisk.set(`${t}.copy`, JSON.stringify({ savedAt: 5, rows: t === 'tasks' ? [task(10, 'Old title', { due_date: d(2), updated_at: '2025-12-01T00:00:00Z' })] : t === 'user_settings' ? settings() : [] }))
    holdServer()
    await start({ tasks: [task(10, 'New title', { due_date: d(2) })] })
    await press(await screen.findByText('Old title', {}, T8))
    await settle()
    expect(path()).toBe('/planner')
    noSheet()
    await act(async () => release())
    expect(await sheet('New title')).toBeTruthy()
  })
})

describe('Undo after completing a task', () => {
  it('on Home puts the task back as it was', async () => {
    await start({ tasks: [task(10, 'Call bank', { status: 'in_progress', started_at: '2026-01-02T00:00:00Z' })] })
    await press((await screen.findAllByLabelText('Complete Call bank', {}, T8))[0])
    expect(await screen.findByText('Task completed')).toBeTruthy()
    expect(serverTask(10)).toMatchObject({ status: 'done', completed_at: expect.any(String) })
    await press(screen.getByRole('button', { name: 'Undo' }))
    expect(serverTask(10)).toMatchObject({ status: 'in_progress', completed_at: null, started_at: '2026-01-02T00:00:00Z' })
    expect(screen.queryByText('Task completed')).toBeNull()
  })
  it('in the Planner undoes the task ticked last, also when two are ticked quickly', async () => {
    await start({ tasks: [task(10, 'One'), task(11, 'Two')] }, '/planner')
    await press(await screen.findByLabelText('Complete One', {}, T8))
    await press(screen.getByLabelText('Complete Two'))
    await press(screen.getByRole('button', { name: 'Undo' }))
    expect([serverTask(10).status, serverTask(11).status]).toEqual(['done', 'pending'])
    expect(await screen.findByLabelText('Complete Two')).toBeTruthy()
  })
  it.each(['/', '/planner'])('a repeating task (%s) has made its next occurrence, so there is no Undo, as on the web', async (at) => {
    await start({ tasks: [task(10, 'Journal', { recurrence: 'daily', series_id: id(12) })] }, at)
    await press((await screen.findAllByLabelText('Complete Journal', {}, T8))[0])
    expect(await screen.findByText('Task completed')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(mockServer.writes.filter(([w]) => w === 'insert')).toEqual([['insert', 'tasks', expect.objectContaining({ title: 'Journal', due_date: addDays(TODAY, 1), status: 'pending' })]])
  })
})

describe('the Planner', () => {
  it('marks an urgent task like a high one, not like a low one', async () => {
    await start({ tasks: ['low', 'high', 'urgent'].map((priority, i) => task(10 + i, `Task ${i}`, { priority })) }, '/planner')
    const color = async (word: string) => StyleSheet.flatten((await screen.findByText(word, {}, T8)).props.style).color
    expect(await color('Urgent')).toBe(await color('High'))
    expect(await color('Urgent')).not.toBe(await color('Low'))
  })
  it('moves an overdue task to today, keeping its time, and back with Undo', async () => {
    const before = addDays(TODAY, -3)
    await start({ tasks: [task(10, 'Old bill', { due_date: before, start_time: '18:05:00' })] }, '/planner')
    await press(await screen.findByLabelText('Edit Old bill', {}, T8))
    await press(await screen.findByRole('button', { name: 'Move to today' }))
    expect(mockServer.writes).toEqual([['update', 'tasks', id(10), { due_date: TODAY }]])
    expect(await screen.findByText('Moved to today')).toBeTruthy()
    await press(screen.getByRole('button', { name: 'Undo' }))
    expect(serverTask(10).due_date).toBe(before)
  })
  it('does not offer it for a task of today or a finished one', async () => {
    await start({ tasks: [task(10, 'Now'), task(11, 'Done one', { status: 'done', completed_at: '2026-01-01T00:00:00Z' })] }, '/planner')
    for (const t of ['Now', 'Done one']) {
      await press(await screen.findByLabelText(`Edit ${t}`, {}, T8))
      expect(await screen.findByRole('button', { name: 'Delete' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Move to today' })).toBeNull()
      await press(screen.getAllByLabelText('Close')[0])
    }
  })
  it('a tap on the day opens the calendar and goes to the date picked', async () => {
    const day = `${addDays(`${TODAY.slice(0, 7)}-01`, 40).slice(0, 7)}-15`
    await start({ tasks: [task(10, 'Next month', { due_date: day })] }, '/planner')
    await press(await screen.findByRole('button', { name: 'Today. Go to a date' }, T8))
    await press(await screen.findByRole('button', { name: 'Next month' }))
    await press(screen.getByRole('button', { name: fmtDay(day, 'EEEE, d MMMM yyyy') }))
    expect(await screen.findByLabelText('Edit Next month')).toBeTruthy()
    expect(screen.getByRole('button', { name: `${fmtDay(day, 'EEE, d MMM yyyy')}. Go to a date` })).toBeTruthy()
    await press(screen.getByRole('button', { name: 'Today' }))
    expect(screen.getByRole('button', { name: 'Today. Go to a date' })).toBeTruthy()
  })
})

describe('the date and time format of the account', () => {
  const change = (appearance_prefs: object) => act(async () => { store.patch('user_settings', settings({ appearance_prefs })) })
  it('is followed on Home, also when it changes while Home is on screen', async () => {
    // Not in the hour that it is now: Home's own clock is written the same way, and is there before the rows are.
    const [h24, h12] = timeStrInTz(new Date(), TZ).startsWith('18') ? ['19:05', '7:05 PM'] : ['18:05', '6:05 PM']
    await start({ tasks: [task(10, 'Call bank', { start_time: `${h24}:00` })], reminders: [row('reminders', 50, { title: 'Water plants', kind: 'custom', remind_date: addDays(TODAY, 1), remind_time: '15:30:00', repeat: 'none', priority: 'normal', active: true })] })
    expect(await screen.findByText(h12, {}, T8)).toBeTruthy()
    expect(await screen.findByText('Tomorrow, 3:30 PM', {}, T8)).toBeTruthy()
    expect(screen.getByLabelText(/^Current time \d+:\d\d [AP]M$/)).toBeTruthy()
    await change({ time_format: '24h', date_format: 'dmy' })
    expect(await screen.findByText(h24)).toBeTruthy()
    expect(await screen.findByText('Tomorrow, 15:30')).toBeTruthy()
    expect(screen.getByLabelText(/^Current time \d\d:\d\d$/)).toBeTruthy()
    expect(screen.getByText(fmtDay(TODAY, 'EEEE, d MMMM yyyy'))).toBeTruthy()
    expect(fmtDay(TODAY, 'd MMM yyyy')).toMatch(/^\d\d\/\d\d\/\d{4}$/)
    await change({})
    expect(await screen.findByText(h12)).toBeTruthy()
  })
  it('reaches what a screen worked out from its rows and kept', async () => {
    const next = addDays(TODAY, 100)
    await start({ recurring_rules: [rule(80, 'Insurance', { next_date: next })] }, '/finance?view=bills')
    expect(await screen.findByText(`Due ${fmtDay(next, 'd MMM yyyy')}`, {}, T8)).toBeTruthy()
    await change({ date_format: 'ymd' })
    expect(await screen.findByText(`Due ${next}`)).toBeTruthy()
  })
})

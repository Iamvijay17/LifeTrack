import { Alert } from 'react-native'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { queryClient } from '../src/data/client'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { Accent } from '../src/ui/accent'
import { SmartToastHost, resetSmartToasts } from '../src/features/smart/SmartToast'
import { NotificationPreferences } from '../src/features/notifications/NotificationPreferences'
import Notifications from '../app/(app)/module/notifications'

// The Notifications screen on the same data path as the app, against a small in-memory database.
let mockTables: Record<string, any[]> = {}
let mockFail: Record<string, Error> = {}
let mockParams: Record<string, string> = {}
const mockPush = jest.fn()
jest.mock('../src/lib/supabase', () => {
  const rows = (t: string) => (mockTables[t] ??= [])
  const guard = (t: string) => { if (mockFail[t]) throw mockFail[t] }
  return {
    db: {
      list: async (t: string) => rows(t).map((r) => ({ ...r })),
      rpc: async () => null,
      insert: async (t: string, input: any[]) => { guard(t); return input.map((r) => { const row = { id: `new-${rows(t).length}`, created_at: new Date().toISOString(), ...r }; rows(t).push(row); return { ...row } }) },
      update: async (t: string, id: string, patch: any) => { guard(t); return { ...Object.assign(rows(t).find((r) => r.id === id), patch) } },
      upsert: async (t: string, input: any[]) => { guard(t); return input.map((r) => { const old = rows(t)[0]; if (old) return { ...Object.assign(old, r) }; const row = { id: 's', ...r }; rows(t).push(row); return { ...row } }) },
      remove: async (t: string, id: string) => { guard(t); mockTables[t] = rows(t).filter((r) => r.id !== id) },
      removeMany: async (t: string, ids: string[]) => { guard(t); mockTables[t] = rows(t).filter((r) => !ids.includes(r.id)) },
    },
    supabase: null,
    authService: null,
  }
})
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), canGoBack: () => true }), useFocusEffect: () => {}, useLocalSearchParams: () => mockParams }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/features/notifications/PushDeviceCard', () => ({ PushDeviceCard: () => null }))
jest.mock('../src/features/quicklog/QuickLogCard', () => ({ QuickLogCard: () => null }))
jest.mock('../src/features/smart/BannerPreferencesCard', () => ({ BannerPreferencesCard: () => null }))

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const note = (id: string, title: string, o = {}) => ({ id, title, kind: 'task', body: '', link: '/planner', priority: 'normal', created_at: ago(5), read_at: null, snoozed_until: null, dismissed_at: null, due_at: null, dedupe_key: null, ...o })
const saved = (id: string) => mockTables.notifications.find((n) => n.id === id)
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const press = async (name: string | RegExp) => { await fireEvent.press(button(name)) }
const tab = async (name: string | RegExp) => { await fireEvent.press(screen.getByRole('tab', { name })) }
const alert = () => (Alert.alert as jest.Mock).mock.calls.at(-1)!
const confirmAlert = async () => { await waitFor(() => expect(Alert.alert).toHaveBeenCalled()); await alert()[2].at(-1).onPress() }
async function show() {
  await render(<SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}><Accent module="notifications"><Notifications /><SmartToastHost /></Accent></QueryClientProvider></ThemeProvider></SafeAreaProvider>)
  await screen.findByRole('tab', { name: 'All' }, { timeout: 8000 })
}

beforeEach(() => {
  mockFail = {}
  mockParams = {}
  mockPush.mockClear()
  resetSmartToasts()
  jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  mockTables = {
    user_settings: [{ id: 's', user_id: 'u', timezone: 'Asia/Kolkata', notification_prefs: { task: true }, notification_settings: { later: 'keep me' } }],
    notifications: [
      note('new', 'Pay rent', { priority: 'urgent', body: 'Before noon' }),
      note('read', 'Read this', { read_at: ago(1), priority: 'low', kind: 'habit' }),
      note('back', 'Woken up', { created_at: ago(600), snoozed_until: ago(1) }),
      note('asleep', 'Sleeping', { snoozed_until: ago(-120) }),
      note('gone', 'Old news', { read_at: ago(60), dismissed_at: ago(60) }),
    ],
    reminders: [],
  }
})
afterEach(async () => { await cleanup(); queryClient.clear(); jest.restoreAllMocks() })
afterAll(() => new Promise((done) => setTimeout(done, 1200)))

describe('the views', () => {
  it('Inbox: what is not dismissed or snoozed, with the web’s unread count and each priority', async () => {
    await show()
    expect(screen.getByRole('tab', { name: 'Inbox (2)' })).toBeSelected() // the new one and the snoozed one that has come back
    expect(button(/^Unread, Pay rent, Before noon, Tasks, Urgent priority/)).toBeTruthy()
    expect(button(/^Read this, Habits, Low priority/)).toBeTruthy()
    expect(button(/^Unread, Woken up, Tasks, Normal priority/)).toBeTruthy()
    expect(screen.queryByText('Sleeping')).toBeNull()
    expect(screen.queryByText('Old news')).toBeNull()
    await tab('Unread (2)')
    expect(screen.queryByText('Read this')).toBeNull()
  })
  it('narrows to one category', async () => {
    await show()
    await press('Habits (1)')
    expect(screen.queryByText('Pay rent')).toBeNull()
    expect(screen.getByText('Read this')).toBeTruthy()
  })
  it('Snoozed: says when it returns, and brings it back early', async () => {
    await show()
    await tab('Snoozed (1)')
    expect(button(/^Sleeping, .*Returns /)).toBeTruthy()
    await press('Bring back Sleeping')
    expect(await screen.findByText('Nothing snoozed')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Inbox (3)' })).toBeTruthy()
    expect(saved('asleep').snoozed_until).toBeNull()
  })
  it('History: everything, searchable', async () => {
    await show()
    await tab('History')
    for (const t of ['Pay rent', 'Read this', 'Woken up', 'Sleeping', 'Old news']) expect(screen.getByText(t)).toBeTruthy()
    await fireEvent.changeText(screen.getByLabelText('Search history'), 'old')
    expect(screen.queryByText('Pay rent')).toBeNull()
    expect(screen.getByText('Old news')).toBeTruthy()
  })
  it('History: restores a dismissed one', async () => {
    await show()
    await tab('History')
    await press('Restore Old news')
    expect(await screen.findByRole('button', { name: 'Dismiss Old news' })).toBeTruthy()
    await waitFor(() => expect(saved('gone').dismissed_at).toBeNull())
  })
  it('History: deletes a dismissed one, after a confirmation', async () => {
    await show()
    await tab('History')
    await press('Delete Old news')
    expect(saved('gone')).toBeTruthy()
    await confirmAlert()
    await waitFor(() => expect(saved('gone')).toBeUndefined())
  })
  it('History: Delete dismissed keeps what is still in the inbox', async () => {
    await show()
    await tab('History')
    await press('Delete dismissed')
    await confirmAlert()
    await waitFor(() => expect(mockTables.notifications.map((n) => n.id)).toEqual(['new', 'read', 'back', 'asleep']))
  })
  it('opens on the part that a link names', async () => {
    mockParams = { tab: 'prefs' }
    await render(<SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}><Notifications /></QueryClientProvider></ThemeProvider></SafeAreaProvider>)
    expect(await screen.findByText('Quiet hours')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Settings', selected: true })).toBeTruthy()
  })
  it('says so when there is nothing', async () => {
    mockTables.notifications = []
    await show()
    expect(screen.getByText('No notifications')).toBeTruthy()
    await tab('History')
    expect(screen.getByText('No history yet')).toBeTruthy()
  })
})

describe('the actions', () => {
  it('a tap marks it read and opens its screen', async () => {
    await show()
    await press(/^Unread, Pay rent/)
    expect(mockPush).toHaveBeenCalledWith('/planner')
    await waitFor(() => expect(saved('new').read_at).toBeTruthy())
  })
  it('a snoozed one opens but stays unread, so it is noticed when it comes back', async () => {
    await show()
    await tab('Snoozed (1)')
    await press(/^Sleeping, /)
    expect(mockPush).toHaveBeenCalledWith('/planner')
    expect(saved('asleep').read_at).toBeNull()
  })
  it('marks read and unread', async () => {
    await show()
    await press('Mark Pay rent as read')
    expect(await screen.findByRole('tab', { name: 'Inbox (1)' })).toBeTruthy()
    await press('Mark Pay rent as unread')
    expect(await screen.findByRole('tab', { name: 'Inbox (2)' })).toBeTruthy()
    await waitFor(() => expect(saved('new').read_at).toBeNull())
  })
  it('dismisses, with Undo', async () => {
    await show()
    await press('Dismiss Pay rent')
    await screen.findByText('Dismissed')
    expect(saved('new').dismissed_at).toBeTruthy()
    await press('Undo')
    await waitFor(() => expect(saved('new').dismissed_at).toBeNull())
  })
  it('snoozes with a shared choice', async () => {
    await show()
    await press('Snooze Pay rent')
    for (const label of [/^10 minutes · /, /^3 hours · /, /^Tomorrow morning · Tomorrow, 8:00 AM$/, /^Next week · /]) expect(button(label)).toBeTruthy()
    const from = Date.now()
    await press(/^1 hour · /)
    await waitFor(() => expect(Date.parse(saved('new').snoozed_until) - from).toBeGreaterThanOrEqual(3_600_000))
    expect(await screen.findByRole('tab', { name: 'Snoozed (2)' })).toBeTruthy()
  })
  it('snoozes until a date and time of your own', async () => {
    await show()
    await press('Snooze Pay rent')
    await press('Pick date & time…')
    expect(screen.getByText('It comes back Tomorrow, 8:00 AM.')).toBeTruthy()
    await press('Snooze')
    await waitFor(() => expect(saved('new').snoozed_until).toMatch(/T02:30:00.000Z$/)) // 8 AM in Kolkata
  })
  it('marks all read and dismisses what is read', async () => {
    await show()
    await press('Mark all read')
    await waitFor(() => expect(saved('new').read_at && saved('back').read_at).toBeTruthy())
    expect(saved('asleep').read_at).toBeNull()
    await screen.findByRole('tab', { name: 'Unread' }) // the screen has caught up: what is dismissed next is what it shows as read
    await press('Dismiss read')
    expect(await screen.findByText('Inbox zero')).toBeTruthy()
  })
  it('a failed save puts the card back and says why', async () => {
    await show()
    mockFail.notifications = new Error('No connection')
    await press('Dismiss Pay rent')
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Could not save', expect.any(String)))
    expect(await screen.findByText('Pay rent')).toBeTruthy()
    expect(screen.queryByText('Undo')).toBeNull()
  })
})

describe('the settings', () => {
  const stored = () => mockTables.user_settings[0].notification_settings
  const flip = async (label: string, v: boolean) => { await fireEvent(screen.getByLabelText(label), 'valueChange', v) }
  it('saves quiet hours and keeps a key it does not know', async () => {
    await show()
    await tab('Settings')
    await flip('Turn on quiet hours', true)
    await waitFor(() => expect(stored()).toMatchObject({ later: 'keep me', quiet: { enabled: true, from: '22:00', to: '07:00', allow_urgent: true } }))
    await flip('Let urgent notifications through', false)
    await waitFor(() => expect(stored().quiet.allow_urgent).toBe(false))
    await press('From: 10:00 PM')
    await press('9 PM')
    await press('Done')
    await waitFor(() => expect(stored().quiet).toMatchObject({ enabled: true, from: '21:00', allow_urgent: false }))
  })
  it('explains times that make no sense, does not save them, and saves both once they do', async () => {
    await show()
    await tab('Settings')
    await press('Morning summary: 8:00 AM')
    await press('9 PM')
    await press('Done')
    expect(screen.getByText('The evening nudge has to be later than the morning one')).toBeTruthy()
    expect(stored()).toEqual({ later: 'keep me' })
    await press('Evening check-in: 8:00 PM')
    await press('10 PM')
    await press('Done')
    await waitFor(() => expect(stored()).toMatchObject({ morning: '21:00', evening: '22:00' }))
  })
  it('sends only what was changed, so newer quiet hours set on another device are kept', async () => {
    const onSettings = jest.fn(async () => {})
    const settings = { quiet: { enabled: true, from: '22:00', to: '07:00', allow_urgent: true }, desktop: false, smart: true, morning: '08:00', evening: '20:00', lead_minutes: 60, log_nudge: true }
    await render(<SafeAreaProvider initialMetrics={metrics}><ThemeProvider><Accent module="notifications"><NotificationPreferences settings={settings} prefs={{}} tz="Asia/Kolkata" now={Date.now()} when={() => ''} onSettings={onSettings} onCategory={onSettings} /></Accent></ThemeProvider></SafeAreaProvider>)
    await flip('Let urgent notifications through', false)
    await waitFor(() => expect(onSettings).toHaveBeenLastCalledWith({ quiet: { allow_urgent: false } }))
    await flip('Remind me to log my day', false)
    await waitFor(() => expect(onSettings).toHaveBeenLastCalledWith({ log_nudge: false, quiet: { allow_urgent: false } })) // the first is not confirmed yet
  })
  it('switches a category off', async () => {
    await show()
    await tab('Settings')
    await flip('Jobs', false)
    await waitFor(() => expect(mockTables.user_settings[0].notification_prefs).toEqual({ task: true, job: false }))
  })
  it('a failed save puts the form back and says why', async () => {
    await show()
    await tab('Settings')
    mockFail.user_settings = new Error('No connection')
    await flip('Turn on quiet hours', true)
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Could not save your notification settings', expect.any(String)))
    await waitFor(() => expect(screen.getByLabelText('Turn on quiet hours').props.value).toBe(false))
    expect(stored()).toEqual({ later: 'keep me' })
  })
})

describe('reminders', () => {
  it('sets a priority and a note, and shows the priority and that it is overdue', async () => {
    mockTables.reminders = [{ id: 'r', kind: 'bill', title: 'Water bill', remind_date: '2020-01-01', remind_time: '09:00:00', repeat: 'none', priority: 'high', body: '', active: true, last_fired_on: null }]
    await show()
    await tab('Reminders')
    expect(button('Options for Water bill, High priority, Overdue')).toBeTruthy()
    await press('Options for Water bill, High priority, Overdue')
    await press('Edit')
    await fireEvent.press(await screen.findByRole('button', { name: 'Urgent' })) // the form opens once the menu has closed
    await fireEvent.changeText(screen.getByLabelText('Note (optional)'), 'Account 42')
    mockFail.notifications = new Error('stop here') // the overdue reminder would fire at once
    await press('Save changes')
    await waitFor(() => expect(mockTables.reminders[0]).toMatchObject({ priority: 'urgent', body: 'Account 42' }))
  })
})

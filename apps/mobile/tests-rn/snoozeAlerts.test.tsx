import { AppState } from 'react-native'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'

// The real Notifications screen, with what the signed-in app mounts beside it, over a small in-memory database and a stand-in for the phone's scheduler.
let mockTables: Record<string, any[]> = {}
let mockListFails = false
let mockUpdateFails = false
const mockOs = new Map<string, any>()
const mockPush = jest.fn()
const mockAsk = jest.fn()
let mockHandler: any
let mockReceived: ((n: any) => void) | null = null
jest.mock('../src/lib/supabase', () => ({
  db: {
    list: async (t: string) => { if (mockListFails) throw new Error('No connection'); return (mockTables[t] ??= []).map((r) => ({ ...r })) },
    rpc: async () => null, insert: async (_t: string, rows: any[]) => rows, upsert: async (_t: string, rows: any[]) => rows, remove: async () => {}, removeMany: async () => {},
    update: async (t: string, id: string, patch: any) => { if (mockUpdateFails) throw new Error('No connection'); return { ...Object.assign(mockTables[t].find((r) => r.id === id), patch) } },
  },
  supabase: null,
  authService: { getSession: async () => null, signOut: async () => {} },
}))
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'default', SchedulableTriggerInputTypes: { DATE: 'date', TIME_INTERVAL: 'timeInterval' }, AndroidImportance: {},
  setNotificationHandler: (h: any) => { mockHandler = h },
  addPushTokenListener: () => ({ remove: () => {} }),
  addNotificationReceivedListener: (f: any) => { mockReceived = f; return { remove: () => { mockReceived = null } } },
  useLastNotificationResponse: () => null,
  setBadgeCountAsync: async () => {}, setNotificationChannelAsync: async () => {},
  getPermissionsAsync: async () => ({ granted: true, status: 'granted', canAskAgain: true }), requestPermissionsAsync: (...a: any[]) => mockAsk(...a),
  scheduleNotificationAsync: async (n: any) => { mockOs.set(n.identifier, n); return n.identifier },
  cancelScheduledNotificationAsync: async (id: string) => { mockOs.delete(id) },
  getAllScheduledNotificationsAsync: async () => [...mockOs.values()],
}))
jest.mock('expo-device', () => ({ isDevice: false, deviceName: null }))
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }))
jest.mock('expo-router', () => { const router = { push: (...a: any[]) => mockPush(...a), navigate: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }; return { useRouter: () => router, useFocusEffect: () => {}, useLocalSearchParams: () => ({}) } })
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'ann' } } }) }))
jest.mock('../src/features/quicklog', () => ({ quickLogs: { signOut: async () => {} } }))
jest.mock('../src/features/quicklog/QuickLogCard', () => ({ QuickLogCard: () => null }))
jest.mock('../src/features/smart/BannerPreferencesCard', () => ({ BannerPreferencesCard: () => null }))

const { queryClient, store } = require('../src/data/client')
const { SecurityContext } = require('../src/features/security/SecurityProvider')
const { ThemeProvider } = require('../src/providers/ThemeProvider')
const { Accent } = require('../src/ui/accent')
const { SmartToastHost, resetSmartToasts } = require('../src/features/smart/SmartToast')
const { NotificationsBootstrap } = require('../src/features/notifications/Bootstrap')
const { snoozeAlerts } = require('../src/features/notifications')
const { signOutCleanly } = require('../src/lib/signOut')
const Notifications = require('../app/(app)/module/notifications').default

const ID = '11111111-1111-4111-8111-111111111111'
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const note = (o = {}) => ({ id: ID, title: 'Pay rent', kind: 'bill', body: 'Before noon', link: '/finance', priority: 'normal', created_at: new Date(Date.now() - 300_000).toISOString(), read_at: null, snoozed_until: null, dismissed_at: null, due_at: null, dedupe_key: null, ...o })
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString()
const press = async (name: string | RegExp) => { await fireEvent.press(await screen.findByRole('button', { name })) }
const alerts = () => [...mockOs.values()]
const app = (lock: any = null) => <SecurityContext.Provider value={{ state: lock }}><SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}><Accent module="notifications"><NotificationsBootstrap /><Notifications /><SmartToastHost /></Accent></QueryClientProvider></ThemeProvider></SafeAreaProvider></SecurityContext.Provider>
const show = () => render(app())

beforeEach(() => {
  mockListFails = false
  mockUpdateFails = false
  mockOs.clear()
  mockPush.mockClear()
  mockAsk.mockClear()
  resetSmartToasts()
  ;(AppState as any).currentState = 'active'
  mockTables = { user_settings: [{ id: 's', user_id: 'ann', timezone: 'Asia/Kolkata', notification_prefs: {}, notification_settings: {} }], notifications: [note()], reminders: [] }
})
afterEach(async () => { await cleanup(); await snoozeAlerts.signOut(); queryClient.clear(); jest.restoreAllMocks() })
afterAll(() => new Promise((done) => setTimeout(done, 1200)))

it('snoozing plans one alert with its own words and link, without asking for permission; Undo takes it back', async () => {
  await show()
  await press('Snooze Pay rent')
  await press(/^1 hour · /)
  await waitFor(() => expect(alerts()).toHaveLength(1))
  await screen.findByText(/^Snoozed until/)
  expect(alerts()[0]).toMatchObject({
    content: { title: 'Pay rent', body: 'Before noon', data: { notificationId: ID, link: '/finance', owner: 'ann' } },
    trigger: { type: 'date', date: Date.parse(mockTables.notifications[0].snoozed_until), channelId: 'reminders' },
  })
  expect(mockAsk).not.toHaveBeenCalled()
  await press('Undo')
  await waitFor(() => expect(alerts()).toHaveLength(0))
})
it('a snooze that could not be saved leaves no alert', async () => {
  jest.spyOn(require('react-native').Alert, 'alert').mockImplementation(() => {})
  await show()
  mockUpdateFails = true
  await press('Snooze Pay rent')
  await press(/^1 hour · /)
  await waitFor(() => expect(require('react-native').Alert.alert).toHaveBeenCalled())
  await waitFor(() => expect(alerts()).toHaveLength(0))
})
it('a change made on another device takes it back once the app has it', async () => {
  mockTables.notifications = [note({ snoozed_until: inAnHour() })]
  await show()
  await waitFor(() => expect(alerts()).toHaveLength(1))
  mockTables.notifications = [note({ dismissed_at: new Date().toISOString() })]
  await act(async () => { await store.refetch('notifications') })
  await waitFor(() => expect(alerts()).toHaveLength(0))
})
it('without a connection, what was planned stays', async () => {
  mockTables.notifications = [note({ snoozed_until: inAnHour() })]
  const first = await show()
  await waitFor(() => expect(alerts()).toHaveLength(1))
  await first.unmount()
  queryClient.clear()
  mockListFails = true
  await show()
  await act(async () => { await new Promise((r) => setTimeout(r, 100)) })
  expect(alerts()).toHaveLength(1)
})
it('turning push off for this phone, and signing out, cancel it', async () => {
  mockTables.notifications = [note({ snoozed_until: inAnHour() })]
  await show()
  await waitFor(() => expect(alerts()).toHaveLength(1))
  const { pushService } = require('../src/features/notifications')
  await act(async () => { await pushService.disable(); await snoozeAlerts.resync() })
  expect(alerts()).toHaveLength(0)
  await require('@react-native-async-storage/async-storage').clear()
  await act(async () => { await snoozeAlerts.resync() })
  expect(alerts()).toHaveLength(1)
  await act(async () => { await signOutCleanly() })
  expect(alerts()).toHaveLength(0)
})
it('once the app lock is on, the alert no longer says what the bill is', async () => {
  mockTables.notifications = [note({ snoozed_until: inAnHour(), dedupe_key: 'src:bills-tomorrow:2026-12-25' })]
  const view = await show()
  await waitFor(() => expect(alerts().map((a) => a.content.title)).toEqual(['Pay rent']))
  await view.rerender(app({ appLockEnabled: true, lockScope: 'app', sessionUnlocked: true }))
  await waitFor(() => expect(alerts().map((a) => [a.content.title, a.content.body])).toEqual([['Finance reminder', 'Open LifeTrack to see it']]))
})
it('while the app is open it says so itself, in full, and Open goes there and marks it read; on the lock screen the phone shows it', async () => {
  const notification = { request: { identifier: 'snooze-1', content: { title: 'Finance reminder', body: 'Open LifeTrack to see it', data: { notificationId: ID, link: '/finance', snoozeEnded: true } } } }
  const view = await show()
  await screen.findByText('Pay rent')
  expect((await mockHandler.handleNotification(notification)).shouldShowBanner).toBe(false)
  await act(async () => { mockReceived!(notification) })
  expect(screen.getAllByText('Pay rent')).toHaveLength(2) // the row, and the message about it
  expect(screen.queryByText('Finance reminder')).toBeNull()
  await press('Open')
  expect(mockPush).toHaveBeenCalledWith('/finance')
  await waitFor(() => expect(mockTables.notifications[0].read_at).toBeTruthy())
  await view.unmount() // locked: the signed-in app is not mounted
  expect((await mockHandler.handleNotification(notification)).shouldShowBanner).toBe(true)
})

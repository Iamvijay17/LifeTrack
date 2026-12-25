import { act, cleanup, render } from '@testing-library/react-native'

// The app lock unmounts the signed-in app while locked, so NotificationsBootstrap is mounted again after every unlock. expo-notifications keeps returning the
// same "last notification response" for the life of the process, so a tap must be acted on once, not once per unlock.

const mockPush = jest.fn()
const mockNavigate = jest.fn()
const mockUpdate = jest.fn(async (..._args: unknown[]) => {})
const mockRaise = jest.fn(async (..._args: unknown[]) => {})
let mockLast: unknown = null
let mockInbox: unknown = { rows: [], loading: false, error: null }
let mockSettings: unknown = { settings: { notification_prefs: {}, timezone: 'Asia/Kolkata' }, row: null }

jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, navigate: mockNavigate }) }))
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  setNotificationHandler: jest.fn(),
  addPushTokenListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  useLastNotificationResponse: () => mockLast,
  setBadgeCountAsync: jest.fn(async () => {}),
}))
jest.mock('../src/data/client', () => ({
  api: { fireDueReminders: jest.fn(async () => {}), raiseNotification: (...a: unknown[]) => mockRaise(...a) },
  store: { update: (...a: unknown[]) => mockUpdate(...a), load: async () => [], peek: () => [] },
  queryClient: { getQueryState: () => undefined }, // nothing loaded, so there is nothing to take down either
}))
jest.mock('../src/data/useTable', () => ({ useTable: () => mockInbox }))
jest.mock('../src/hooks/useSettings', () => ({ useSettings: () => mockSettings }))
jest.mock('../src/features/notifications/index', () => ({ ensureChannels: jest.fn(async () => {}), pushService: { refresh: jest.fn(async () => {}) }, snoozeAlerts: { start: jest.fn(async () => {}), sync: jest.fn(async () => {}), resync: jest.fn(async () => {}) } }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: null }) }))
jest.mock('../src/features/notifications/timerNotifier', () => ({ presentationFor: () => ({}) }))

import * as Notifications from 'expo-notifications'
import { NotificationsBootstrap } from '../src/features/notifications/Bootstrap'

const tap = (id: string, link = '/finance') => ({
  actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
  notification: { request: { identifier: id, content: { data: { link, notification_id: 'n-1' } } } },
})

beforeEach(() => { mockPush.mockClear(); mockNavigate.mockClear(); mockUpdate.mockClear(); jest.useFakeTimers() })
afterEach(async () => { await cleanup(); jest.useRealTimers() })

describe('NotificationsBootstrap and the app lock', () => {
  it('opens the screen of a tapped notification once, even though the app is mounted again after every unlock', async () => {
    mockLast = tap('push-1')
    const first = await render(<NotificationsBootstrap />)
    jest.advanceTimersByTime(10)
    expect(mockPush).toHaveBeenCalledTimes(1)
    await first.unmount() // the app locks…
    await render(<NotificationsBootstrap />) // …and opens again: the same "last response" comes back
    jest.advanceTimersByTime(10)
    expect(mockPush).toHaveBeenCalledTimes(1) // not yanked to that screen again
  })
  it('still acts on a new tap', async () => {
    mockLast = tap('push-2', '/habits')
    const first = await render(<NotificationsBootstrap />)
    jest.advanceTimersByTime(10)
    await first.unmount()
    mockLast = tap('push-3', '/planner')
    await render(<NotificationsBootstrap />)
    jest.advanceTimersByTime(10)
    expect(mockPush).toHaveBeenCalledTimes(2)
  })
  it('a timer goes back to its screen instead of putting a second one over a form that is open there', async () => {
    mockLast = tap('rest-1', '/fitness')
    ;(mockLast as any).notification.request.content.data = { kind: 'timer', link: '/fitness' }
    await render(<NotificationsBootstrap />)
    jest.advanceTimersByTime(10)
    expect(mockNavigate).toHaveBeenCalledWith('/module/fitness')
    expect(mockPush).not.toHaveBeenCalled()
  })
  it('follows a notification that was tapped while the app was locked, once it opens', async () => {
    mockLast = tap('push-4', '/finance') // the person tapped it on the lock screen: nothing was mounted to act on it
    await render(<NotificationsBootstrap />) // the unlock mounts the app
    jest.advanceTimersByTime(10)
    expect(mockPush).toHaveBeenCalledTimes(1)
  })
})

describe('the number on the app icon', () => {
  it('stays as it is until the inbox has been loaded, also when it cannot be', async () => {
    mockLast = null
    const badge = Notifications.setBadgeCountAsync as jest.Mock
    badge.mockClear()
    mockInbox = { rows: [], loading: true, error: null }
    const app = await render(<NotificationsBootstrap />)
    mockInbox = { rows: [], loading: false, error: new Error("Can't reach the server.") }
    await app.rerender(<NotificationsBootstrap />)
    expect(badge).not.toHaveBeenCalled()
    mockInbox = { rows: [{ id: 'n1', read_at: null }], loading: false, error: null }
    await app.rerender(<NotificationsBootstrap />)
    expect(badge.mock.calls).toEqual([[1]])
    mockInbox = { rows: [], loading: false, error: null }
    await app.rerender(<NotificationsBootstrap />)
    expect(badge.mock.calls).toEqual([[1], [0]])
  })
})

describe('health reminders while the app is open', () => {
  it('are left to the server for two minutes, which also reaches a closed app; after that the app raises them itself, once', async () => {
    mockLast = null
    mockSettings = { settings: { notification_prefs: {}, timezone: 'Asia/Kolkata', habit_prefs: { health_reminders: { bedtime: { on: true, time: '22:30' } } } }, row: { id: 'me' } }
    jest.setSystemTime(Date.parse('2026-11-11T17:00:00Z')) // 22:30 in Kolkata
    await render(<NotificationsBootstrap />)
    const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })
    await pass(60_000)
    expect(mockRaise).not.toHaveBeenCalled()
    await pass(180_000)
    expect(mockRaise).toHaveBeenCalledTimes(1)
    expect(mockRaise).toHaveBeenCalledWith(expect.objectContaining({ key: 'src:health:bedtime:2026-11-11', kind: 'health', title: 'Bedtime' }))
  })
})

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { Alert, Vibration } from 'react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { DEFAULTS } from '@lifetrack/constants/schema'
import { setUserId } from '@lifetrack/data'
import { addDays, todayStr, zonedToMs } from '@lifetrack/utils'

// The Focus screen with the real timer, store and shared operations: only the server and the phone's own parts are replaced.
const mockServer: { rows: Record<string, any[]>; offline: boolean; loseAnswer: boolean } = { rows: {}, offline: false, loseAnswer: false }
const mockPhone = { schedule: jest.fn(async (_n: any) => 'n1'), cancel: jest.fn(async (_id: string) => {}) }
jest.mock('../src/lib/supabase', () => {
  const { AppError } = jest.requireActual('@lifetrack/data')
  const noAnswer = () => new AppError('No connection.', { isNetwork: true })
  return {
    db: {
      list: async (t: string) => (mockServer.rows[t] ?? []).map((r) => ({ ...r })),
      insert: async (t: string, rows: any[]) => {
        if (mockServer.offline) throw noAnswer()
        if (rows.some((r) => mockServer.rows[t]?.some((x) => x.id === r.id))) throw new AppError('Already exists.', { code: '23505' })
        mockServer.rows[t] = [...(mockServer.rows[t] ?? []), ...rows]
        if (mockServer.loseAnswer) throw noAnswer()
        return rows
      },
      rpc: async () => null, update: async () => [], upsert: async () => [], remove: async () => {}, removeMany: async () => {},
    },
    supabase: null,
    authService: { getSession: async () => null, signOut: async () => {} },
  }
})
jest.mock('../src/data/savedCopyDevice', () => {
  const { createSavedCopy } = jest.requireActual('../src/data/savedCopy')
  return { savedCopy: createSavedCopy({ delayMs: 5, files: { read: async () => null, write: async () => {}, remove: async () => {}, clear: async () => {} }, vault: { find: async () => null, create: async () => ({ seal: async (x: string) => x, open: async (x: string) => x }), destroy: async () => {} } }) }
})
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('expo-notifications', () => ({
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
  scheduleNotificationAsync: (n: any) => mockPhone.schedule(n), cancelScheduledNotificationAsync: (id: string) => mockPhone.cancel(id),
  getPermissionsAsync: async () => ({ granted: true, status: 'granted', canAskAgain: true }),
}))
jest.mock('../src/features/quicklog', () => ({ quickLogs: { signOut: async () => {} } }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }), useLocalSearchParams: () => ({}), useSegments: () => [], useFocusEffect: () => {} }))

const AsyncStorage = require('@react-native-async-storage/async-storage')
const { queryClient } = require('../src/data/client')
const { ThemeProvider } = require('../src/providers/ThemeProvider')
const { restTimer } = require('../src/features/fitness/useRestTimer')
const { signOutCleanly } = require('../src/lib/signOut')
const Focus = require('../app/(app)/module/focus').default

const TZ = 'Asia/Kolkata'
const TODAY = todayStr(TZ)
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const open = () => render(<SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}><Focus /></QueryClientProvider></ThemeProvider></SafeAreaProvider>)
const leaveTimer = (who: string, t: object) => AsyncStorage.setItem(`lifetrack:focus-timer:${who}`, JSON.stringify({ id: 'block-1', mode: 'focus', plannedMinutes: 25, pausedLeft: null, taskId: null, topicId: null, label: 'Reading', ...t }))
/** A 25-minute block that ran out a minute ago, with the app closed. */
const ranOut = () => { const startedAt = Date.now() - 26 * 60_000; return { startedAt, endsAt: startedAt + 25 * 60_000 } }
const sessions = () => mockServer.rows.focus_sessions ?? []
let alert: jest.SpyInstance
const said = () => alert.mock.calls.map(([title]) => title)

beforeEach(async () => {
  alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.find((b) => b.style === 'destructive')?.onPress?.() }) // says yes when asked
  jest.spyOn(Vibration, 'vibrate').mockImplementation(() => {})
  Object.assign(mockServer, { rows: { user_settings: [{ ...(DEFAULTS as any).user_settings, id: 's1', timezone: TZ }] }, offline: false, loseAnswer: false })
  await AsyncStorage.clear()
  setUserId('ann')
})
afterEach(async () => { await cleanup(); queryClient.clear(); jest.clearAllMocks() })
afterAll(() => new Promise((done) => setTimeout(done, 1200)))

it('a block that ran out last night counts for last night, from when it was started', async () => {
  const yesterday = addDays(TODAY, -1)
  const startedAt = zonedToMs(yesterday, '21:00', TZ)
  await leaveTimer('ann', { startedAt, endsAt: startedAt + 25 * 60_000 })
  await open()
  await waitFor(() => expect(sessions()).toHaveLength(1))
  expect(sessions()[0]).toMatchObject({ session_date: yesterday, started_at: new Date(startedAt).toISOString(), actual_seconds: 1500, completed: true, label: 'Reading' })
  await waitFor(() => expect(said()).toEqual(['Focus session complete']))
  await waitFor(async () => expect(await AsyncStorage.getItem('lifetrack:focus-timer:ann')).toBeNull())
})

it('without a connection a finished block is kept, not called recorded, and can be saved later', async () => {
  mockServer.offline = true
  await leaveTimer('ann', ranOut())
  await open()
  expect(await screen.findByText(/This session is not saved yet/)).toBeTruthy()
  expect(said()).toEqual(['Could not save'])
  mockServer.offline = false
  await fireEvent.press(screen.getByRole('button', { name: 'Save now' }))
  await waitFor(() => expect(said()).toEqual(['Could not save', 'Focus session complete']))
  expect(sessions()).toHaveLength(1)
  await screen.findByRole('button', { name: /^Start/ })
})

it('leaving the screen does not lose it either: the next visit saves it, once', async () => {
  mockServer.loseAnswer = true // it arrives, but the phone never hears so
  await leaveTimer('ann', ranOut())
  await open()
  await screen.findByText(/This session is not saved yet/)
  await cleanup()
  mockServer.loseAnswer = false
  await open()
  await waitFor(() => expect(said()).toContain('Focus session complete'))
  expect(sessions()).toHaveLength(1)
})

it('can be thrown away instead', async () => {
  mockServer.offline = true
  await leaveTimer('ann', ranOut())
  await open()
  await fireEvent.press(await screen.findByRole('button', { name: 'Discard' }))
  await screen.findByRole('button', { name: /^Start/ })
  expect(await AsyncStorage.getItem('lifetrack:focus-timer:ann')).toBeNull()
})

it('stopped early it is saved with the time spent; a break that is skipped saves nothing', async () => {
  const startedAt = Date.now() - 10 * 60_000
  await leaveTimer('ann', { startedAt, endsAt: startedAt + 25 * 60_000 })
  await open()
  await fireEvent.press(await screen.findByRole('button', { name: 'Stop & save' }))
  await waitFor(() => expect(sessions()).toHaveLength(1))
  expect(sessions()[0]).toMatchObject({ completed: false, session_date: TODAY, started_at: new Date(startedAt).toISOString() })
  expect(Math.round(sessions()[0].actual_seconds / 60)).toBe(10)
  await cleanup()
  await leaveTimer('ann', { mode: 'short_break', startedAt: Date.now(), endsAt: Date.now() + 5 * 60_000, plannedMinutes: 5 })
  await open()
  await fireEvent.press(await screen.findByRole('button', { name: 'Skip break' }))
  await screen.findByRole('button', { name: /^Start/ })
  expect(sessions()).toHaveLength(1)
})

it('starting a block goes up to the clock, which a small screen does not show beside the button', async () => {
  const { ScrollView } = require('react-native')
  const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(() => {})
  await open()
  await fireEvent.press(await screen.findByRole('button', { name: 'Start focus' }))
  await screen.findByRole('button', { name: 'Pause' })
  expect(scrollTo).toHaveBeenCalledWith({ y: 0 })
})

it('says how much was recorded, also for one minute', async () => {
  await leaveTimer('ann', { startedAt: Date.now() - 2 * 60_000, endsAt: Date.now() - 60_000, plannedMinutes: 1 })
  await open()
  await waitFor(() => expect(alert).toHaveBeenCalledWith('Focus session complete', '1 minute recorded.'))
})

it('on a shared phone the next person does not get it, and it is saved when its owner is back', async () => {
  await leaveTimer('ann', ranOut())
  setUserId('ben')
  await open()
  await screen.findByRole('button', { name: /^Start/ })
  expect(sessions()).toHaveLength(0)
  await cleanup()
  setUserId('ann')
  await open()
  await waitFor(() => expect(sessions()).toHaveLength(1))
})

it('signing out cancels what the timers had planned on this phone', async () => {
  const startedAt = Date.now()
  await leaveTimer('ann', { startedAt, endsAt: startedAt + 25 * 60_000 })
  mockPhone.schedule.mockResolvedValueOnce('focus-end').mockResolvedValueOnce('rest-end')
  await open()
  await waitFor(() => expect(mockPhone.schedule).toHaveBeenCalledTimes(1))
  await act(async () => { restTimer.start() })
  await waitFor(() => expect(mockPhone.schedule).toHaveBeenCalledTimes(2))
  await act(async () => { await signOutCleanly() })
  await waitFor(() => expect(mockPhone.cancel.mock.calls.flat().sort()).toEqual(['focus-end', 'rest-end']))
  expect(restTimer.get().rest).toBeNull()
})

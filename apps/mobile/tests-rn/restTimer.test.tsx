import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { AccessibilityInfo, AppState } from 'react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'

const mocks = { rpc: jest.fn(async (..._a: any[]) => 'w1'), schedule: jest.fn(async (_n: any) => 'n1'), cancel: jest.fn(async (_id: string) => {}), ask: jest.fn(), granted: true }
let mockTables: Record<string, any[]> = {}
jest.mock('../src/lib/supabase', () => ({
  db: { list: async (t: string) => mockTables[t] ?? [], rpc: (...a: any[]) => mocks.rpc(...a), insert: async (_t: string, row: any) => [{ id: 'new', ...row }], update: async () => [], upsert: async () => [], remove: async () => {}, removeMany: async () => {} },
  supabase: null,
  authService: null,
}))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('expo-notifications', () => ({
  SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
  scheduleNotificationAsync: (n: any) => mocks.schedule(n),
  cancelScheduledNotificationAsync: (id: string) => mocks.cancel(id),
  getPermissionsAsync: async () => ({ granted: mocks.granted }),
  requestPermissionsAsync: () => mocks.ask(),
}))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }), useLocalSearchParams: () => ({}), useSegments: () => [], useFocusEffect: () => {} }))

const AsyncStorage = require('@react-native-async-storage/async-storage')
const { WorkoutForm } = require('../src/features/fitness/forms')
const { restTimer } = require('../src/features/fitness/useRestTimer')
const { haptics } = require('../src/lib/haptics')
const { ThemeProvider } = require('../src/providers/ThemeProvider')
const { queryClient } = require('../src/data/client')
const Fitness = require('../app/(app)/module/fitness').default

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const routine = { id: 'r1', name: 'Push day', exercises: [{ name: 'Bench Press', sets: 2, reps: 8, weight_kg: 60 }] }
const wrap = (ui: any) => render(<SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}>{ui}</QueryClientProvider></ThemeProvider></SafeAreaProvider>)
const form = (props: any = {}) => wrap(<WorkoutForm visible workout={null} sets={[]} routines={[routine]} library={[]} today="2026-11-02" date="2026-11-02" routineId="r1" onClose={jest.fn()} {...props} />)
/** The clock stands still (a slow machine must not eat into a rest) and moves only when a test says so. */
let clock = 1_793_600_000_000
let time: jest.SpyInstance
const passTo = (ms: number) => act(async () => { clock += ms; restTimer.check() })
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)) })
let say: jest.SpyInstance

beforeEach(() => { time = jest.spyOn(Date, 'now').mockImplementation(() => clock); say = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {}); AppState.currentState = 'active'; mocks.granted = true })
afterEach(async () => { time.mockRestore(); restTimer.skip(); await settle(); await cleanup(); queryClient.clear(); say.mockRestore(); jest.clearAllMocks() })
afterAll(() => new Promise((done) => setTimeout(done, 1200)))

describe('rest timer in the workout form', () => {
  it('starts by hand, takes 15 more seconds, and says only the start and the end', async () => {
    await form()
    await fireEvent.press(screen.getByLabelText('Start rest, 1 minute 30 seconds'))
    expect(screen.getByLabelText('Rest, 1 minute 30 seconds left')).toBeTruthy()
    await fireEvent.press(screen.getByLabelText('Add 15 seconds of rest'))
    expect(screen.getByLabelText('Rest, 1 minute 45 seconds left')).toBeTruthy()
    expect(say.mock.calls).toEqual([['Rest started, 1 minute 30 seconds']])
    await passTo(105_000)
    expect(screen.getByText('Rest over. Ready for your next set.')).toBeTruthy()
    expect(haptics.success).toHaveBeenCalledTimes(1)
    expect(say).toHaveBeenCalledTimes(2)
  })
  it('remembers the chosen length on the device', async () => {
    await form()
    await fireEvent.press(screen.getByText('2:00'))
    expect(await AsyncStorage.getItem('lifetrack:rest-length')).toBe('120')
    expect(screen.getByLabelText('Start rest, 2 minutes')).toBeTruthy()
    await fireEvent.press(screen.getByText('1:30'))
  })
  it('never blocks logging the workout, and keeps running when the sheet closes', async () => {
    const onClose = jest.fn()
    await form({ onClose })
    await fireEvent.press(screen.getByLabelText(/^Start rest/))
    await fireEvent.press(screen.getByRole('button', { name: 'Log workout' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    await cleanup()
    expect(restTimer.get().rest).toMatchObject({ seconds: 90 })
  })
  it('is not offered for cardio', async () => {
    await form()
    await fireEvent.press(screen.getByText('Cardio'))
    expect(screen.queryByLabelText(/^Start rest/)).toBeNull()
    expect(screen.queryByText('Rest between sets')).toBeNull()
  })
})

describe('rest notification', () => {
  it('is scheduled for the end, on the timers channel, and cancelled by Skip', async () => {
    await form()
    await fireEvent.press(screen.getByLabelText(/^Start rest/))
    await settle()
    expect(mocks.schedule).toHaveBeenCalledWith(expect.objectContaining({ content: expect.objectContaining({ title: 'Rest over' }), trigger: { type: 'timeInterval', seconds: 90, channelId: 'timers' } }))
    await fireEvent.press(screen.getByLabelText('Skip rest'))
    await settle()
    expect(mocks.cancel).toHaveBeenCalledWith('n1')
  })
  it('never asks for permission', async () => {
    mocks.granted = false
    await form()
    await fireEvent.press(screen.getByLabelText(/^Start rest/))
    await settle()
    expect(mocks.schedule).not.toHaveBeenCalled()
    expect(mocks.ask).not.toHaveBeenCalled()
  })
  it('ending in the background leaves the alert to the phone: not cancelled, no in-app cue', async () => {
    await form()
    await fireEvent.press(screen.getByLabelText(/^Start rest/))
    await settle()
    AppState.currentState = 'background'
    await passTo(90_000)
    await settle()
    expect(restTimer.get().rest).toBeNull()
    expect(mocks.cancel).not.toHaveBeenCalled()
    expect(haptics.success).not.toHaveBeenCalled()
  })
})

describe('estimated one-rep max', () => {
  beforeEach(() => time.mockRestore())
  it('sits beside the personal record, labelled as an estimate, only where one can be made', async () => {
    const at = '2026-11-01T10:00:00Z'
    mockTables = {
      workouts: [{ id: 'w1', name: 'Push', kind: 'strength', status: 'completed', workout_date: '2026-11-01', created_at: at }],
      exercise_logs: [
        { id: 'a', workout_id: 'w1', exercise_name: 'Bench Press', reps: 10, weight_kg: '60', order_index: 0, set_number: 1, created_at: at },
        { id: 'b', workout_id: 'w1', exercise_name: 'Pull-up', reps: 10, weight_kg: '0', order_index: 1, set_number: 1, created_at: at },
      ],
    }
    await wrap(<Fitness />)
    await fireEvent.press(await screen.findByText('History', {}, { timeout: 8000 }))
    expect(await screen.findByText('60 kg × 10')).toBeTruthy()
    expect(screen.getAllByText(/^Est\. 1RM \d/)).toHaveLength(1)
    expect(screen.getByText('Est. 1RM 80 kg')).toBeTruthy()
    expect(screen.getByText(/not a tested maximum/)).toBeTruthy()
  }, 20000)
})

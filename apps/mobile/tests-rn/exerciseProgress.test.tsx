import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'

let mockTables: Record<string, any[]> = {}
jest.mock('../src/lib/supabase', () => ({
  db: { list: async (t: string) => mockTables[t] ?? [], rpc: async () => null, insert: async () => [], update: async () => [], upsert: async () => [], remove: async () => {}, removeMany: async () => {} },
  supabase: null,
  authService: null,
}))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('expo-notifications', () => ({ getPermissionsAsync: async () => ({ granted: false }) }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }), useLocalSearchParams: () => ({}), useSegments: () => [], useFocusEffect: () => {} }))

const { ThemeProvider } = require('../src/providers/ThemeProvider')
const { queryClient } = require('../src/data/client')
const Fitness = require('../app/(app)/module/fitness').default

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const at = '2026-11-01T10:00:00Z'
const workout = (id: string, workout_date: string) => ({ id, name: 'Push', kind: 'strength', status: 'completed', workout_date, created_at: at })
let n = 0
const set = (workout_id: string, exercise_name: string, reps: number, weight_kg: string) => ({ id: `s${n++}`, workout_id, exercise_name, reps, weight_kg, order_index: 0, set_number: 1, created_at: at })
const others = ['Curl', 'Dip', 'Lunge', 'Row', 'Squat']

const openHistory = async () => {
  await render(<SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}><Fitness /></QueryClientProvider></ThemeProvider></SafeAreaProvider>)
  await fireEvent.press(await screen.findByText('History', {}, { timeout: 8000 }))
  await screen.findByText('Personal records')
}

beforeEach(() => {
  mockTables = {
    workouts: [workout('w0', '2026-10-01'), workout('w1', '2026-11-01'), workout('w2', '2026-11-08')],
    exercise_logs: [
      set('w1', 'Bench Press', 10, '60'), set('w2', 'Bench Press', 8, '62.5'),
      set('w1', 'Pull-up', 8, '0'), set('w2', 'Pull-up', 10, '0'),
      ...others.map((e) => set('w0', e, 5, '40')),
    ],
  }
})
afterEach(async () => { await cleanup(); queryClient.clear() })
afterAll(() => new Promise((done) => setTimeout(done, 1200)))

describe('exercise progress', () => {
  it('opens from a personal record and shows each measure of that exercise', async () => {
    await openHistory()
    await fireEvent.press(screen.getByLabelText('Progress of Bench Press: 62.5 kg × 8, Est. 1RM 80 kg, 8 Nov 2026'))
    expect(screen.getByLabelText('Bench Press, Top weight, 2 training days. Latest 62.5 kg on 8 Nov.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('tab', { name: 'Volume' }))
    expect(screen.getByLabelText(/Latest 500 kg on 8 Nov/)).toBeTruthy()
    await fireEvent.press(screen.getByRole('tab', { name: 'Top reps' }))
    expect(screen.getByLabelText(/Latest 8 reps on 8 Nov/)).toBeTruthy()
    expect(screen.queryByText(/^Best: /)).toBeNull()
    await fireEvent.press(screen.getByRole('tab', { name: 'Est. 1RM' }))
    expect(screen.getByLabelText(/Latest estimated one-rep max 79.2 kg on 8 Nov/)).toBeTruthy()
    expect(screen.getByText(/^Best: 80 kg, from 60 kg × 10 on 1 Nov 2026\..*not a tested maximum\.$/)).toBeTruthy()
  }, 30000)
  it('starts on reps for an exercise without weight, and says why there is no estimate', async () => {
    await openHistory()
    await fireEvent.press(screen.getByLabelText(/^Progress of Pull-up/))
    expect(screen.getByLabelText(/^Pull-up, Top reps, 2 training days\. Latest 10 reps/)).toBeTruthy()
    await fireEvent.press(screen.getByRole('tab', { name: 'Est. 1RM' }))
    expect(screen.getByText('Log a weighted set of 1–12 reps on two or more days to see a trend.')).toBeTruthy()
  }, 30000)
  it('reaches exercises beyond the five listed records, and closes', async () => {
    await openHistory()
    expect(screen.queryByLabelText(/^Progress of Squat/)).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: 'Exercise progress' }))
    await fireEvent.press(screen.getByLabelText('Exercise: Bench Press'))
    await fireEvent.press(screen.getByRole('radio', { name: 'Squat' }))
    expect(screen.getByLabelText('Exercise: Squat')).toBeTruthy()
    expect(screen.getByText('Train this exercise on two or more days to see a trend.')).toBeTruthy()
    await fireEvent.press(within(screen.getByTestId('sheet')).getByLabelText('Close'))
    await waitFor(() => expect(screen.queryByLabelText('Exercise: Squat')).toBeNull())
  }, 30000)
})

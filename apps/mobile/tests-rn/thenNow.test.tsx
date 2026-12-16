import { cleanup, fireEvent, render, screen } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { queryClient } from '../src/data/client'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { Accent } from '../src/ui/accent'
import ThenNow from '../app/(app)/module/then-now'

// The Then vs Now screen, rendered through the same data path as the app. The clock is fixed: the screen compares calendar periods with "today".
const TODAY = '2026-11-18' // Wednesday
let mockTables: Record<string, any[]> = {}
const mockPush = jest.fn()

jest.mock('../src/lib/supabase', () => ({
  db: { list: async (t: string) => mockTables[t] ?? [], rpc: async () => null, insert: async () => [], update: async () => [], upsert: async () => [], remove: async () => {}, removeMany: async () => {} },
  supabase: null,
  authService: null,
}))
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true }),
  useSegments: () => [],
  useLocalSearchParams: () => ({}),
  useFocusEffect: () => {},
}))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-11-18' }))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const show = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <Accent module="analytics"><ThenNow /></Accent>
        </QueryClientProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  )

const study = (id: string, date: string, min: number) => ({ id, session_date: date, status: 'completed', duration_seconds: min * 60, problems_solved: 1, topic_id: null })
const seed = () => ({
  user_settings: [{ id: 's', user_id: 'u', timezone: 'Asia/Kolkata', currency: 'INR', week_starts_on: 1, workout_plan: {} }],
  study_sessions: [study('a', '2026-10-05', 60), study('b', '2026-11-05', 120)],
  transactions: [
    { id: 't1', txn_date: '2026-10-06', type: 'expense', amount_paise: 100000, category: 'Food' },
    { id: 't2', txn_date: '2026-11-06', type: 'expense', amount_paise: 300000, category: 'Rent' },
  ],
  // One workout in September and none in October (a real zero), one in November: "new", never a percentage.
  workouts: [
    { id: 'w0', workout_date: '2026-09-20', status: 'completed', duration_minutes: 30, kind: 'strength' },
    { id: 'w1', workout_date: '2026-11-04', status: 'completed', duration_minutes: 45, kind: 'strength' },
  ],
  // Health logging starts in November: last month has nothing to compare with.
  health_logs: [{ id: 'hl', log_date: '2026-11-10', sleep_minutes: 420, steps: 5000, water_ml: 2000, weight_kg: null, energy_level: null }],
})

afterEach(async () => {
  await cleanup()
  queryClient.clear()
  mockPush.mockClear()
})
afterAll(() => new Promise((done) => setTimeout(done, 1200)))

describe('Then vs Now screen', () => {
  it('renders for a brand-new account with an honest empty state', async () => {
    mockTables = {}
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {})
    await show()
    expect(await screen.findByText('Nothing to compare yet', {}, { timeout: 8000 })).toBeTruthy()
    const crashes = errors.mock.calls.filter(([m]) => /error|undefined|not a function/i.test(String(m)) && !/not wrapped in act/i.test(String(m)))
    errors.mockRestore()
    expect(crashes).toEqual([])
  }, 20000)

  it('shows both periods with exact dates and compares real figures', async () => {
    mockTables = seed()
    await show()
    expect(await screen.findByTestId('now-dates', {}, { timeout: 8000 })).toHaveProp('children', '1 Nov 2026 – 18 Nov 2026')
    expect(screen.getByTestId('then-dates')).toHaveProp('children', '1 Oct 2026 – 18 Oct 2026')
    expect(screen.getByText(/same 18 days/)).toBeTruthy() // a running month is compared like for like
    expect(screen.getByLabelText(/^Study time: This month 2h, Last month 1h, \+100%, Better/)).toBeTruthy()
    expect(screen.getByLabelText(/^Expenses: .*, \+200%, Worse/)).toBeTruthy()
  }, 20000)

  it('a change from zero says New, never a percentage', async () => {
    mockTables = seed()
    await show()
    const row = await screen.findByLabelText(/^Workout sessions: /, {}, { timeout: 8000 })
    expect(row.props.accessibilityLabel).toMatch(/New: 1, Better/)
    expect(row.props.accessibilityLabel).not.toMatch(/%/)
  }, 20000)

  it('an unavailable figure shows its reason, not a zero', async () => {
    mockTables = seed()
    await show()
    expect(await screen.findByTestId('reason-sleep', {}, { timeout: 8000 })).toHaveProp('children', expect.stringMatching(/Nothing recorded before 2026-11-10/))
    expect(screen.getByTestId('reason-timeTracked')).toHaveProp('children', 'Nothing recorded yet.')
  }, 20000)

  it('switching the preset changes both periods', async () => {
    mockTables = seed()
    await show()
    await screen.findByTestId('now-dates', {}, { timeout: 8000 })
    await fireEvent.press(screen.getByRole('button', { name: 'Week' }))
    expect(await screen.findByText('This week vs last week')).toBeTruthy()
    expect(screen.getByTestId('now-dates')).toHaveProp('children', '16 Nov 2026 – 18 Nov 2026')
    expect(screen.getByTestId('then-dates')).toHaveProp('children', '9 Nov 2026 – 11 Nov 2026')
    await fireEvent.press(screen.getByRole('button', { name: 'Custom' }))
    expect(await screen.findByText('From')).toBeTruthy()
  }, 20000)

  it('opens a metric to chart it, and drills into the module', async () => {
    mockTables = seed()
    await show()
    await fireEvent.press(await screen.findByLabelText(/^Study time: /, {}, { timeout: 8000 }))
    expect(await screen.findByLabelText(/^Study time: Last month 1h, This month 2h\./)).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Open Finance' }))
    expect(mockPush).toHaveBeenCalledWith('/finance')
    // Time Audit has no phone screen yet, so its group offers no link that would lead nowhere.
    expect(screen.queryByRole('button', { name: 'Open Time Audit' })).toBeNull()
  }, 20000)
})

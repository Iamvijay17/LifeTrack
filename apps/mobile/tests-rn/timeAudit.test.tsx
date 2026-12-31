import { cleanup, fireEvent, render, screen } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { entryFromLocal } from '@lifetrack/core/timeAudit'
import { api, queryClient } from '../src/data/client'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { Accent } from '../src/ui/accent'
import TimeAudit from '../app/(app)/module/time'
import { rowOf } from '../tests/rows'

// The Time Audit screen, rendered through the same data path as the app. The clock is fixed at 12:00 in Kolkata on Tuesday 15 December 2026.
const NOW = Date.parse('2026-12-15T06:30:00Z')
const TZ = 'Asia/Kolkata'
let mockTables: Record<string, any[]> = {}

jest.mock('../src/lib/supabase', () => ({
  db: { list: async (t: string) => mockTables[t] ?? [], rpc: async () => null, insert: async () => [], update: async () => [], upsert: async () => [], remove: async () => {}, removeMany: async () => {} },
  supabase: null,
  authService: null,
}))
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true }),
  useSegments: () => [],
  useLocalSearchParams: () => ({}),
  useFocusEffect: () => {},
}))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-12-15' }))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const show = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <Accent module="focus"><TimeAudit /></Accent>
        </QueryClientProvider>
      </ThemeProvider>
    </SafeAreaProvider>,
  )
let n = 0
const E = (date: string, from: string, to: string, category = 'work', extra = {}) => ({ id: `e${++n}`, category, custom_category_id: null, ...entryFromLocal({ date, startTime: from, endTime: to }, TZ)!, note: '', source: 'manual', ...extra })
const settings = [{ id: 's', user_id: 'u', timezone: TZ, week_starts_on: 1, currency: 'INR' }]

beforeEach(() => {
  n = 0
  jest.spyOn(Date, 'now').mockReturnValue(NOW)
})
afterEach(async () => {
  jest.restoreAllMocks()
  await cleanup()
  queryClient.clear()
})
afterAll(() => new Promise((done) => setTimeout(done, 1200)))

describe('Time Audit screen', () => {
  it('invites the first entry for a brand-new account and shows figures as a dash, never zero', async () => {
    mockTables = { user_settings: settings }
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {})
    await show()
    expect(await screen.findByText('Nothing logged yet today', {}, { timeout: 8000 })).toBeTruthy()
    expect(screen.getByText('Start a timer')).toBeTruthy()
    expect(screen.queryByText('0m')).toBeNull()
    const crashes = errors.mock.calls.filter(([m]) => /error|undefined|not a function/i.test(String(m)) && !/not wrapped in act/i.test(String(m)))
    errors.mockRestore()
    expect(crashes).toEqual([])
  }, 20000)

  it("draws today's blocks and the gaps between them, with tracked and not-logged time kept apart", async () => {
    mockTables = { user_settings: settings, time_entries: [E('2026-12-15', '09:00', '10:30', 'work', { note: 'Standup' }), E('2026-12-15', '11:00', '11:30', 'learning'), E('2026-12-14', '09:00', '10:00')] }
    await show()
    expect(await screen.findByTestId('time-timeline', {}, { timeout: 8000 })).toBeTruthy()
    expect(screen.getByText('6:00 AM', { includeHiddenElements: true })).toBeTruthy() // the hours under it follow the chosen clock
    expect(screen.getAllByTestId('time-block')).toHaveLength(2)
    expect(screen.getAllByTestId('time-gap').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Not logged')).toBeTruthy()
    expect(screen.getByText(/Standup/)).toBeTruthy()
    expect(screen.getByText('10h')).toBeTruthy() // 12 hours so far, 2 logged
    expect(screen.getByText('2 of 2 days logged')).toBeTruthy()
  }, 20000)

  it('shows a running timer with Stop', async () => {
    mockTables = { user_settings: settings, time_entries: [{ id: 'r1', category: 'work', custom_category_id: null, start_at: new Date(NOW - 5 * 60_000).toISOString(), end_at: null, note: '', source: 'timer' }] }
    const stop = jest.spyOn(api, 'stopTimer').mockResolvedValue(rowOf('time_entries', { id: 'r1' }))
    await show()
    expect(await screen.findByText('Work is running', {}, { timeout: 8000 })).toBeTruthy()
    expect(screen.getByRole('timer')).toHaveTextContent('5:00')
    fireEvent.press(screen.getByRole('button', { name: 'Stop' }))
    await screen.findByText('Work is running')
    expect(stop).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }))
  }, 20000)

  it('explains a clash in the entry sheet and shortens to the free time only when asked', async () => {
    mockTables = { user_settings: settings, time_entries: [E('2026-12-15', '09:00', '10:00')] }
    const clash = Object.assign(new Error('That time is already logged as Work (09:00 to 10:00).'), { code: '23P01', overlaps: [{ id: 'x' }], fit: { start_at: '2026-12-15T04:30:00.000Z', end_at: '2026-12-15T05:00:00.000Z' } })
    const save = jest.spyOn(api, 'saveTimeEntry').mockRejectedValueOnce(clash).mockResolvedValueOnce({ id: 'new' } as any)
    await show()
    fireEvent.press((await screen.findAllByRole('button', { name: 'Add time' }, { timeout: 8000 }))[0])
    fireEvent.press(await screen.findByRole('button', { name: 'Log time' }))
    expect(await screen.findByTestId('time-clash')).toBeTruthy()
    expect(screen.getByText(/already logged as Work/)).toBeTruthy()
    expect(save).toHaveBeenCalledTimes(1)
    fireEvent.press(screen.getByRole('button', { name: /Shorten to the free time/ }))
    await screen.findByText('Time Audit')
    expect(save).toHaveBeenCalledTimes(2)
    expect((save.mock.calls[1] as any[])[2]).toMatchObject({ fit: true })
  }, 20000)

  it("logs exactly the gap between timer entries, and editing a short entry keeps its seconds", async () => {
    const a = E('2026-12-15', '09:00', '10:00', 'work', { end_at: '2026-12-15T04:30:20.000Z' })
    const b = E('2026-12-15', '11:00', '11:30', 'work', { start_at: '2026-12-15T05:30:40.000Z', end_at: '2026-12-15T05:31:10.000Z' })
    mockTables = { user_settings: settings, time_entries: [a, b] }
    const save = jest.spyOn(api, 'saveTimeEntry').mockResolvedValue({ id: 'new' } as any)
    await show()
    fireEvent.press(await screen.findByRole('button', { name: 'Log 10:00 AM to 11:00 AM' }, { timeout: 8000 }))
    fireEvent.press(await screen.findByRole('button', { name: 'Log time' }))
    await screen.findByText('Time Audit')
    expect((save.mock.calls[0] as any[])[1]).toMatchObject({ start_at: a.end_at, end_at: b.start_at })
    fireEvent.press(await screen.findByRole('button', { name: 'Edit Work 11:00 AM to 11:01 AM' }))
    expect(screen.queryByText(/crosses midnight/)).toBeNull()
    fireEvent.press(await screen.findByRole('button', { name: 'Save changes' }))
    await screen.findByText('Time Audit')
    expect((save.mock.calls[1] as any[])[1]).toMatchObject({ start_at: b.start_at, end_at: b.end_at })
  }, 20000)
})

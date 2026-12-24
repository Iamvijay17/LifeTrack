// Quick-log reminders and the other settings that share one JSON column, with the phone's real store: another device changed the account meanwhile.
import { act, cleanup, render, renderHook, screen, fireEvent, waitFor } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { defaultQuickLog } from '@lifetrack/core/quickLog'

const mockServer: { row: any; error: Error | null; hold: Promise<void> | null } = { row: null, error: null, hold: null }
jest.mock('../src/lib/supabase', () => ({
  supabase: null,
  db: {
    list: async (t: string) => { await mockServer.hold; if (mockServer.error) throw mockServer.error; return t === 'user_settings' && mockServer.row ? [structuredClone(mockServer.row)] : [] },
    upsert: async (_t: string, rows: any[]) => { if (mockServer.error) throw mockServer.error; mockServer.row = { ...mockServer.row, ...structuredClone(rows[0]) }; return [structuredClone(mockServer.row)] },
  },
}))
jest.mock('../src/features/quicklog/index', () => ({ quickLogs: {}, ensureNotificationPermission: async () => 'granted' }))

import { queryClient } from '../src/data/client'
import { QuickLogCard } from '../src/features/quicklog/QuickLogCard'
import { useSettings } from '../src/hooks/useSettings'
import { ThemeProvider } from '../src/providers/ThemeProvider'

const water = { ...defaultQuickLog('water', 'wtr001'), question: 'Water?' }
const mood = { ...defaultQuickLog('mood', 'mood01'), question: 'Mood?' }
const wrapper = ({ children }: any) => <QueryClientProvider client={queryClient}><ThemeProvider>{children}</ThemeProvider></QueryClientProvider>
const ids = () => mockServer.row.habit_prefs.quick_logs.map((i: any) => i.id)
const account = (habit_prefs: object, more = {}) => { mockServer.row = { id: 's', user_id: 'u1', ...mockServer.row, habit_prefs, ...more } }

beforeEach(() => Object.assign(mockServer, { row: null, error: null, hold: null }))
afterEach(async () => { await cleanup(); queryClient.clear() })

it('switching a reminder on keeps what another device saved meanwhile', async () => {
  account({ quick_logs: [water] })
  await render(<QuickLogCard />, { wrapper })
  const toggle = await screen.findByLabelText('Water? on')
  account({ sleep_goal_minutes: 450, quick_logs: [{ ...water, question: 'Drink?' }, mood] })
  await fireEvent(toggle, 'valueChange', true)
  await waitFor(() => expect(mockServer.row.habit_prefs.quick_logs[0]).toMatchObject({ on: true, question: 'Drink?' }))
  expect(ids()).toEqual(['wtr001', 'mood01'])
  expect(mockServer.row.habit_prefs.sleep_goal_minutes).toBe(450)
})
it('a reminder added before the settings have loaded joins the list in the account', async () => {
  account({ sleep_goal_minutes: 450, quick_logs: [water] })
  let release = () => {}
  mockServer.hold = new Promise((r) => { release = r })
  const { result } = await renderHook(() => useSettings(), { wrapper })
  expect(result.current.row).toBeNull()
  await act(async () => { const saving = result.current.save({ habit_prefs: { ...result.current.settings.habit_prefs, quick_logs: [mood] } }); release(); await saving })
  expect(ids()).toEqual(['wtr001', 'mood01'])
  expect(mockServer.row.habit_prefs.sleep_goal_minutes).toBe(450)
})
it('two quick changes both survive, and nothing is saved when the account cannot be read', async () => {
  account({}, { workout_plan: { 5: 'legs' } })
  const { result } = await renderHook(() => useSettings(), { wrapper })
  await waitFor(() => expect(result.current.row).not.toBeNull())
  const { save, settings } = result.current
  await act(async () => { await Promise.all([save({ workout_plan: { ...settings.workout_plan, 1: 'push' } }), save({ workout_plan: { ...settings.workout_plan, 2: 'pull' } })]) })
  expect(mockServer.row.workout_plan).toEqual({ 1: 'push', 2: 'pull', 5: 'legs' })
  mockServer.error = new Error('Network request failed')
  await act(async () => { await expect(save({ workout_plan: {} })).rejects.toThrow() })
  mockServer.error = null
  expect(mockServer.row.workout_plan).toEqual({ 1: 'push', 2: 'pull', 5: 'legs' })
})

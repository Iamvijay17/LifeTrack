import { AppState, Platform } from 'react-native'
import { cleanup, render, waitFor } from '@testing-library/react-native'
import { defaultQuickLog } from '@lifetrack/core/quickLog'

// Answers to quick-log reminders that could not be saved at the time: when the open app tries them again. The app can be open without a connection.
const mockFlush = jest.fn(async () => 0)
const mockMissed = jest.fn(async () => 0)
const mockBanner = jest.fn()
let mockSettings: { settings: object; row: object | null } = { settings: {}, row: null }
jest.mock('../src/lib/supabase', () => ({ db: null }))
jest.mock('../src/data/client', () => ({ listTable: async () => [], store: { refetch: async () => [] } }))
jest.mock('../src/hooks/useSettings', () => ({ useSettings: () => mockSettings }))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-11-11' }))
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined, isFetched: false }) }))
jest.mock('../src/features/quicklog/index', () => ({ quickLogs: { flushPending: () => mockFlush(), takeMissed: () => mockMissed(), sync: jest.fn(async () => 0), cancelAll: jest.fn(), handleResponse: jest.fn() } }))
jest.mock('../src/features/smart/state', () => ({ pushLocalBanner: (...a: unknown[]) => mockBanner(...a) }))

import { normalizeBanner, slotOpen } from '@lifetrack/core/banners'
import { connection } from '../src/data/connection'
import { QuickLogSync } from '../src/features/quicklog/QuickLogSync'

const phone = Platform.OS
beforeEach(() => { Platform.OS = 'android' })
afterEach(async () => { await cleanup(); Platform.OS = phone; connection.reached(); mockSettings = { settings: {}, row: null } })

it('when the app opens, when it comes back to the screen, and when the connection is back', async () => {
  const listen = jest.spyOn(AppState, 'addEventListener')
  const app = await render(<QuickLogSync />)
  expect(mockFlush).toHaveBeenCalledTimes(1)
  listen.mock.calls.forEach(([, changed]) => changed('active'))
  expect(mockFlush).toHaveBeenCalledTimes(2)
  connection.lost()
  expect(mockFlush).toHaveBeenCalledTimes(2)
  connection.reached()
  expect(mockFlush).toHaveBeenCalledTimes(3)
  await app.unmount()
  connection.lost(); connection.reached()
  expect(mockFlush).toHaveBeenCalledTimes(3)
})

it('says how many reminders never came, and leads to what to do about it', async () => {
  mockSettings = { settings: { habit_prefs: { quick_logs: [{ ...defaultQuickLog('water', 'wtr001'), on: true }] } }, row: { id: 'r' } }
  await render(<QuickLogSync />)
  await waitFor(() => expect(mockMissed).toHaveBeenCalledTimes(1))
  expect(mockBanner).not.toHaveBeenCalled() // all of them came
  await cleanup()
  mockMissed.mockResolvedValueOnce(3)
  await render(<QuickLogSync />)
  await waitFor(() => expect(mockBanner).toHaveBeenCalledTimes(1))
  const banner = normalizeBanner(mockBanner.mock.calls[0][0]) // what the engine makes of it
  expect(slotOpen({ banners: [banner], inUse: true, wasOpen: false })).toBe(false) // it waits for the next page: nobody asked for it just now
  expect(banner).toMatchObject({ title: '3 reminders did not come', severity: 'warning', dismissDays: 14, primary: { label: 'What to do', action: { type: 'route', to: '/notifications?tab=prefs' } } })
})

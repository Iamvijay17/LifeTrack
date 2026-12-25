import { AppState, Platform } from 'react-native'
import { cleanup, render } from '@testing-library/react-native'

// Answers to quick-log reminders that could not be saved at the time: when the open app tries them again. The app can be open without a connection.
const mockFlush = jest.fn(async () => 0)
jest.mock('expo-notifications', () => ({ addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })) }))
jest.mock('../src/lib/supabase', () => ({ db: null }))
jest.mock('../src/data/client', () => ({ listTable: async () => [], store: { refetch: async () => [] } }))
jest.mock('../src/hooks/useSettings', () => ({ useSettings: () => ({ settings: {}, row: null }) }))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-11-11' }))
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined, isFetched: false }) }))
jest.mock('../src/features/quicklog/index', () => ({ quickLogs: { flushPending: () => mockFlush(), sync: jest.fn(), cancelAll: jest.fn(), handleResponse: jest.fn() } }))

import { connection } from '../src/data/connection'
import { QuickLogSync } from '../src/features/quicklog/QuickLogSync'

const phone = Platform.OS
beforeEach(() => { Platform.OS = 'android' })
afterEach(async () => { await cleanup(); Platform.OS = phone; connection.reached() })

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

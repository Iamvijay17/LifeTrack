import { act, cleanup, render } from '@testing-library/react-native'

// The live connection to the other devices, as the app holds it: given up on while the server cannot be reached, opened anew when it can.
const mockSubscribe = jest.fn()
jest.mock('../src/lib/supabase', () => ({ db: { subscribe: (...a: unknown[]) => mockSubscribe(...a) } }))
jest.mock('../src/data/client', () => ({ listTable: { missing: () => [] }, store: { invalidate: jest.fn(), refetchLoaded: jest.fn() } }))

import { connection } from '../src/data/connection'
import { REALTIME_DEFAULTS } from '../src/data/realtime'
import { RealtimeSync } from '../src/providers/RealtimeSync'

beforeEach(() => { jest.useFakeTimers() })
afterEach(async () => { await cleanup(); jest.useRealTimers() })

it('is opened anew when the connection is back, until the screen is closed', async () => {
  const close = jest.fn()
  mockSubscribe.mockReturnValue(close)
  const app = await render(<RealtimeSync />)
  await act(async () => { jest.advanceTimersByTime(REALTIME_DEFAULTS.firstConnectDelayMs) })
  expect(mockSubscribe).toHaveBeenCalledTimes(1)
  const giveUp = () => { const [, onStatus] = mockSubscribe.mock.calls.at(-1)!; for (let i = 0; i < REALTIME_DEFAULTS.maxFailures; i++) onStatus('CHANNEL_ERROR') }
  giveUp()
  connection.lost()
  expect(close).toHaveBeenCalledTimes(1)
  expect(mockSubscribe).toHaveBeenCalledTimes(1)
  connection.reached()
  expect(mockSubscribe).toHaveBeenCalledTimes(2)
  giveUp()
  await app.unmount()
  connection.lost(); connection.reached()
  expect(mockSubscribe).toHaveBeenCalledTimes(2)
})

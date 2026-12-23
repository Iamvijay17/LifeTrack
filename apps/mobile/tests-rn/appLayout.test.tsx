import { useContext } from 'react'
import { Text } from 'react-native'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native'

// The signed-in layout: everything that acts by itself is mounted where the saved copy does not count, and a lost connection is said out loud.
const mockRefetch = jest.fn()
const mockSince: { value: number | null; tell: () => void } = { value: null, tell: () => {} }
// A function declaration: the mocks below are lifted above everything else in the file.
function mockProbe(name: string) {
  return function Probe() {
    const { FreshOnly } = require('../src/data/freshOnly')
    return <Text testID={name}>{String(useContext(FreshOnly))}</Text>
  }
}
jest.mock('expo-router', () => {
  const Stack: any = ({ children }: any) => <>{children}</>
  Stack.Screen = mockProbe('screens')
  return { Stack, useSegments: () => [] }
})
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default)
jest.mock('../src/data/client', () => ({ store: { refetchLoaded: () => mockRefetch() }, queryClient: { getQueryCache: () => ({ subscribe: () => () => {}, getAll: () => [] }) } }))
jest.mock('../src/data/savedCopyDevice', () => ({ savedCopy: { subscribe: (l: () => void) => { mockSince.tell = l; return () => {} }, offlineSince: () => mockSince.value } }))
jest.mock('../src/hooks/useSettings', () => ({ useSettings: () => ({ settings: { timezone: 'Asia/Kolkata' } }) }))
jest.mock('../src/providers/RealtimeSync', () => ({ RealtimeSync: () => null }))
jest.mock('../src/providers/ThemeSync', () => ({ ThemeSync: () => null }))
jest.mock('../src/providers/ThemeProvider', () => ({ useTheme: () => ({ colors: {}, radius: {} }) }))
jest.mock('../src/ui/accent', () => ({ Accent: ({ children }: any) => children, moduleForSegment: () => 'index' }))
jest.mock('../src/features/quick/QuickActions', () => ({ QuickActionsProvider: ({ children }: any) => children }))
jest.mock('../src/features/appUpdate/AppUpdateProvider', () => ({ AppUpdateProvider: ({ children }: any) => children }))
jest.mock('../src/features/notifications/Bootstrap', () => ({ NotificationsBootstrap: mockProbe('reminders') }))
jest.mock('../src/features/quicklog/QuickLogSync', () => ({ QuickLogSync: mockProbe('quick logs') }))
jest.mock('../src/features/finance/RecurringRunner', () => ({ RecurringRunner: mockProbe('bills') }))
jest.mock('../src/features/healthconnect/HealthConnectRunner', () => ({ HealthConnectRunner: mockProbe('health connect') }))
jest.mock('../src/features/smart/SmartUiHost', () => ({ SmartUiHost: mockProbe('smart banners') }))

import AppLayout from '../app/(app)/_layout'
import { showSmartToast } from '../src/features/smart/SmartToast'

afterEach(() => cleanup())

it('the background jobs wait for the server, and so does every screen that does not ask for the copy', async () => {
  await render(<AppLayout />)
  for (const job of ['reminders', 'quick logs', 'bills', 'health connect', 'smart banners']) expect(screen.getByTestId(job).props.children).toBe('true')
  expect(screen.getByTestId('screens').props.children).toBe('true')
})

it('says so while the copy on screen cannot be refreshed, and tries again on a tap', async () => {
  await render(<AppLayout />)
  expect(screen.queryByText(/Can’t reach the server/)).toBeNull()
  await act(async () => { mockSince.value = Date.parse('2026-12-24T03:30:00Z'); mockSince.tell() })
  await fireEvent.press(screen.getByRole('button', { name: /Can’t reach the server. Home shows data saved/ }))
  expect(mockRefetch).toHaveBeenCalledTimes(1)
})

it('a toast is drawn over the screens, not behind them', async () => {
  await render(<AppLayout />)
  await act(async () => { showSmartToast({ title: 'Dismissed', action: { label: 'Undo', onPress: () => {} } }) })
  const order = screen.getAllByText(/^(true|Undo)$/).map((n) => n.props.testID ?? n.props.children)
  expect(order.indexOf('Undo')).toBeGreaterThan(order.indexOf('screens'))
})

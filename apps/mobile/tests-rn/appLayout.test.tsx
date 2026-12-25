import { useContext } from 'react'
import { Text } from 'react-native'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native'

// The signed-in layout: everything that acts by itself is mounted where the saved copy does not count, and a lost connection is said out loud.
const mockRefetch = jest.fn()
const mockTryNow = jest.fn()
const mockListeners = new Set<() => void>()
const mockSince: { value: number | null; tell: () => void } = { value: null, tell: () => mockListeners.forEach((l) => l()) }
const mockWaiting = { total: 0 }
const mockPages: { tabs?: any; other?: any } = {}
// A function declaration: the mocks below are lifted above everything else in the file.
function mockProbe(name: string) {
  return function Probe() {
    const { FreshOnly } = require('../src/data/freshOnly')
    return <Text testID={name}>{String(useContext(FreshOnly))}</Text>
  }
}
jest.mock('expo-router', () => {
  const Stack: any = ({ children, screenOptions }: any) => { mockPages.other = screenOptions.contentStyle; return <>{children}</> }
  const Screens = mockProbe('screens')
  Stack.Screen = ({ options }: any) => { mockPages.tabs = options.contentStyle; return <Screens /> }
  return { Stack, useSegments: () => [] }
})
jest.mock('react-native-safe-area-context', () => ({ ...require('react-native-safe-area-context/jest/mock').default, useSafeAreaInsets: () => ({ top: 24, bottom: 48, left: 0, right: 0 }) }))
jest.mock('../src/data/client', () => ({ store: { refetchLoaded: () => mockRefetch() }, queryClient: { getQueryCache: () => ({ subscribe: () => () => {}, getAll: () => [] }) } }))
jest.mock('../src/data/savedCopyDevice', () => ({ savedCopy: { subscribe: (l: () => void) => { mockListeners.add(l); return () => { mockListeners.delete(l) } }, offlineSince: () => mockSince.value } }))
jest.mock('../src/data/syncDevice', () => {
  const status = [0, 1].map((n) => ({ offline: false, sending: false, signIn: false, waiting: n, failed: 0, conflicts: 0, total: n }))
  return { sync: { subscribe: (l: () => void) => { mockListeners.add(l); return () => { mockListeners.delete(l) } }, getStatus: () => status[mockWaiting.total], tryNow: () => mockTryNow() } }
})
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
  expect(mockTryNow).toHaveBeenCalledTimes(1) // asks about the lock first when the app is open on its last word only
})

it('a toast is drawn over the screens, not behind them', async () => {
  await render(<AppLayout />)
  await act(async () => { showSmartToast({ title: 'Dismissed', action: { label: 'Undo', onPress: () => {} } }) })
  const order = screen.getAllByText(/^(true|Undo)$/).map((n) => n.props.testID ?? n.props.children)
  expect(order.indexOf('Undo')).toBeGreaterThan(order.indexOf('screens'))
})

it('pages end above the system navigation bar; the tabs leave that to their bar, and nothing is left free twice', async () => {
  mockSince.value = null
  await render(<AppLayout />)
  expect(mockPages.other.paddingBottom).toBe(48)
  expect(mockPages.tabs.paddingBottom).toBeUndefined()
  await act(async () => { mockSince.value = Date.parse('2026-12-24T03:30:00Z'); mockSince.tell() }) // the offline line now sits under the pages
  expect(mockPages.other.paddingBottom).toBe(0)
  await act(async () => { mockSince.value = null; mockSince.tell() })
  expect(mockPages.other.paddingBottom).toBe(48)
  await act(async () => { mockWaiting.total = 1; mockSince.tell() }) // and so does the one about changes that wait
  expect(mockPages.other.paddingBottom).toBe(0)
  expect(screen.getByRole('button', { name: /1 change is waiting to be saved/ })).toBeOnTheScreen()
  mockWaiting.total = 0
})

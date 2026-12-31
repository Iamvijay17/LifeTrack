import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { AppError } from '@lifetrack/data'
import { queryClient } from '../src/data/client'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { SecurityContext } from '../src/features/security/SecurityProvider'
import { signOutCleanly } from '../src/lib/signOut'
import Dashboard from '../app/(app)/(tabs)/index'
import More from '../app/(app)/(tabs)/more'
import Search from '../app/(app)/module/search'

// The search screen, rendered for real over a stand-in for the database function.
const mockPush = jest.fn()
const mockRpc = jest.fn()
jest.mock('../src/lib/supabase', () => ({
  db: { list: async () => [], rpc: (...a: unknown[]) => mockRpc(...a), insert: async () => [], update: async () => [], upsert: async () => [], remove: async () => {}, removeMany: async () => {} },
  supabase: null,
  authService: { getSession: async () => null, signOut: async () => {} },
}))
jest.mock('expo-router', () => ({
  usePreventRemove: () => {},
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true }),
  useSegments: () => [], useLocalSearchParams: () => ({}), useFocusEffect: () => {},
}))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../src/features/notifications', () => ({ pushService: { unregister: async () => {} }, snoozeAlerts: { signOut: async () => {} }, askForTimerNotificationsOnce: jest.fn(), timerNotifier: { sync: jest.fn(async () => {}), cancel: jest.fn(async () => {}) } }))
jest.mock('../src/features/quicklog', () => ({ quickLogs: { signOut: async () => {} } }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'u1' } }, loading: false, email: 'ann@example.com', displayName: 'Ann Lee' }) }))

const row = (kind: string, id: string, title: string, rank = 85, o: object = {}) => ({ kind, id, title, snippet: '', status: null, category: null, priority: null, day: null, updated_at: null, rank, ...o })
const answer = (...rows: object[]) => ({ total: rows.length, rows })
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const wrap = (Screen: React.ComponentType, state: object | null) => (
  <SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}>
    <SecurityContext.Provider value={state && ({ state } as any)}><Screen /></SecurityContext.Provider>
  </QueryClientProvider></ThemeProvider></SafeAreaProvider>
)
const show = (Screen: React.ComponentType = Search, state: object | null = null) => render(wrap(Screen, state))
const box = () => screen.getByLabelText('Search all records')
const type = (text: string) => fireEvent.changeText(box(), text)
const asked = () => mockRpc.mock.calls.map(([, a]) => a.p_terms.join(' '))

beforeEach(async () => { mockRpc.mockReset().mockResolvedValue(answer()); mockPush.mockClear(); await AsyncStorage.clear() })
afterEach(async () => { await cleanup(); queryClient.clear() })
afterAll(() => new Promise((done) => setTimeout(done, 1200)))

describe('search screen', () => {
  it('waits for a pause in typing, then shows results by type in ranking order', async () => {
    mockRpc.mockResolvedValue(answer(row('note', 'n1', 'Tea', 100), row('task', 't1', 'Tea time'), row('note', 'n2', 'Green tea', 70)))
    await show()
    expect(screen.getByText('Search all of LifeTrack')).toBeTruthy()
    await type('t'); await type('te'); await type('tea')
    expect(screen.getByLabelText('Searching')).toBeTruthy()
    expect(mockRpc).not.toHaveBeenCalled()
    await screen.findByTestId('search-count')
    expect(asked()).toEqual(['tea'])
    expect(screen.getAllByRole('header').map((h) => h.props.children)).toEqual(['Notes', 'Tasks'])
    expect(screen.getAllByRole('link').map((l) => l.props.accessibilityLabel)).toEqual(['Note: Tea', 'Note: Green tea', 'Task: Tea time'])
  })

  it('ignores a slow answer to an older question', async () => {
    let old: (v: unknown) => void = () => {}
    mockRpc.mockImplementationOnce(() => new Promise((r) => { old = r })).mockResolvedValueOnce(answer(row('task', 'new', 'Teapot')))
    await show()
    await type('tea')
    await waitFor(() => expect(asked()).toEqual(['tea']))
    await type('teapot')
    await screen.findByLabelText('Task: Teapot')
    await act(async () => old(answer(row('task', 'old', 'Tea'))))
    expect(screen.getByLabelText('Task: Teapot')).toBeTruthy()
    expect(screen.queryByLabelText('Task: Tea')).toBeNull()
  })

  it('an answer that arrives after the box was emptied is ignored too', async () => {
    let late: (v: unknown) => void = () => {}
    mockRpc.mockImplementationOnce(() => new Promise((r) => { late = r }))
    await show()
    await type('tea')
    await waitFor(() => expect(mockRpc).toHaveBeenCalled())
    await fireEvent.press(screen.getByRole('button', { name: 'Clear search' }))
    await act(async () => late(answer(row('task', 'old', 'Tea'))))
    expect(screen.getByText('Search all of LifeTrack')).toBeTruthy()
    expect(screen.queryByLabelText('Task: Tea')).toBeNull()
  })

  it('never shows a locked module, even if its rows had already arrived', async () => {
    mockRpc.mockResolvedValue(answer(row('transaction', 'x', 'Tea shop'), row('task', 't', 'Tea')))
    const view = await show()
    await type('tea')
    await screen.findByLabelText('Transaction: Tea shop')
    const locked = { appLockEnabled: true, lockScope: 'modules', lockedModules: ['finance'], sessionUnlocked: false }
    await view.rerender(wrap(Search, locked))
    expect(screen.queryByLabelText('Transaction: Tea shop')).toBeNull()
    await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(2))
    expect(mockRpc.mock.calls[1][1].p_modules).not.toContain('finance')
    expect(await screen.findByLabelText('Task: Tea')).toBeTruthy()
    expect(screen.queryByLabelText('Transaction: Tea shop')).toBeNull()
  })

  it('opens the record on its screen, and remembers what was searched', async () => {
    const id = (n: number) => `3f2a9c14-7d5e-4b1a-9c3d-0a1b2c3d4e5${n}`
    mockRpc.mockResolvedValue(answer(row('event', id(1), 'Dentist', 100, { day: '2026-12-24' }), row('note', id(2), 'Dentist notes')))
    await show()
    await type('dentist')
    await fireEvent.press(await screen.findByLabelText('Event: Dentist, 24 Dec 2026'))
    expect(mockPush).toHaveBeenLastCalledWith(`/module/calendar?date=2026-12-24&open=event:${id(1)}`)
    await fireEvent.press(screen.getByLabelText('Note: Dentist notes'))
    expect(mockPush).toHaveBeenLastCalledWith(`/module/notes?open=note:${id(2)}`)
    await fireEvent.press(screen.getByRole('button', { name: 'Clear search' }))
    expect(await screen.findByRole('button', { name: 'Search for dentist' })).toBeTruthy()
  })

  it('says when nothing was found', async () => {
    await show()
    await type('zzz')
    expect(await screen.findByText('Nothing found')).toBeTruthy()
    expect(screen.getByText(/Nothing matches “zzz”/)).toBeTruthy()
  })

  it('offline and a server failure look different, and both can be tried again', async () => {
    mockRpc.mockRejectedValueOnce(new AppError('no net', { isNetwork: true })).mockRejectedValueOnce(new AppError('Something went wrong.')).mockResolvedValueOnce(answer(row('goal', 'g', 'Tea goal')))
    await show()
    await type('tea')
    expect(await screen.findByText('You are offline')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('The search did not work')).toBeTruthy()
    expect(screen.getByText('Something went wrong.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByLabelText('Goal: Tea goal')).toBeTruthy()
  })

  it('the Search key searches at once; a recent search can be run again, removed, and is wiped on sign-out', async () => {
    const view = await show()
    await type('milk')
    await fireEvent(box(), 'submitEditing')
    await waitFor(() => expect(asked()).toEqual(['milk']))
    await type('')
    await fireEvent.press(await screen.findByRole('button', { name: 'Search for milk' }))
    await waitFor(() => expect(asked()).toEqual(['milk', 'milk']))
    expect(box()).toHaveProp('value', 'milk')
    await type('eggs')
    await fireEvent(box(), 'submitEditing')
    await type('')
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove milk from recent searches' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Search for milk' })).toBeNull())
    expect(screen.getByRole('button', { name: 'Search for eggs' })).toBeTruthy()
    await view.unmount()
    await signOutCleanly()
    await show()
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Search for eggs' })).toBeNull()
  })
})

describe('ways in', () => {
  it('the Dashboard header has a search button', async () => {
    await show(Dashboard)
    await fireEvent.press(screen.getByRole('button', { name: 'Search' }))
    expect(mockPush).toHaveBeenCalledWith('/module/search')
  })
  it('the More list has Search', async () => {
    await show(More)
    await fireEvent.press(screen.getByText('Search'))
    expect(mockPush).toHaveBeenCalledWith('/module/search')
  })
})

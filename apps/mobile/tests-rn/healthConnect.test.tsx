import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { AppState, Platform } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { HealthConnectRunner } from '../src/features/healthconnect/HealthConnectRunner'
import { HealthConnectCard, ImportedNote } from '../src/features/healthconnect/parts'
import HealthConnectScreen from '../app/(app)/module/health-connect'
import { rowOf } from '../tests/rows'

// What the person sees and can do in each state of the connection. The syncing itself is tested in tests/healthConnect.test.ts.
const mockHc = {
  status: jest.fn(), connect: jest.fn(), disconnect: jest.fn(), sync: jest.fn(), openSettings: jest.fn(), openStore: jest.fn(async () => {}), subscribe: jest.fn(() => () => {}),
}
const mockPush = jest.fn()
const mockConfirm = jest.fn()
let mockLocked: string[] = []
jest.mock('../src/features/healthconnect', () => ({ get healthConnect() { return mockHc } }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'u1' } } }) }))
jest.mock('../src/hooks/useSettings', () => ({ useSettings: () => ({ settings: { timezone: 'Asia/Kolkata' }, row: { user_id: 'u1' } }) }))
jest.mock('../src/features/security/SecurityProvider', () => ({ SecurityContext: require('react').createContext(null) }))
jest.mock('@lifetrack/core/moduleLocks', () => ({ ...jest.requireActual('@lifetrack/core/moduleLocks'), closedModules: () => mockLocked }))
jest.mock('../src/ui/confirm', () => ({ confirm: (...a: unknown[]) => mockConfirm(...a) }))
jest.mock('expo-router', () => ({ usePreventRemove: () => {}, useRouter: () => ({ push: mockPush, back: jest.fn(), canGoBack: () => true }), useSegments: () => [] }))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

const LAST = { at: '2026-12-20T12:30:00Z', counts: { steps: 3, sleep: 2, weight: 0, naps: 0 }, kept: [] as { date: string; field: string }[] }
const state = (over: object = {}) => mockHc.status.mockResolvedValue({ availability: 'available', connected: true, granted: ['steps', 'sleep', 'weight'], last: LAST, ...over })
const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const show = (ui: React.ReactElement) => render(<SafeAreaProvider initialMetrics={metrics}><ThemeProvider>{ui}</ThemeProvider></SafeAreaProvider>)
const press = async (name: string) => { await fireEvent.press(await screen.findByRole('button', { name })) }
const has = (name: string) => screen.queryByRole('button', { name }) !== null

const realOS = Platform.OS
let change: (s: string) => void = () => {}
jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, l) => { change = l as never; return { remove: () => {} } as never })
beforeEach(() => { Platform.OS = 'android'; mockLocked = []; jest.clearAllMocks(); mockHc.subscribe.mockReturnValue(() => {}); mockHc.sync.mockResolvedValue({ status: 'done', last: LAST }); state() })
afterEach(async () => { await cleanup(); Platform.OS = realOS })

describe('the Health Connect screen', () => {
  it('connects, imports straight away and says what came in', async () => {
    state({ connected: false, granted: [], last: null })
    mockHc.connect.mockResolvedValue(['steps'])
    await show(<HealthConnectScreen />)
    await screen.findByText('Not connected')
    expect([has('Sync now'), has('Disconnect')]).toEqual([false, false])
    await press('Connect')
    await screen.findByText('Synced. 3 days of steps and 2 nights.')
    expect(mockHc.connect).toHaveBeenCalledWith('u1')
    expect(mockHc.sync).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', tz: 'Asia/Kolkata' }), { force: true })
  })
  it('explains where to go when nothing was allowed', async () => {
    state({ connected: false, granted: [], last: null })
    mockHc.connect.mockResolvedValue([])
    await show(<HealthConnectScreen />)
    await press('Connect')
    await screen.findByText(/Nothing was allowed/)
    expect(mockHc.sync).not.toHaveBeenCalled()
    await press('Health Connect settings')
    expect(mockHc.openSettings).toHaveBeenCalled()
  })
  it('shows the last sync, what is allowed, the values that were kept, and syncs on demand', async () => {
    state({ granted: ['steps'], last: { ...LAST, kept: [{ date: '2026-12-19', field: 'weight' }] } })
    await show(<HealthConnectScreen />)
    await screen.findByText(/^Last sync .*3 days of steps and 2 nights\.$/)
    expect(screen.getAllByText('Not allowed')).toHaveLength(2)
    expect(has('Allow more')).toBe(true)
    screen.getByText('Your own values were kept')
    screen.getByText(/19.*: weight/)
    await press('Sync now')
    await screen.findByText(/^Synced\./)
  })
  it('says so when permission was taken back in Health Connect, and offers to ask again', async () => {
    state({ granted: [] })
    await show(<HealthConnectScreen />)
    await screen.findByText('Permission needed')
    expect([has('Allow access'), has('Sync now'), has('Disconnect')]).toEqual([true, false, true])
  })
  it('shows a failed sync in plain words', async () => {
    mockHc.sync.mockRejectedValue(Object.assign(new Error('x'), { code: 'RATE_LIMIT_EXCEEDED' }))
    await show(<HealthConnectScreen />)
    await press('Sync now')
    await screen.findByText(/busy with too many requests/)
  })
  it('asks before disconnecting', async () => {
    mockConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await show(<HealthConnectScreen />)
    await press('Disconnect')
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1))
    expect(mockHc.disconnect).not.toHaveBeenCalled()
    await press('Disconnect')
    await screen.findByText('Disconnected.')
    expect(mockHc.disconnect).toHaveBeenCalledWith('u1')
  })
  it('sends the person to Google Play when Health Connect is missing', async () => {
    state({ availability: 'install', connected: false, granted: [], last: null })
    await show(<HealthConnectScreen />)
    await press('Open Google Play')
    expect(mockHc.openStore).toHaveBeenCalled()
  })
  it('offers nothing while Sleep & Health is locked, on a phone without Health Connect, and on an iPhone', async () => {
    mockLocked = ['health']
    await show(<HealthConnectScreen />)
    await screen.findByText('Sleep & Health is locked')
    expect(has('Sync now')).toBe(false)
    await cleanup()
    mockLocked = []
    state({ availability: 'unsupported' })
    await show(<HealthConnectScreen />)
    await screen.findByText('Not available on this phone')
    await cleanup()
    Platform.OS = 'ios'
    await show(<HealthConnectScreen />)
    await screen.findByText('Not available on this phone')
  })
})

describe('the way in from Sleep & Health and Settings', () => {
  it('opens the screen, and shows the last sync', async () => {
    await show(<HealthConnectCard userId="u1" tz="Asia/Kolkata" />)
    await screen.findByText(/^Last sync/)
    await press('Manage Health Connect')
    expect(mockPush).toHaveBeenCalledWith('/module/health-connect')
  })
  it('is not there on an iPhone or a phone that cannot have Health Connect', async () => {
    state({ availability: 'unsupported' })
    await show(<HealthConnectCard userId="u1" tz="Asia/Kolkata" />)
    await waitFor(() => expect(mockHc.status).toHaveBeenCalled())
    expect(screen.queryByText('Health Connect')).toBeNull()
    await cleanup()
    Platform.OS = 'ios'
    mockHc.status.mockClear()
    await show(<HealthConnectCard userId="u1" tz="Asia/Kolkata" />)
    expect(mockHc.status).not.toHaveBeenCalled()
  })
  it('names the imported values of a day', async () => {
    await show(<ImportedNote log={rowOf('health_logs', { steps: 500, imported: { steps: 500 }, weight_kg: 70 })} />)
    screen.getByText('Steps from Health Connect')
  })
})

describe('the automatic import', () => {
  it('runs when the app opens and when it comes back to the front, and a failure stays quiet', async () => {
    mockHc.sync.mockRejectedValueOnce(new Error('offline'))
    await show(<HealthConnectRunner />)
    expect(mockHc.sync).toHaveBeenCalledTimes(1)
    await act(async () => { change('background') })
    expect(mockHc.sync).toHaveBeenCalledTimes(1)
    await act(async () => { change('active') })
    expect(mockHc.sync).toHaveBeenCalledTimes(2)
  })
  it('may no longer write once the app is locked or signed out', async () => {
    await show(<HealthConnectRunner />)
    const [account] = mockHc.sync.mock.calls[0]
    expect(account.active()).toBe('ok')
    await cleanup()
    expect(account.active()).not.toBe('ok')
  })
  it('does nothing while Sleep & Health is locked, or on an iPhone', async () => {
    mockLocked = ['health']
    await show(<HealthConnectRunner />)
    await cleanup()
    mockLocked = []
    Platform.OS = 'ios'
    await show(<HealthConnectRunner />)
    expect(mockHc.sync).not.toHaveBeenCalled()
  })
})

import { AppState, Platform } from 'react-native'

// The buttons of a quick-log reminder with no screen open. Android then runs only the entry file: nothing in app/ is loaded, because nothing is drawn.
const mockTasks = new Map<string, (body: unknown) => Promise<void>>()
const mockHeard: ((r: unknown) => void)[] = []
const mockRegister = jest.fn(async (_: string) => null)
const mockAnswer = jest.fn(async (_: unknown, logged: () => Promise<unknown>) => { await logged(); return 'logged' })
const mockAhead = jest.fn(async () => 0)
const mockWidget = jest.fn(async (_: unknown) => {})
const mockRefetch = jest.fn(async (_: string) => [])
jest.mock('expo-router/entry', () => ({}))
jest.mock('../app/_layout', () => { throw new Error('a background start does not load the screens') })
jest.mock('../src/features/widget/register', () => ({}))
jest.mock('../src/features/widget', () => ({ widget: { refresh: (o: unknown) => mockWidget(o) } }))
jest.mock('../src/data/client', () => ({ store: { refetch: (t: string) => mockRefetch(t) } }))
jest.mock('../src/features/quicklog/index', () => ({ quickLogs: { handleResponse: (r: unknown, l: () => Promise<unknown>) => mockAnswer(r, l), planAhead: () => mockAhead() } }))
jest.mock('expo-task-manager', () => ({ defineTask: (n: string, f: (body: unknown) => Promise<void>) => { mockTasks.set(n, f) } }))
jest.mock('expo-notifications', () => ({
  registerTaskAsync: (n: string) => mockRegister(n),
  addNotificationResponseReceivedListener: (f: (r: unknown) => void) => { mockHeard.push(f); return { remove: jest.fn() } },
}))

const TASK = 'lifetrack-quick-log-action'
const tap = { actionIdentifier: 'ql:water:250', notification: { request: { identifier: 'ql-1' } } }
const phone = Platform.OS
const state = AppState.currentState
beforeAll(() => { Platform.OS = 'android'; require('../index') })
beforeEach(() => { mockAnswer.mockClear(); mockAhead.mockClear() })
afterAll(() => { Platform.OS = phone; AppState.currentState = state })

it('the entry file alone defines and registers the task, and a tap is logged and shown on the widget', async () => {
  expect(mockRegister).toHaveBeenCalledWith(TASK)
  await mockTasks.get(TASK)!({ data: tap, error: null })
  expect(mockAnswer).toHaveBeenCalledWith(tap, expect.any(Function))
  expect(mockWidget).toHaveBeenCalledWith({ force: true })
  expect(mockAhead).toHaveBeenCalledTimes(1) // and the reminders of the days after are planned
})

it('other notifications do not count as an answer', async () => {
  await mockTasks.get(TASK)!({ data: { notification: {} }, error: null })
  expect(mockAnswer).not.toHaveBeenCalled()
})

it('with the app on the screen, also at the app lock, the listener takes the tap; in the background it leaves it to the task', () => {
  expect(mockHeard).toHaveLength(1)
  AppState.currentState = 'background'
  mockHeard[0]!(tap)
  expect(mockAnswer).not.toHaveBeenCalled()
  AppState.currentState = 'active'
  mockHeard[0]!(tap)
  expect(mockAnswer).toHaveBeenCalledTimes(1)
  expect(mockRefetch.mock.calls.flat()).toEqual(['water_logs', 'health_logs'])
})

import { useState } from 'react'
import { Text } from 'react-native'
import { router, Slot } from 'expo-router'
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library'
import AsyncStorage from '@react-native-async-storage/async-storage'

// The app's own layouts with the real router, and pages that break. Without the error page React Native ends the whole app for such a page.
jest.mock('../src/ui/TabBar', () => { const { Text: T } = require('react-native'); return { LifeTabBar: () => <T>the tabs</T> } })
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('../src/lib/supabase', () => ({ isConfigured: true, supabase: null, authService: null, db: {} }))
jest.mock('../src/lib/signOut', () => ({ signOutCleanly: jest.fn(async () => {}) }))
jest.mock('../src/lib/security', () => ({ security: null }))
jest.mock('../src/hooks/useSettings', () => ({ useSettings: () => ({ settings: null }) }))
const mockBroken = { runner: false }
jest.mock('../src/providers/RealtimeSync', () => ({ RealtimeSync: () => { if (mockBroken.runner) throw new Error('the runner broke'); return null } }))
jest.mock('../src/providers/ThemeSync', () => { const { Text: T } = require('react-native'); return { ThemeSync: () => <T>the part after it</T> } })
jest.mock('../src/features/notifications/Bootstrap', () => ({ NotificationsBootstrap: () => null }))
jest.mock('../src/features/quicklog/QuickLogSync', () => ({ QuickLogSync: () => null }))
jest.mock('../src/features/finance/RecurringRunner', () => ({ RecurringRunner: () => null }))
jest.mock('../src/features/healthconnect/HealthConnectRunner', () => ({ HealthConnectRunner: () => null }))
jest.mock('../src/features/smart/SmartUiHost', () => ({ SmartUiHost: () => null }))
jest.mock('../src/features/smart/SmartToast', () => ({ SmartToastHost: () => null }))
jest.mock('../src/features/quick/QuickActions', () => ({ QuickActionsProvider: ({ children }: any) => children }))
jest.mock('../src/features/appUpdate/AppUpdateProvider', () => ({ AppUpdateProvider: ({ children }: any) => children }))
jest.mock('../src/ui/SavedCopyNotice', () => ({ SavedCopyNotice: () => null, useNotice: () => false }))

const appLayout = require('../app/(app)/_layout')
const tabsLayout = require('../app/(app)/(tabs)/_layout')
const { ErrorBoundary } = require('../app/_layout')
const { ThemeProvider } = require('../src/providers/ThemeProvider')

const fault = { on: true }
const page = (name: string) => () => <Text>{name}</Text>
const Breaks = () => { if (fault.on) throw new Error('Cannot read property of undefined, ?token=abc'); return <Text>it works again</Text> }
/** A page that is fine until something on it is tapped. */
const BreaksLater = () => { const [n, setN] = useState(0); if (n) throw new Error('broke after a tap'); return <Text onPress={() => setN(1)}>tap me</Text> }
const Root = () => <ThemeProvider><Slot /></ThemeProvider>
const PAGES = {
  _layout: Root, '(app)/_layout': appLayout, '(app)/(tabs)/_layout': tabsLayout,
  '(app)/(tabs)/index': page('Home page'), '(app)/(tabs)/planner': Breaks, '(app)/(tabs)/habits': page('Habits page'), '(app)/(tabs)/finance': page('Finance page'), '(app)/(tabs)/more': page('More page'),
  '(app)/module/notes': Breaks, '(app)/module/jobs': BreaksLater,
}
const settle = () => act(async () => { await jest.advanceTimersByTimeAsync(100) })
const show = async (pages: object, initialUrl: string) => { await renderRouter(pages as any, { initialUrl }); await settle() }
const go = async (path: string) => { await act(async () => { router.navigate(path as never) }); await settle() }
/** What the phone has written down: the message and the page of each error. */
const kept = async () => JSON.parse((await AsyncStorage.getItem('lifetrack:errors')) ?? '[]').map((r: any) => [r.message, r.route])

beforeEach(async () => {
  fault.on = true
  mockBroken.runner = false
  jest.spyOn(console, 'error').mockImplementation(() => {}) // React writes every caught error there
  await AsyncStorage.clear()
})
afterEach(() => { jest.restoreAllMocks() })

test('a page that cannot be drawn says so and can be tried again; the way back stays', async () => {
  await show(PAGES, '/')
  await go('/module/notes')
  expect(screen.getByText('Something went wrong')).toBeTruthy()
  expect(screen.getByText('Cannot read property of undefined, ?token=[redacted]')).toBeTruthy()
  fault.on = false
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }))
  await settle()
  expect(screen.getByText('it works again')).toBeTruthy()
  fault.on = true
  await go('/module/jobs')
  await fireEvent.press(screen.getByText('tap me'))
  expect(screen.getByText('broke after a tap')).toBeTruthy()
  await fireEvent.press(screen.getByRole('button', { name: 'Go back' }))
  await settle()
  expect(screen.queryByText('broke after a tap')).toBeNull()
})

test('a tab that breaks leaves the bar and the other tabs as they are', async () => {
  await show(PAGES, '/planner')
  expect(screen.getByText('Something went wrong')).toBeTruthy()
  expect(screen.getByText('the tabs')).toBeTruthy()
  await go('/habits')
  expect(screen.getByText('Habits page')).toBeTruthy()
})

test('what broke is written down with the page it happened on, also when nobody can be asked for it now', async () => {
  const Named = () => { throw new Error('written down') }
  await show({ ...PAGES, '(app)/module/goals': Named }, '/module/goals')
  expect(await kept()).toEqual([['written down', '(app)/module/goals']])
})

test('a part beside the pages that breaks takes nothing with it', async () => {
  mockBroken.runner = true
  await show(PAGES, '/habits')
  expect(screen.getByText('Habits page')).toBeTruthy()
  expect(screen.getByText('the part after it')).toBeTruthy()
  expect((await kept())[0][0]).toBe('the runner broke')
})

test('what goes wrong around the pages has its own page', async () => {
  const Broken = () => { throw new Error('the layout itself') }
  await show({ _layout: { default: Broken, ErrorBoundary }, index: page('never') }, '/')
  expect(screen.getByText('Something went wrong')).toBeTruthy()
  expect(screen.getByText('the layout itself')).toBeTruthy()
})

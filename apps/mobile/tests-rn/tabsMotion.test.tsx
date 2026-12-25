import { StyleSheet, Text } from 'react-native'
import { router } from 'expo-router'
import { act, renderRouter, screen } from 'expo-router/testing-library'

// The real tabs with the real router. Asking for less motion while tabs are open left every page that was hidden at that moment blank on Android.
jest.useFakeTimers()
jest.mock('../src/ui/TabBar', () => ({ LifeTabBar: () => null }))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

const TabsLayout = require('../app/(app)/(tabs)/_layout').default
const { ThemeProvider } = require('../src/providers/ThemeProvider')
const { setMotionPreference } = require('../src/ui/motion')

const page = (name: string) => () => <Text>{name}</Text>
const Tabs = () => <ThemeProvider><TabsLayout /></ThemeProvider>

/**
 * The opacities of everything around the page. The one of the tab transition runs on Android's side, where a page keeps the last one it was given: when the
 * transition is taken away, a page that is hidden at that moment stays invisible for good. That cannot be seen here, but that the transition stays can.
 */
function opacitiesOf(name: string): number[] {
  const found: number[] = []
  for (let n: any = screen.getByText(name, { includeHiddenElements: true }); n; n = n.parent) {
    const own: any = typeof n.type === 'string' ? StyleSheet.flatten(n.props.style)?.opacity : undefined
    if (own != null) found.push(typeof own === 'number' ? own : own.__getValue())
  }
  return found
}
const open = async (path: string, name: string, wait = 1000) => {
  await act(async () => { router.navigate(path as never) })
  await act(async () => { await jest.advanceTimersByTimeAsync(wait) })
  const all = opacitiesOf(name)
  expect(all.length).toBeGreaterThan(0)
  expect(all.every((o) => o === 1)).toBe(true)
}

const choose = (reduce: boolean) => act(async () => { setMotionPreference(reduce) })
afterEach(() => choose(false))

test.each([[true, 'less motion'], [false, 'motion']])('a tab opened before still shows its page after a change of the setting (%s: %s)', async (reduce) => {
  await choose(!reduce)
  await renderRouter({
    '(app)/(tabs)/_layout': Tabs, '(app)/(tabs)/index': page('Home page'), '(app)/(tabs)/planner': page('Planner page'), '(app)/(tabs)/habits': page('Habits page'),
    '(app)/(tabs)/finance': page('Finance page'), '(app)/(tabs)/more': page('More page'),
  } as any, { initialUrl: '/' })
  await open('/planner', 'Planner page')
  await open('/habits', 'Habits page')
  await choose(reduce)
  await open('/planner', 'Planner page', reduce ? 20 : 1000) // less motion: at once
  await open('/', 'Home page')
  await open('/habits', 'Habits page')
})

import { act, cleanup, render, screen } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { Text } from 'react-native'
import { useEffect, useState } from 'react'
import { queryClient } from '../src/data/client'
import { HOME_TABLES } from '../src/data/savedCopy'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import { Accent, moduleForSegment } from '../src/ui/accent'
import { useTables } from '../src/hooks/useTables'
import Dashboard from '../app/(app)/(tabs)/index'

// What the phone downloads when the home tab opens (the measurement behind the startup fix): every table once, never twice,
// and a table the database does not have is asked for once, not on every screen that wants it.
const mockListed: string[] = []
let mockMissing = new Set<string>()
jest.mock('../src/lib/supabase', () => ({
  db: {
    list: async (t: string) => {
      mockListed.push(t)
      await new Promise((r) => setTimeout(r, 10))
      if (mockMissing.has(t)) throw Object.assign(new Error(`Could not find the table 'public.${t}'`), { code: 'PGRST205' })
      return []
    },
    rpc: async () => null, insert: async () => [], update: async () => [], upsert: async () => [], remove: async () => {}, removeMany: async () => {},
  },
  supabase: null,
  authService: null,
}))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), navigate: jest.fn() }), useSegments: () => [], useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: {}, loading: false, email: 'a@b.c', displayName: 'Ann' }) }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const wrap = (ui: React.ReactElement, segment = 'index') => (
  <SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}><Accent module={moduleForSegment(segment)}>{ui}</Accent></QueryClientProvider></ThemeProvider></SafeAreaProvider>
)
const count = (t: string) => mockListed.filter((x) => x === t).length

beforeEach(() => { mockListed.length = 0; mockMissing = new Set(); queryClient.clear() })
afterEach(async () => { await cleanup() })
afterAll(() => new Promise((done) => setTimeout(done, 600)))

describe('home tab startup', () => {
  it('downloads each table once', async () => {
    await render(wrap(<Dashboard />))
    await screen.findByText('Customize', {}, { timeout: 8000 })
    await act(async () => { await new Promise((r) => setTimeout(r, 300)) })
    const tables = [...new Set(mockListed)]
    expect(tables.length).toBeGreaterThanOrEqual(19) // the dashboard really does read about twenty tables
    for (const t of tables) expect(count(t)).toBe(1)
    expect([...HOME_TABLES].sort()).toEqual(tables.sort()) // exactly these are saved for the next start
  }, 20000)

  it('asks for a table the database lacks once, however many screens want it', async () => {
    mockMissing = new Set(['food_logs'])
    await render(wrap(<Dashboard />))
    await screen.findByText('Customize', {}, { timeout: 8000 })
    await act(async () => { await new Promise((r) => setTimeout(r, 300)) })
    await cleanup(); queryClient.clear() // leave the screen, come back (as a tab switch would)
    mockListed.length = 0
    await render(wrap(<Dashboard />))
    await screen.findByText('Customize', {}, { timeout: 8000 })
    await act(async () => { await new Promise((r) => setTimeout(r, 300)) })
    expect(count('food_logs')).toBe(0) // remembered as missing: no request at all this time
    expect(count('tasks')).toBe(1)
  }, 20000)
})

describe('useTables', () => {
  it('keeps the same data object while no table changed, so memoised work on it is not repeated on every render', async () => {
    const seen: unknown[] = []
    let rerender: () => void = () => {}
    function Probe() {
      const { data, loading } = useTables('tasks', 'goals')
      const [, bump] = useState(0)
      rerender = () => bump((n) => n + 1)
      seen.push(data)
      return <Text>{loading ? 'loading' : 'ready'}</Text>
    }
    await render(wrap(<Probe />))
    await screen.findByText('ready')
    await act(async () => { await new Promise((r) => setTimeout(r, 100)) })
    const settled = seen.length
    for (let i = 0; i < 3; i++) await act(async () => { rerender() }) // renders for reasons that have nothing to do with the tables
    expect(seen.length).toBeGreaterThanOrEqual(settled + 3)
    expect(new Set(seen.slice(settled - 1)).size).toBe(1)
  })
})

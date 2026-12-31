// Leaving a page whose forms are part of the page itself (health, notes, settings), with the real router and the real screens: Back asks once while something
// is not saved. And what else brings such a form in: a tap on a day in the history, on an entry below the journal.
import { Alert, Text } from 'react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { Stack, router } from 'expo-router'
import { act, cleanup, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library'
import { SafeAreaProvider } from 'react-native-safe-area-context'

jest.mock('../src/lib/supabase', () => require('@lifetrack/data/testing/tableServer'))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))
jest.mock('../src/hooks/useToday', () => ({ useToday: () => '2026-12-24' }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'u1' } }, email: 'a@example.com', displayName: 'Ann' }) }))
jest.mock('../src/features/smart/ProfileCompletionCard', () => ({ ProfileCompletionCard: () => null }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

import { fill, resetServer, server } from '@lifetrack/data/testing/tableServer'
import Health from '../app/(app)/module/health'
import Notes from '../app/(app)/module/notes'
import Settings from '../app/(app)/module/settings'
import { queryClient } from '../src/data/client'
import { SmartToastHost, resetSmartToasts } from '../src/features/smart/SmartToast'
import { ThemeProvider } from '../src/providers/ThemeProvider'

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const wrapper = ({ children }: { children: React.ReactNode }) => <SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}>{children}<SmartToastHost /></QueryClientProvider></ThemeProvider></SafeAreaProvider>
const T8 = { timeout: 8000 }
const path = () => (screen as unknown as { getPathname(): string }).getPathname()
const back = () => act(async () => { router.back() })
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text)
const value = (label: string) => screen.getByLabelText(label).props.value
const tab = (name: string) => fireEvent.press(screen.getByRole('tab', { name }))

let alert: jest.SpyInstance
const answer = (label: string) => act(async () => { alert.mock.lastCall![2]!.find((b: { text: string }) => b.text === label).onPress() })
async function start(page: string, tables: Record<string, object[]> = {}) {
  fill({ user_settings: [{}], ...tables })
  await renderRouter({ _layout: () => <Stack screenOptions={{ headerShown: false }} />, index: () => <Text>the page before</Text>, health: Health, notes: Notes, settings: Settings } as never, { wrapper })
  await act(async () => { router.push(`/${page}` as never) })
}
beforeEach(() => { alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {}); resetSmartToasts() })
afterEach(async () => { await cleanup(); queryClient.clear(); resetServer(); alert.mockRestore() })

const PAGES: [string, string, string, () => Promise<unknown>][] = [
  ['the health log', 'health', 'Steps', async () => {}],
  ['the journal', 'notes', 'Reflection', () => tab('Journal')],
  ['the preferences', 'settings', 'Water goal (ml)', async () => {}],
  ['the focus settings', 'settings', 'Short break (min)', async () => {}],
]
it.each(PAGES)('%s: Back leaves at once when nothing is typed, and asks before what is typed is lost', async (_what, page, field, first) => {
  await start(page)
  await screen.findByText(page === 'settings' ? 'Settings' : page === 'notes' ? 'Journal' : 'Insights', {}, T8)
  await first()
  await screen.findByLabelText(field, {}, T8)
  await back()
  expect([path(), alert.mock.calls.length]).toEqual(['/', 0])
  await act(async () => { router.push(`/${page}` as never) })
  await first()
  await screen.findByLabelText(field, {}, T8)
  await type(field, '7')
  await back()
  expect([path(), alert.mock.lastCall![0]]).toEqual([`/${page}`, 'Discard your changes?'])
  await answer('Keep editing')
  expect([path(), value(field)]).toEqual([`/${page}`, '7'])
  await back()
  await answer('Discard')
  expect([path(), alert.mock.calls.length]).toEqual(['/', 2])
}, 60000)

it('health: a saved log says so, and then Back asks nothing', async () => {
  await start('health')
  await screen.findByLabelText('Steps', {}, T8)
  await type('Steps', '4000')
  await fireEvent.press(screen.getByRole('button', { name: 'Save log' }))
  await screen.findByText('Health log saved')
  await waitFor(() => expect(server.rows.health_logs).toHaveLength(1))
  await back()
  expect([path(), alert.mock.calls.length]).toEqual(['/', 0])
}, 60000)

it('settings: saved preferences say so', async () => {
  await start('settings')
  await screen.findByLabelText('Water goal (ml)', {}, T8)
  await type('Water goal (ml)', '3300')
  await fireEvent.press(screen.getByRole('button', { name: 'Save preferences' }))
  await screen.findByText('Preferences saved')
  expect(server.rows.user_settings![0]).toMatchObject({ water_goal_ml: 3300 })
}, 60000)

it('the journal: an entry below opens on its day', async () => {
  await start('notes', { journal_entries: [{ entry_date: '2026-12-20', mood: 4, content: 'A calm day', wins: '' }] })
  await screen.findByText('Journal', {}, T8)
  await tab('Journal')
  await fireEvent.press((await screen.findAllByText('A calm day', {}, T8))[0]!)
  await screen.findByText('How was Sunday?')
  expect(value('Reflection')).toBe('A calm day')
}, 60000)

// The phone's journal and settings cards with the real store: text that has been typed stays when the stored record changes, a save sends only what was
// changed, and a day's entry is never deleted without asking.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { Alert } from 'react-native'

const mockServer: { rows: Record<string, any[]>; sent: [string, any][]; hold: Promise<void> | null; during: (() => void) | null } = { rows: {}, sent: [], hold: null, during: null }
const mockDay: Record<string, string> = { journal_entries: 'entry_date' }
jest.mock('../src/lib/supabase', () => ({
  supabase: null,
  db: {
    list: async (t: string) => { await mockServer.hold; return (mockServer.rows[t] ?? []).map((r) => ({ ...r })) },
    upsert: async (t: string, rows: any[]) => {
      mockServer.sent.push([t, rows[0]])
      mockServer.during?.()
      const all = (mockServer.rows[t] ??= [])
      const key = mockDay[t]
      let row = key ? all.find((r) => r[key] === rows[0][key]) : all[0]
      if (!row) all.push(row = { id: 'new', content: '', wins: '', mood: null })
      return [{ ...Object.assign(row, rows[0], { updated_at: new Date().toISOString() }) }]
    },
    remove: async (t: string, id: string) => { mockServer.sent.push([t, 'removed']); mockServer.rows[t] = mockServer.rows[t].filter((r) => r.id !== id) },
  },
}))
jest.mock('../src/lib/signOut', () => ({ signOutHere: jest.fn(), signOut: jest.fn() }))
jest.mock('../src/providers/AuthProvider', () => ({ useAuth: () => ({ email: 'you@example.com', displayName: 'You' }) }))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn(), error: jest.fn() } }))

import { SafeAreaProvider } from 'react-native-safe-area-context'
import { queryClient, store } from '../src/data/client'
import { Journal } from '../src/features/notes/Journal'
import { FocusSection, PreferencesSection, ScoreWeightsSection } from '../src/features/settings/parts'
import { ThemeProvider } from '../src/providers/ThemeProvider'

const TODAY = '2026-12-24'
const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const wrapper = ({ children }: any) => <SafeAreaProvider initialMetrics={metrics}><QueryClientProvider client={queryClient}><ThemeProvider>{children}</ThemeProvider></QueryClientProvider></SafeAreaProvider>
const entry = (over: object = {}) => ({ id: 'j1', user_id: 'u1', entry_date: TODAY, mood: 3, content: 'Morning', wins: '', updated_at: '2026-12-24T01:00:00Z', ...over })
const elsewhere = (table: string, patch: object) => Object.assign(mockServer.rows[table][0], patch, { updated_at: '2026-12-24T08:00:00Z' })
const heard = (table: string) => act(async () => { await store.refetch(table) })
const shown = (label: string) => screen.getByLabelText(label).props.value
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text)
const saved = () => mockServer.sent.filter(([, row]) => row !== 'removed').map(([, row]) => row)
const answer = (button: 'cancel' | 'destructive') => jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.find((b) => b.style === button)?.onPress?.())

beforeEach(() => Object.assign(mockServer, { rows: {}, sent: [], hold: null, during: null }))
afterEach(async () => { await cleanup(); queryClient.clear(); jest.restoreAllMocks() })

describe('journal', () => {
  const open = async (...rows: object[]) => { mockServer.rows.journal_entries = rows; await render(<Journal date={TODAY} />, { wrapper }); await screen.findByLabelText('Reflection') }

  it('typed text stays when the entry changes on another device, and a save sends only that text', async () => {
    await open(entry())
    await type('Reflection', 'Morning and evening')
    elsewhere('journal_entries', { mood: 5, wins: 'Shipped it' })
    await heard('journal_entries')
    await waitFor(() => expect(shown('Wins')).toBe('Shipped it'))
    expect(shown('Reflection')).toBe('Morning and evening')
    await fireEvent.press(screen.getByText('Save entry'))
    await screen.findByText('Saved')
    expect(saved()).toEqual([{ entry_date: TODAY, content: 'Morning and evening' }])
    expect(mockServer.rows.journal_entries[0]).toMatchObject({ mood: 5, wins: 'Shipped it' })
  })
  it('a mood does not put back or empty a text this phone has not heard of', async () => {
    await open(entry())
    elsewhere('journal_entries', { content: 'A long text from the web' })
    await fireEvent.press(screen.getByText('Good'))
    await fireEvent.press(screen.getByText('Save entry'))
    await waitFor(() => expect(saved()).toEqual([{ entry_date: TODAY, mood: 4 }]))
    expect(mockServer.rows.journal_entries[0].content).toBe('A long text from the web')
  })
  it('the first save of a day does not empty an entry written elsewhere meanwhile', async () => {
    await open()
    mockServer.rows.journal_entries = [entry({ content: 'Written on the web' })]
    await fireEvent.press(screen.getByText('Good'))
    await fireEvent.press(screen.getByText('Save entry'))
    await waitFor(() => expect(mockServer.rows.journal_entries[0].mood).toBe(4))
    expect(mockServer.rows.journal_entries[0].content).toBe('Written on the web')
  })
  it('what is typed while a save is running stays, unsaved', async () => {
    await open(entry())
    await type('Reflection', 'First')
    mockServer.during = () => screen.getByLabelText('Reflection').props.onChangeText('First and second')
    await fireEvent.press(screen.getByText('Save entry'))
    await waitFor(() => expect(mockServer.rows.journal_entries[0].content).toBe('First'))
    await screen.findByText('Unsaved changes')
    expect(shown('Reflection')).toBe('First and second')
  })
  it('there is nothing to type in until the journal has loaded', async () => {
    let release = () => {}
    mockServer.hold = new Promise((r) => { release = r })
    mockServer.rows.journal_entries = [entry()]
    await render(<Journal date={TODAY} />, { wrapper })
    expect(screen.queryByLabelText('Reflection')).toBeNull()
    await act(async () => { release() })
    await screen.findByLabelText('Reflection')
    await waitFor(() => expect(shown('Reflection')).toBe('Morning'))
  })
  it('Delete asks first', async () => {
    await open(entry())
    const ask = answer('cancel')
    await fireEvent.press(screen.getByText('Delete'))
    expect(ask).toHaveBeenCalledWith('Delete this journal entry?', expect.stringContaining('24 Dec'), expect.anything(), expect.anything())
    expect(mockServer.rows.journal_entries).toHaveLength(1)
    answer('destructive')
    await fireEvent.press(screen.getByText('Delete'))
    await waitFor(() => expect(mockServer.rows.journal_entries).toHaveLength(0))
  })
})

describe('settings cards', () => {
  const open = async (Card: () => React.ReactElement, field: string, row: object) => {
    mockServer.rows.user_settings = [{ id: 's1', user_id: 'u1', updated_at: '2026-12-24T01:00:00Z', ...row }]
    await render(<Card />, { wrapper })
    await screen.findByLabelText(field)
  }
  const other = async (patch: object) => { elsewhere('user_settings', patch); await heard('user_settings') }

  it('a typed goal stays when another setting is saved, and saving it leaves the form clean', async () => {
    await open(PreferencesSection, 'Water goal (ml)', { water_goal_ml: 2500, steps_goal: 8000 })
    await waitFor(() => expect(shown('Daily steps goal')).toBe('8000'))
    await type('Water goal (ml)', '3000')
    await type('Sleep goal (hours)', '7')
    await other({ theme: 'dark', steps_goal: 9000 })
    await waitFor(() => expect(shown('Daily steps goal')).toBe('9000'))
    expect([shown('Water goal (ml)'), shown('Sleep goal (hours)')]).toEqual(['3000', '7'])
    await fireEvent.press(screen.getByText('Save preferences'))
    await waitFor(() => expect(mockServer.rows.user_settings[0].water_goal_ml).toBe(3000))
    expect(mockServer.rows.user_settings[0]).toMatchObject({ steps_goal: 9000, habit_prefs: { sleep_goal_minutes: 420 } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save preferences' }).props.accessibilityState?.disabled).toBe(true))
  })
  it('typed score weights and break lengths stay too', async () => {
    await open(ScoreWeightsSection, 'Learning — 25% of the total', { score_weights: { learning: 25, career: 25, fitness: 20, habits: 15, health: 15 } })
    await type('Learning — 25% of the total', '50')
    await other({ theme: 'dark' })
    expect(screen.getByDisplayValue('50')).toBeTruthy()
    await cleanup(); queryClient.clear()
    await open(FocusSection, 'Short break (min)', { focus_prefs: { short_break: 5, long_break: 15, long_every: 4 } })
    await type('Short break (min)', '8')
    await other({ focus_prefs: { short_break: 5, long_break: 20, long_every: 4 } })
    await waitFor(() => expect(shown('Long break (min)')).toBe('20'))
    expect(shown('Short break (min)')).toBe('8')
  })
})

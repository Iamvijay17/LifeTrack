import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { queryClient } from '../src/data/client'
import { connection } from '../src/data/connection'
import { tableKey } from '../src/data/queryStore'
import { sync } from '../src/data/syncDevice'
import { ThemeProvider } from '../src/providers/ThemeProvider'
import Health from '../app/(app)/module/health'

// A change to the day's saved log (water added, another device) must not wipe what is being typed.
const mockNet = { down: false }
jest.mock('../src/lib/supabase', () => {
  const answer = <T,>(value: T) => async () => { if (mockNet.down) throw new TypeError('Network request failed'); return value }
  return {
    db: { list: async () => [], rpc: jest.fn(async () => null), get: answer(null), find: answer([]), insert: async () => [], update: async () => [], upsert: answer([]), remove: answer(undefined), removeMany: async () => {} },
    supabase: null,
    authService: null,
  }
})
jest.mock('expo-router', () => ({ usePreventRemove: () => {}, useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }), useSegments: () => [], useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

const { todayStr } = require('@lifetrack/utils')
const row = (over: object) => ({ id: 'h1', log_date: todayStr('Asia/Kolkata'), bedtime: null, wake_time: null, sleep_minutes: null, water_ml: 250, steps: 100, energy_level: null, weight_kg: null, notes: '', updated_at: '1', ...over })
const change = async (over: object) => { await act(async () => { queryClient.setQueryData(tableKey('health_logs'), [row(over)]) }) }
// react-query tells the screen on a later tick, so wait for the new value rather than reading straight away
const shows = (label: string, value: string) => waitFor(() => expect(screen.getByLabelText(label).props.value).toBe(value))
const metrics = { frame: { x: 0, y: 0, width: 390, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const show = () => render(<SafeAreaProvider initialMetrics={metrics}><QueryClientProvider client={queryClient}><ThemeProvider><Health /></ThemeProvider></QueryClientProvider></SafeAreaProvider>)
afterEach(() => queryClient.clear())

it('the daily log keeps typed text and updates the untouched fields', async () => {
  await show()
  await screen.findByLabelText('Steps', {}, { timeout: 8000 })
  await change({})
  await shows('Water (ml)', '250')
  await fireEvent.changeText(screen.getByLabelText('Steps'), '4000')
  await change({ water_ml: 500, updated_at: '2' })
  await shows('Water (ml)', '500')
  expect(screen.getByLabelText('Steps').props.value).toBe('4000')
}, 30000)

it('the check-in keeps an unsaved rating', async () => {
  await show()
  await fireEvent.press(await screen.findByRole('button', { name: 'Mood' }, { timeout: 8000 }))
  await change({ notes: 'first' })
  await shows('Notes', 'first')
  await fireEvent.press(screen.getByRole('button', { name: 'Calm' }))
  await change({ notes: 'from the web', updated_at: '2' })
  await shows('Notes', 'from the web')
  expect(screen.getByRole('button', { name: 'Calm' })).toBeSelected()
}, 30000)

it('water in the daily log never goes below the logged drinks', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await show()
  await screen.findByLabelText('Steps', {}, { timeout: 8000 })
  await change({})
  await act(async () => { queryClient.setQueryData(tableKey('water_logs'), [{ id: 'w1', log_date: row({}).log_date, amount_ml: 750, log_time: null }]) })
  await shows('Water (ml)', '750')
  await fireEvent.changeText(screen.getByLabelText('Water (ml)'), '100')
  await fireEvent.press(screen.getByRole('button', { name: 'Update log' }))
  await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not save', expect.stringMatching(/750 ml.*Water tab/)))
  alert.mockRestore()
}, 30000)

it('a typed amount of water can be added from the keyboard', async () => {
  // On a small screen the keyboard covered the Add button, and its own key did nothing.
  const { db } = require('../src/lib/supabase')
  const rpc = db.rpc as jest.Mock
  const entry = { id: 'w9', log_date: row({}).log_date, amount_ml: 330, log_time: null }
  rpc.mockImplementation(async (name: string) => (name === 'log_water' ? { entry, health: row({ water_ml: 330 }) } : null))
  await show()
  await fireEvent.press(await screen.findByRole('button', { name: 'Log water' }, { timeout: 8000 }))
  const amount = await screen.findByLabelText('Custom amount (ml)')
  await fireEvent(amount, 'submitEditing') // nothing typed yet: nothing to add
  await fireEvent.changeText(amount, '330')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled())
  await fireEvent(amount, 'submitEditing')
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('log_water', expect.objectContaining({ p_ml: 330 })))
  await waitFor(() => expect(screen.getByLabelText('Custom amount (ml)').props.value).toBe(''))
  expect(rpc.mock.calls.filter(([name]: any) => name === 'log_water')).toHaveLength(1)
}, 30000)

it('without a connection a day log can be deleted, and the day keeps the water of its drinks', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.find((b) => b.text === 'Delete')?.onPress?.())
  sync.setOwner('u1')
  sync.setAccess(true)
  await show()
  await screen.findByLabelText('Steps', {}, { timeout: 8000 })
  await act(async () => { queryClient.setQueryData(tableKey('water_logs'), [{ id: 'w1', log_date: row({}).log_date, amount_ml: 750, log_time: null }]) })
  await shows('Water (ml)', '750') // the screen knows the drinks before Delete is pressed
  await change({ water_ml: 900, notes: 'x' })
  await shows('Notes', 'x')
  mockNet.down = true
  await fireEvent.press(screen.getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(sync.getStatus().waiting).toBe(2))
  await shows('Notes', '')
  await shows('Water (ml)', '750')
  expect(sync.entries()).toMatchObject([{ kind: 'remove', rowId: 'h1' }, { kind: 'upsert', rows: [{ water_ml: 750 }] }])
  expect(alert.mock.calls.map(([title]) => title)).toEqual([expect.stringMatching(/^Delete the log for/)]) // and not "Could not save"
  alert.mockRestore()
  mockNet.down = false
  await act(async () => { await sync.wipe('u1'); sync.setOwner(null); connection.reached() })
}, 30000)

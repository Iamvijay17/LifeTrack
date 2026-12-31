// Set types and supersets on the phone: the real forms, store and rest timer, and a server that keeps what it is sent.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'

const mockServer: { rows: Record<string, any[]>; sent: [string, any][]; migrated: boolean } = { rows: {}, sent: [], migrated: true }
jest.mock('../src/lib/supabase', () => ({
  supabase: null,
  authService: null,
  db: {
    list: async (t: string) => (mockServer.rows[t] ?? []).map((r) => ({ ...r })),
    insert: async (t: string, rows: any[]) => {
      const unknown = !mockServer.migrated && t === 'exercise_logs' && ['set_type', 'superset'].find((c) => rows.some((r) => c in r))
      if (unknown) throw { code: 'PGRST204', message: `Could not find the '${unknown}' column of '${t}' in the schema cache` }
      mockServer.sent.push([t, rows])
      return rows.map((r, i) => ({ id: `${t}-${i}`, ...r }))
    },
    update: async (t: string, id: string, patch: any) => { mockServer.sent.push([t, patch]); return { id, ...patch } },
    rpc: async (fn: string, a: any) => { mockServer.sent.push([fn, a.p_sets]); return a.p_sets.map((s: any, i: number) => ({ id: `s${i}`, workout_id: a.p_workout, ...s })) },
    remove: async (t: string, id: string) => { mockServer.sent.push([`remove ${t}`, id]) },
    removeMany: async () => {},
    upsert: async () => [],
  },
}))
jest.mock('../src/lib/haptics', () => ({ haptics: { success: jest.fn(), tap: jest.fn(), warning: jest.fn() } }))
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('expo-notifications', () => ({ getPermissionsAsync: async () => ({ granted: false }) }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }), useLocalSearchParams: () => ({}), useSegments: () => [], useFocusEffect: () => {} }))

const { RoutineForm, WorkoutForm } = require('../src/features/fitness/forms')
const { restTimer } = require('../src/features/fitness/useRestTimer')
const { ThemeProvider } = require('../src/providers/ThemeProvider')
const { queryClient } = require('../src/data/client')
const Fitness = require('../app/(app)/module/fitness').default

const TODAY = '2026-11-02'
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }
const wrap = (ui: any) => render(<SafeAreaProvider initialMetrics={metrics}><ThemeProvider><QueryClientProvider client={queryClient}>{ui}</QueryClientProvider></ThemeProvider></SafeAreaProvider>)
const routine: any = { id: 'r1', name: 'Push day', notes: '', archived_at: null, exercises: [{ name: 'Bench', sets: 3, reps: 8, weight_kg: 60 }, { name: 'Row', sets: 2, reps: 10, weight_kg: 40 }, { name: 'Curl', sets: 1, reps: 12, weight_kg: 10 }] }
const paired = { ...routine, exercises: routine.exercises.map((e: any, i: number) => (i < 2 ? { ...e, superset: 1 } : e)) }
const at = '2026-11-02T10:00:00Z'
const workout = { id: 'w1', name: 'Push', kind: 'strength', status: 'completed', workout_date: TODAY, routine_id: null, notes: '', duration_minutes: 50, created_at: at }
const L = (exercise_name: string, order_index: number, set_number: number, reps: number, weight_kg: string, o: object = {}) => ({ id: `${order_index}-${set_number}`, workout_id: 'w1', exercise_name, order_index, set_number, reps, weight_kg, set_type: 'normal', superset: null, created_at: at, ...o })
/** Bench: a warm-up that would be the record, a working set, a drop set; in a superset with Row. Then Curl to failure. */
const stored = [
  L('Bench', 0, 1, 15, '100', { set_type: 'warmup', superset: 1 }), L('Bench', 0, 2, 10, '60', { superset: 1 }), L('Bench', 0, 3, 8, '40', { set_type: 'drop', superset: 1 }),
  L('Row', 1, 1, 10, '40', { superset: 1 }), L('Curl', 2, 1, 12, '10', { set_type: 'failure' }),
]

const onClose = jest.fn()
const form = (props: any = {}) => wrap(<WorkoutForm visible workout={null} sets={[]} routines={[props.from ?? routine]} library={[]} date={TODAY} routineId="r1" onClose={onClose} {...props} />)
/** Everything drawn for exercise `n`, counted from 1. */
const card = (n: number) => within(screen.getAllByTestId('exercise')[n - 1])
const names = () => screen.getAllByLabelText('Name').map((x) => x.props.value).slice(-screen.getAllByTestId('exercise').length)
const tap = (label: string | RegExp, on: any = screen) => fireEvent.press(on.getByLabelText(label))
const mark = async (n: number, set: string, item: string) => { await tap(set, card(n)); await fireEvent.press(screen.getByLabelText(item)) }
const join = async (n: number, item: string) => {
  await tap(`Superset: join exercise ${n} with…`)
  await fireEvent.press(screen.getByText(item))
  await act(async () => { await new Promise((r) => setTimeout(r, 450)) }) // a sheet's action runs once the sheet is gone
}
const tick = (n: number, set: string) => tap(`${set} done`, card(n))
const save = async (button = 'Log workout') => { await fireEvent.press(screen.getByRole('button', { name: button })); await waitFor(() => expect(onClose).toHaveBeenCalled()) }
const sent = (what: string) => mockServer.sent.filter(([t]) => t === what).at(-1)?.[1]
const resting = () => !!restTimer.get().rest

beforeEach(() => { Object.assign(mockServer, { rows: {}, sent: [], migrated: true }); onClose.mockClear() })
afterEach(async () => { await act(async () => { restTimer.skip() }); await cleanup(); queryClient.clear(); jest.restoreAllMocks() })
afterAll(() => new Promise((done) => setTimeout(done, 1200)))

describe('set types', () => {
  it('a set is marked from its number; warm-ups are numbered apart and the types are saved', async () => {
    await form()
    await mark(1, 'Set 1, normal', 'Warm-up')
    expect(within(card(1).getByLabelText('Warm-up 1')).getByText('W')).toBeTruthy()
    expect(card(1).getByLabelText('Warm-up 1 reps').props.value).toBe('8')
    expect(card(1).getByLabelText('Set 1 reps')).toBeTruthy() // the first set that counts
    await mark(1, 'Set 2, normal', 'Drop set')
    await tap('Set 2, drop set', card(1))
    expect(screen.getByLabelText('Drop set').props.accessibilityState).toMatchObject({ selected: true })
    await fireEvent.press(screen.getByLabelText('Drop set'))
    await save()
    expect(sent('exercise_logs').map((s: any) => [s.exercise_name, s.set_number, s.set_type])).toEqual([['Bench', 1, 'warmup'], ['Bench', 2, 'normal'], ['Bench', 3, 'drop'], ['Row', 1, 'normal'], ['Row', 2, 'normal'], ['Curl', 1, 'normal']])
  })
  it('a set is removed from its menu; a new set is a normal one', async () => {
    await form()
    await mark(1, 'Set 3, normal', 'To failure')
    await mark(1, 'Set 1, normal', 'Remove set')
    await fireEvent.press(card(1).getByText('＋ Set'))
    expect(card(1).getByLabelText('Set 2, to failure')).toBeTruthy()
    expect(card(1).getByLabelText('Set 3, normal')).toBeTruthy()
    await save()
    expect(sent('exercise_logs').slice(0, 3).map((s: any) => s.set_type)).toEqual(['normal', 'failure', 'normal'])
  })
  it('editing shows what was saved and keeps it, with a button to remove a set and no ticks', async () => {
    await form({ workout, sets: stored, routineId: null })
    expect(card(1).getByLabelText('Warm-up 1')).toBeTruthy()
    expect(within(screen.getByTestId('superset')).getAllByTestId('exercise')).toHaveLength(2)
    expect(screen.queryAllByLabelText(/done$/)).toEqual([])
    await tap('Remove Set 2', card(1))
    await save('Save changes')
    expect(sent('replace_exercise_logs').map((s: any) => [s.exercise_name, s.set_type, s.superset])).toEqual([['Bench', 'warmup', 1], ['Bench', 'normal', 1], ['Row', 'normal', 1], ['Curl', 'failure', null]])
  })
  it('before migration 0043 a workout without marks is saved; with one, the message comes and the form keeps everything', async () => {
    mockServer.migrated = false
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    await form()
    await mark(1, 'Set 1, normal', 'Warm-up')
    await fireEvent.press(screen.getByRole('button', { name: 'Log workout' }))
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Could not save', expect.stringMatching(/run supabase\/migrations\/0043_set_types_supersets\.sql.*set every set to Normal/)))
    expect(onClose).not.toHaveBeenCalled()
    expect(sent('remove workouts')).toBe(sent('workouts')[0].id) // no workout is left without its sets
    await mark(1, 'Warm-up 1', 'Normal')
    await save()
    expect(sent('exercise_logs')).toHaveLength(6)
    expect(sent('exercise_logs').some((s: any) => 'set_type' in s || 'superset' in s)).toBe(false)
  })
})

describe('supersets in a workout', () => {
  it('joining brings the other exercise next to this one with what was typed, and Split undoes it', async () => {
    await form()
    await fireEvent.changeText(card(3).getByLabelText('Set 1 reps'), '15')
    await join(1, '3. Curl')
    expect(names()).toEqual(['Bench', 'Curl', 'Row'])
    expect(within(screen.getByTestId('superset')).getAllByTestId('exercise')).toHaveLength(2)
    expect(card(2).getByLabelText('Set 1 reps').props.value).toBe('15')
    expect(screen.queryByLabelText('Superset: join exercise 1 with…')).toBeNull() // inside a group there is only Split
    await join(3, '1. Bench') // a third one, from its own card
    expect(within(screen.getByTestId('superset')).getAllByTestId('exercise')).toHaveLength(3)
    await tap('Split superset')
    expect(screen.queryByTestId('superset')).toBeNull()
    await join(2, '3. Row')
    await save()
    expect(sent('exercise_logs').map((s: any) => [s.exercise_name, s.order_index, s.superset])).toEqual([['Bench', 0, null], ['Bench', 0, null], ['Bench', 0, null], ['Curl', 1, 1], ['Row', 2, 1], ['Row', 2, 1]])
    expect(sent('exercise_logs')[3].reps).toBe(15)
  })
  it('is not offered for a single exercise, and one left alone in its group is no superset any more', async () => {
    await form({ from: { ...paired, exercises: paired.exercises.slice(0, 2) } })
    expect(screen.getByTestId('superset')).toBeTruthy() // it came with the routine
    const ask = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => { buttons!.find((b) => b.text === 'Remove')!.onPress!() })
    await fireEvent.press(card(2).getByText('Remove'))
    ask.mockRestore()
    expect(screen.queryByTestId('superset')).toBeNull()
    expect(screen.queryByLabelText(/^Superset/)).toBeNull()
    await save()
    expect(sent('exercise_logs').some((s: any) => 'superset' in s)).toBe(false)
  })
})

describe('the tick that starts the rest', () => {
  it('in a superset only after the last exercise of the round, and never before a drop set', async () => {
    await form({ from: paired })
    await mark(1, 'Set 3, normal', 'Drop set')
    await tick(1, 'Set 1')
    expect(resting()).toBe(false)
    await tick(2, 'Set 1')
    expect(resting()).toBe(true)
    await tick(1, 'Set 2') // the rest was cut short: the next round has begun
    expect(resting()).toBe(false)
    await tick(1, 'Set 3')
    expect(resting()).toBe(false)
    await tick(2, 'Set 2')
    expect(resting()).toBe(true)
    await save()
    expect(resting()).toBe(true) // Curl is left to do
  })
  it('is not saved, taking it away leaves the rest alone, and a rest after the very last set ends with the workout', async () => {
    await form({ from: { ...routine, exercises: routine.exercises.slice(2) } })
    await tick(1, 'Set 1')
    expect(card(1).getByLabelText('Set 1 done').props.accessibilityState).toMatchObject({ checked: true })
    await tick(1, 'Set 1')
    expect(resting()).toBe(true)
    await tick(1, 'Set 1')
    await save()
    expect(Object.keys(sent('exercise_logs')[0]).sort()).toEqual(['exercise_id', 'exercise_name', 'order_index', 'reps', 'set_number', 'weight_kg', 'workout_id'])
    expect(resting()).toBe(false)
  })
})

describe('routines and history', () => {
  it('a superset is made in the routine form and saved; a routine without one is saved as before', async () => {
    await wrap(<RoutineForm visible routine={routine} library={[]} onClose={onClose} />)
    await join(1, '2. Row')
    await save('Save changes')
    expect(sent('routines')).toEqual({ exercises: paired.exercises })
    await tap('Split superset')
    await fireEvent.changeText(screen.getAllByLabelText('Reps')[0], '6')
    await save('Save changes')
    await waitFor(() => expect(sent('routines')).toEqual({ exercises: [{ ...routine.exercises[0], reps: 6 }, ...routine.exercises.slice(1)] }))
  })
  it('the lists show the groups and types, and leave warm-ups out of every number', async () => {
    mockServer.rows = { workouts: [workout], exercise_logs: stored, routines: [paired] }
    await wrap(<Fitness />)
    await fireEvent.press(await screen.findByText('Routines', {}, { timeout: 8000 }))
    const card = within(await screen.findByTestId('superset'))
    expect(card.getByText(/^Bench/)).toBeTruthy()
    expect(card.queryByText(/^Curl/)).toBeNull()
    await fireEvent.press(screen.getByText('History'))
    expect(await screen.findByText('60 kg × 10')).toBeTruthy() // the record is not the warm-up with 100 kg
    expect(screen.queryByText('100 kg × 15')).toBeNull()
    await fireEvent.press(screen.getByText(/50m · 4 sets \+ 1 warm-up · 1,440 kg/)) // 600 + 320 + 400 + 120
    const group = within(screen.getByTestId('superset'))
    expect(group.getByText(/15×100kg \(warm-up\), 10×60kg, 8×40kg \(drop set\)/)).toBeTruthy()
    expect(group.queryByText(/to failure/)).toBeNull()
    expect(screen.getByText(/12×10kg \(to failure\)/)).toBeTruthy()
  }, 40_000)
})

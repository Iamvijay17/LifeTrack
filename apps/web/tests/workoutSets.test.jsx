import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  update: vi.fn(),
  saveWorkout: vi.fn(),
  confirm: vi.fn(),
  toastError: vi.fn(),
  copy: vi.fn(),
}))
vi.mock('@/hooks/store', () => ({ insert: mocks.insert, update: mocks.update, remove: vi.fn() }))
vi.mock('@/services/api', async (orig) => ({ saveEdit: (await orig()).saveEdit, saveWorkout: mocks.saveWorkout }))
vi.mock('@/components/shared/Confirm', () => ({ useConfirm: () => mocks.confirm }))
vi.mock('@/components/context-menu/helpers', () => ({ copyDetails: mocks.copy, changeField: vi.fn(), duplicateRow: vi.fn() }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: mocks.toastError }) }))

import { WorkoutDialog } from '@/features/fitness/WorkoutDialog'
import { RoutineDialog } from '@/features/fitness/RoutineDialog'
import { RoutinesTab } from '@/features/fitness/RoutinesTab'
import { HistoryTab } from '@/features/fitness/HistoryTab'
import { workoutItems } from '@/features/fitness/contextMenu'
import { restTimer } from '@/features/fitness/useRestTimer'
import { buildModuleBlocks } from '@/features/reports/pdf/templates'
import { buildReport } from '@/domain/report'

const TODAY = '2026-11-02'
const routine = {
  id: 'r1',
  name: 'Push day',
  notes: '',
  exercises: [
    { name: 'Bench', sets: 3, reps: 8, weight_kg: 60 },
    { name: 'Row', sets: 2, reps: 10, weight_kg: 40 },
    { name: 'Curl', sets: 1, reps: 12, weight_kg: 10 },
  ],
}
const paired = { ...routine, exercises: routine.exercises.map((e, i) => (i < 2 ? { ...e, superset: 1 } : e)) }
const L = (exercise_name, order_index, set_number, reps, weight_kg, o) => ({
  id: `${order_index}-${set_number}`,
  workout_id: 'w1',
  exercise_name,
  order_index,
  set_number,
  reps,
  weight_kg: String(weight_kg),
  set_type: 'normal',
  superset: null,
  ...o,
})
const workout = {
  id: 'w1',
  workout_date: TODAY,
  status: 'completed',
  name: 'Push',
  kind: 'strength',
  routine_id: null,
  created_at: '2026-11-02T00:00:00Z',
  duration_minutes: 50,
  cardio_minutes: null,
}
/** Bench: a warm-up that would be the record, a working set, a drop set; in a superset with Row. Then Curl to failure. */
const stored = [
  L('Bench', 0, 1, 15, 100, { set_type: 'warmup', superset: 1 }),
  L('Bench', 0, 2, 10, 60, { superset: 1 }),
  L('Bench', 0, 3, 8, 40, { set_type: 'drop', superset: 1 }),
  L('Row', 1, 1, 10, 40, { superset: 1 }),
  L('Curl', 2, 1, 12, 10, { set_type: 'failure' }),
]

let user
beforeEach(() => {
  Object.values(mocks).forEach((m) => m.mockReset())
  mocks.saveWorkout.mockResolvedValue({})
  mocks.insert.mockResolvedValue({})
  mocks.update.mockResolvedValue({})
  mocks.confirm.mockResolvedValue(false)
  if (restTimer.get().rest) restTimer.skip()
  user = userEvent.setup()
})

const dialog = (props) =>
  render(<WorkoutDialog open onOpenChange={() => {}} routines={[routine, paired]} library={[]} today={TODAY} routineId="r1" {...props} />)
const card = (n) => within(screen.getByLabelText(`Exercise ${n}`).closest('div.space-y-2'))
const names = () => screen.getAllByLabelText(/^Exercise \d( name)?$/).map((x) => x.value)
const pick = async (trigger, item) => {
  await user.click(trigger)
  await user.click(within(screen.getByRole('menu')).getByText(item))
}
const join = (n, item) => pick(screen.getByRole('button', { name: `Superset: join exercise ${n} with…` }), item)
const save = async () => {
  await user.click(document.querySelector('button[type=submit]'))
  await waitFor(() => expect(mocks.saveWorkout).toHaveBeenCalled())
  return mocks.saveWorkout.mock.calls.at(-1)[1]
}
const resting = () => !!restTimer.get().rest

describe('set types in the workout form', () => {
  it('a set is marked from its number; warm-ups are numbered apart and only the marked set is saved with a type', async () => {
    dialog()
    await pick(card(1).getByRole('button', { name: 'Set 1, normal' }), 'Warm-up')
    const mark = card(1).getByRole('button', { name: 'Warm-up 1' })
    expect(mark).toHaveTextContent('W')
    expect(card(1).getByLabelText('Warm-up 1 reps')).toHaveValue(8)
    expect(card(1).getByLabelText('Set 1 reps')).toBeInTheDocument() // the first set that counts
    await pick(card(1).getByRole('button', { name: 'Set 2, normal' }), 'Drop set')
    expect(card(1).getByRole('button', { name: 'Set 2, drop set' })).toHaveTextContent('D')
    await user.click(mark)
    expect(screen.getByRole('menuitemradio', { name: 'Warm-up' })).toBeChecked()
    await user.keyboard('{Escape}')
    const logs = await save()
    expect(logs.map((s) => [s.exercise_name, s.set_number, s.set_type])).toEqual([
      ['Bench', 1, 'warmup'],
      ['Bench', 2, undefined],
      ['Bench', 3, 'drop'],
      ['Row', 1, undefined],
      ['Row', 2, undefined],
      ['Curl', 1, undefined],
    ])
    expect(logs.some((s) => 'superset' in s)).toBe(false)
  })
  it('back to normal is saved as an ordinary set; the arrow keys walk the menu', async () => {
    dialog()
    await pick(card(3).getByRole('button', { name: 'Set 1, normal' }), 'To failure')
    card(3).getByRole('button', { name: 'Set 1, to failure' }).focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('menuitemradio', { name: 'Normal' })).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByRole('menuitem', { name: 'Remove set' })).toHaveFocus()
    await user.keyboard('{ArrowDown}{Enter}')
    expect((await save()).at(-1)).not.toHaveProperty('set_type')
  })
  it('a set is removed from its menu; a new set is a normal one', async () => {
    dialog()
    await pick(card(1).getByRole('button', { name: 'Set 3, normal' }), 'To failure')
    await pick(card(1).getByRole('button', { name: 'Set 1, normal' }), 'Remove set')
    await user.click(card(1).getByRole('button', { name: 'Set' }))
    expect(card(1).getByRole('button', { name: 'Set 2, to failure' })).toBeInTheDocument()
    expect(card(1).getByRole('button', { name: 'Set 3, normal' })).toBeInTheDocument()
    expect((await save()).slice(0, 3).map((s) => s.set_type)).toEqual([undefined, 'failure', undefined])
  })
  it('editing shows what was saved and keeps it, with a button to remove a set and no ticks', async () => {
    dialog({ workout, sets: stored, routineId: undefined })
    expect(card(1).getByRole('button', { name: 'Warm-up 1' })).toBeInTheDocument()
    expect(within(screen.getByRole('group', { name: 'Superset' })).getAllByLabelText(/^Exercise \d$/)).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /done$/ })).toBeNull()
    expect(card(1).getAllByRole('button', { name: 'Remove set' })).toHaveLength(3)
    const logs = await save()
    expect(logs.map((s) => [s.exercise_name, s.set_type, s.superset])).toEqual([
      ['Bench', 'warmup', 1],
      ['Bench', undefined, 1],
      ['Bench', 'drop', 1],
      ['Row', undefined, 1],
      ['Curl', 'failure', undefined],
    ])
    expect(mocks.saveWorkout.mock.calls[0][2]).toBe(workout)
  })
  it('when the database refuses the marks, the message is shown and the form keeps everything', async () => {
    const onOpenChange = vi.fn()
    mocks.saveWorkout.mockRejectedValue(new Error('Set types and supersets could not be saved.'))
    dialog({ onOpenChange })
    await pick(card(1).getByRole('button', { name: 'Set 1, normal' }), 'Warm-up')
    await save()
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(JSON.stringify(mocks.toastError.mock.calls)).toContain('Set types and supersets could not be saved.')
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(card(1).getByRole('button', { name: 'Warm-up 1' })).toBeInTheDocument()
  })
})

describe('supersets in the workout form', () => {
  it('joining brings the other exercise next to this one with what was typed, and Split undoes it', async () => {
    dialog()
    await user.clear(card(3).getByLabelText('Set 1 reps'))
    await user.type(card(3).getByLabelText('Set 1 reps'), '15')
    await join(1, '3. Curl')
    expect(names()).toEqual(['Bench', 'Curl', 'Row'])
    const group = within(screen.getByRole('group', { name: 'Superset' }))
    expect(group.getAllByLabelText(/^Exercise \d$/).map((x) => x.value)).toEqual(['Bench', 'Curl'])
    expect(card(2).getByLabelText('Set 1 reps')).toHaveValue(15)
    expect(group.getByRole('button', { name: 'Split' })).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Superset: join exercise 1 with…' })).toBeNull() // inside a group there is only Split
    await join(3, '1. Bench') // a third one, from its own card
    expect(names()).toEqual(['Bench', 'Curl', 'Row'])
    expect(within(screen.getByRole('group', { name: 'Superset' })).getAllByLabelText(/^Exercise \d$/)).toHaveLength(3)
    await user.click(screen.getByRole('button', { name: 'Split' }))
    expect(screen.queryByRole('group', { name: 'Superset' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Superset: join exercise 1 with…' })).toHaveFocus()
    await join(2, '3. Row')
    const logs = await save()
    expect(logs.map((s) => [s.exercise_name, s.order_index, s.superset])).toEqual([
      ['Bench', 0, undefined],
      ['Bench', 0, undefined],
      ['Bench', 0, undefined],
      ['Curl', 1, 1],
      ['Row', 2, 1],
      ['Row', 2, 1],
    ])
    expect(logs[3].reps).toBe(15)
  })
  it('the list uses the names as typed, and is not there for a single exercise', async () => {
    dialog({ routineId: undefined })
    await user.click(screen.getByRole('button', { name: 'Add exercise' }))
    expect(screen.queryByRole('button', { name: /^Superset/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Add exercise' }))
    await user.type(screen.getByLabelText('Exercise 1'), 'Dip')
    await user.click(screen.getByRole('button', { name: 'Superset: join exercise 2 with…' }))
    expect(screen.getByRole('menuitem', { name: '1. Dip' })).toBeInTheDocument()
  })
  it('an exercise left alone in its group is no superset any more', async () => {
    dialog({ routines: [paired] })
    expect(screen.getByRole('group', { name: 'Superset' })).toBeInTheDocument() // it came with the routine
    await user.click(card(2).getByRole('button', { name: 'Remove exercise' }))
    expect(screen.queryByRole('group', { name: 'Superset' })).toBeNull()
    expect((await save()).some((s) => 'superset' in s)).toBe(false)
  })
})

describe('the tick that starts the rest', () => {
  const tick = (n, name) => user.click(card(n).getByRole('button', { name: `${name} done` }))

  it('starts it after each set, and taking the tick away leaves it alone', async () => {
    dialog()
    await tick(3, 'Set 1')
    expect(card(3).getByRole('button', { name: 'Set 1 done' })).toHaveAttribute('aria-pressed', 'true')
    expect(resting()).toBe(true)
    await tick(3, 'Set 1')
    expect(resting()).toBe(true)
    restTimer.skip()
    await tick(3, 'Set 1')
    expect(resting()).toBe(true)
  })
  it('in a superset only after the last exercise of the round, and never before a drop set', async () => {
    dialog({ routines: [paired] })
    await pick(card(1).getByRole('button', { name: 'Set 3, normal' }), 'Drop set')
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
  })
  it('is not saved; a rest after the very last set ends with the workout', async () => {
    dialog({ routines: [{ ...routine, exercises: routine.exercises.slice(2) }] })
    await tick(1, 'Set 1')
    expect(resting()).toBe(true)
    expect(Object.keys((await save())[0]).sort()).toEqual([
      'exercise_id',
      'exercise_name',
      'order_index',
      'reps',
      'set_number',
      'weight_kg',
    ])
    await waitFor(() => expect(resting()).toBe(false))
  })
  it('with sets left to do, the rest goes on after saving', async () => {
    dialog()
    await tick(3, 'Set 1')
    await save()
    expect(resting()).toBe(true)
  })
  it('counts as a change: closing by accident asks first', async () => {
    const onOpenChange = vi.fn()
    dialog({ onOpenChange })
    await tick(3, 'Set 1')
    await user.keyboard('{Escape}')
    expect(mocks.confirm).toHaveBeenCalledTimes(1)
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe('supersets in routines', () => {
  it('are made in the routine form, saved, and shown on the card', async () => {
    render(<RoutineDialog open onOpenChange={() => {}} library={[]} routine={routine} />)
    await join(1, '2. Row')
    await user.click(document.querySelector('button[type=submit]'))
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('routines', 'r1', { exercises: paired.exercises }))
  })
  it('a routine without a superset is saved as before', async () => {
    render(<RoutineDialog open onOpenChange={() => {}} library={[]} routine={routine} />)
    await user.clear(screen.getAllByLabelText('Reps')[0])
    await user.type(screen.getAllByLabelText('Reps')[0], '6')
    await user.click(document.querySelector('button[type=submit]'))
    const exercises = [{ ...routine.exercises[0], reps: 6 }, ...routine.exercises.slice(1)]
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith('routines', 'r1', { exercises }))
    expect(mocks.update.mock.calls[0][2].exercises.some((e) => 'superset' in e)).toBe(false)
  })
  it('opened again after a cancel, the form has no exercise left over from last time, seen or unseen', async () => {
    const form = (open) => <RoutineDialog open={open} onOpenChange={() => {}} library={[]} />
    const { rerender } = render(form(true))
    await user.click(screen.getByRole('button', { name: 'Add exercise' }))
    expect(names()).toHaveLength(2)
    rerender(form(false))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    rerender(form(true))
    expect(names()).toEqual([''])
    expect(screen.queryByRole('button', { name: /^Superset/ })).toBeNull()
    await user.type(screen.getByLabelText('Name'), 'Legs')
    await user.type(screen.getByLabelText('Exercise 1 name'), 'Squat')
    await user.click(document.querySelector('button[type=submit]'))
    const exercises = [{ name: 'Squat', sets: 3, reps: 10, weight_kg: 0 }]
    await waitFor(() => expect(mocks.insert).toHaveBeenCalledWith('routines', { name: 'Legs', notes: '', exercises }))
  })
  it('the card groups them', () => {
    render(<RoutinesTab routines={[paired]} onCreate={() => {}} onEdit={() => {}} onStart={() => {}} />)
    const group = within(screen.getByRole('group', { name: 'Superset' }))
    expect(group.getByText(/Bench/)).toBeInTheDocument()
    expect(group.getByText(/Row/)).toBeInTheDocument()
    expect(group.queryByText(/Curl/)).toBeNull()
  })
})

describe('history and reports', () => {
  it('the history leaves warm-ups out of the numbers, names the types and shows the superset', async () => {
    render(<HistoryTab history={[workout]} logsByWorkout={new Map([['w1', stored]])} today={TODAY} weekStartsOn={1} onEdit={() => {}} />)
    expect(screen.getByText(/50 min · 4 sets \+ 1 warm-up · 1,440 kg/)).toBeInTheDocument() // 600 + 320 + 400 + 120
    await user.click(screen.getByRole('button', { name: /Push/ }))
    const group = within(screen.getByRole('group', { name: 'Superset' }))
    expect(group.getByText('15×100kg (warm-up), 10×60kg, 8×40kg (drop set)')).toBeInTheDocument()
    expect(group.getByText('10×40kg')).toBeInTheDocument()
    expect(group.queryByText('12×10kg (to failure)')).toBeNull()
    expect(screen.getByText('12×10kg (to failure)')).toBeInTheDocument()
  })
  it('the copied summary counts the same sets', () => {
    workoutItems(workout, { sets: stored, today: TODAY })
      .find((i) => i.label === 'Copy summary')
      .onSelect()
    expect(mocks.copy.mock.calls[0][1]).toContainEqual(['Sets', '4'])
  })
  it('the PDF counts the same sets; an exercise with only warm-ups is not in its table', () => {
    const settings = { week_starts_on: 1, workout_plan: {}, timezone: 'Asia/Kolkata' }
    const empty = [
      'tasks',
      'habits',
      'habit_logs',
      'study_sessions',
      'focus_sessions',
      'health_logs',
      'transactions',
      'goals',
      'milestones',
    ]
    const more = [
      'job_applications',
      'application_history',
      'interview_events',
      'learning_topics',
      'budgets',
      'food_logs',
      'nutrition_settings',
    ]
    const tables = (exercise_logs) => {
      const data = { ...Object.fromEntries([...empty, ...more].map((t) => [t, []])), workouts: [workout], exercise_logs }
      const report = buildReport(data, TODAY, TODAY, { today: TODAY, settings, weekStartsOn: 1 })
      const { blocks } = buildModuleBlocks({ data, report, settings, from: TODAY, to: TODAY, last: TODAY, today: TODAY }, ['fitness'])
      return blocks.filter((b) => b.type === 'table')
    }
    expect(tables([...stored, L('Squat', 3, 1, 10, 20, { set_type: 'warmup' })])[0].rows).toEqual([
      ['Bench', 2, 18, '60 kg', '920 kg'],
      ['Row', 1, 10, '40 kg', '400 kg'],
      ['Curl', 1, 12, '10 kg', '120 kg'],
    ])
    expect(tables([L('Squat', 3, 1, 10, 20, { set_type: 'warmup' })])).toHaveLength(1) // only the workout history
  })
})

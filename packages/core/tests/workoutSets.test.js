import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fitnessWeek, workoutMeta } from '../src/fitness'
import { volume, weekStats, weeklySeries } from '../src/web/fitness'
import { bestEstimates, estimateHistory, exerciseProgress, personalRecords } from '../src/records'
import { createRestTimer } from '../src/restTimer'
import {
  countingSets, exercisesFromSets, joinSuperset, nameSets, restAfterSet, restOnSave, restOnTick, routineToExercises, SET_TYPES, setCountText, setsByWorkout, setTypeOf,
  splitSuperset, summarizeSets, supersetBlocks, supersetChoices, supersetNumbers, withSupersets, workoutRows,
} from '../src/workoutSets'

const row = (workout_id, exercise_name, order_index, set_number, reps, weight_kg, extra) => ({ workout_id, exercise_name, order_index, set_number, reps, weight_kg, ...extra })
const workouts = [
  { id: 'w1', status: 'completed', workout_date: '2026-12-14', name: 'Push', duration_minutes: 50, cardio_minutes: null, created_at: '2026-12-14T08:00:00Z' },
  { id: 'w2', status: 'completed', workout_date: '2026-12-21', name: 'Push', duration_minutes: 55, cardio_minutes: 10, created_at: '2026-12-21T08:00:00Z' },
]
// As saved before set types: the rows have neither column.
const OLD = [
  row('w1', 'Bench press', 0, 1, 12, '20.00'), row('w1', 'Bench press', 0, 2, 10, '60.00'), row('w1', 'Bench press', 0, 3, 8, '62.50'), row('w1', 'Row', 1, 1, 12, '40.00'),
  row('w2', 'Bench press', 0, 1, 10, '60.00'), row('w2', 'Bench press', 0, 2, 5, '70.00'), row('w2', 'Pull-up', 1, 1, 9, '0'), row('w2', 'Pull-up', 1, 2, 7, '0'),
]
/** Every number the fitness screens show. */
const numbers = (logs) => {
  const by = setsByWorkout(logs)
  const week = fitnessWeek({ workouts, logs, plan: {}, today: '2026-12-24', weekStartsOn: 1 })
  return {
    volume: workouts.map((w) => volume(by.get(w.id))),
    meta: workouts.map((w) => workoutMeta(w, by.get(w.id))),
    phoneWeek: [week.stats.vol, ...week.weeks.slice(-2).map((x) => x.volume)],
    webWeek: [weekStats({ completed: workouts, weekStart: '2026-12-21', plan: {}, logsByWorkout: by }).vol, ...weeklySeries(workouts, by, '2026-12-21', 2).map((x) => x.volume)],
    records: personalRecords(logs, workouts),
    progress: exerciseProgress(logs, workouts, 'Bench press'),
    estimates: Object.fromEntries(bestEstimates(logs, workouts)),
    estimateHistory: estimateHistory(logs, workouts, 'Bench press'),
  }
}

describe('sets saved before set types', () => {
  // What the code printed for these rows before set types existed.
  const BEFORE = {
    volume: [1820, 950],
    meta: ['Mon, 14 Dec · 50 min · 4 sets · 1,820 kg', 'Mon, 21 Dec · 55 min · 4 sets · 950 kg · cardio 10 min'],
    phoneWeek: [950, 1820, 950],
    webWeek: [950, 1820, 950],
    records: [
      { name: 'Bench press', weight: 70, reps: 5, date: '2026-12-21', last: '2026-12-21', sessions: 2 },
      { name: 'Pull-up', weight: 0, reps: 9, date: '2026-12-21', last: '2026-12-21', sessions: 1 },
      { name: 'Row', weight: 40, reps: 12, date: '2026-12-14', last: '2026-12-14', sessions: 1 },
    ],
    progress: [{ date: '2026-12-14', weight: 62.5, reps: 12, volume: 1340 }, { date: '2026-12-21', weight: 70, reps: 10, volume: 950 }],
    estimates: { 'Bench press': { value: 81.7, weight: 70, reps: 5, date: '2026-12-21' }, Row: { value: 56, weight: 40, reps: 12, date: '2026-12-14' } },
    estimateHistory: [{ date: '2026-12-14', estimate: 80 }, { date: '2026-12-21', estimate: 81.7 }],
  }
  it('no number changes, before the migration or after it', () => {
    expect(numbers(OLD)).toEqual(BEFORE)
    expect(numbers(OLD.map((s) => ({ ...s, set_type: 'normal', superset: null })))).toEqual(BEFORE)
    expect(numbers(OLD.map((s) => ({ ...s, set_type: null, superset: null })))).toEqual(BEFORE) // restored from the history of an older version
  })
  it('the history reads the same', () => {
    const w1 = OLD.filter((s) => s.workout_id === 'w1')
    expect(summarizeSets(w1)).toEqual([{ name: 'Bench press', text: '12×20kg, 10×60kg, 8×62.5kg' }, { name: 'Row', text: '12×40kg' }])
    expect(exercisesFromSets(w1)[1]).toEqual({ name: 'Row', sets: [{ reps: 12, weight: 40 }] })
  })
})

describe('set types', () => {
  it('a missing or unknown type is a normal set, in a stored row and in the form', () => {
    expect([{}, { set_type: null }, { set_type: 'amrap' }, { set_type: 'warmup' }, { type: 'drop' }, { type: undefined }].map(setTypeOf)).toEqual(['normal', 'normal', 'normal', 'warmup', 'drop', 'normal'])
    expect(SET_TYPES.map((t) => t.label)).toEqual(['Normal', 'Warm-up', 'Drop set', 'To failure'])
  })

  const W = { set_type: 'warmup' }, D = { set_type: 'drop' }, F = { set_type: 'failure' }
  // A warm-up that would win everything if it counted: heavier, more reps, a better estimate, and the only set of its exercise on a day.
  const logs = [
    row('w1', 'Bench press', 0, 1, 20, '90', W), row('w1', 'Bench press', 0, 2, 5, '60'), row('w1', 'Bench press', 0, 3, 8, '50', D), row('w1', 'Bench press', 0, 4, 4, '60', F),
    row('w2', 'Bench press', 0, 1, 1, '200', W), row('w2', 'Row', 1, 1, 10, '40', F), row('w2', 'Row', 1, 2, 6, '50', D),
  ]
  it('warm-ups count for no number; drop sets and sets to failure count', () => {
    expect(countingSets(logs)).toHaveLength(5)
    const n = numbers(logs)
    expect(n.volume).toEqual([5 * 60 + 8 * 50 + 4 * 60, 400 + 300])
    expect(n.phoneWeek).toEqual([700, 940, 700])
    expect(n.webWeek).toEqual([700, 940, 700])
    expect(n.records).toEqual([
      { name: 'Row', weight: 50, reps: 6, date: '2026-12-21', last: '2026-12-21', sessions: 1 }, // the drop set is the record
      { name: 'Bench press', weight: 60, reps: 5, date: '2026-12-14', last: '2026-12-14', sessions: 1 }, // a day of warm-ups only is no session
    ])
    expect(n.progress).toEqual([{ date: '2026-12-14', weight: 60, reps: 8, volume: 940 }])
    expect(n.estimates).toEqual({ 'Bench press': { value: 70, weight: 60, reps: 5, date: '2026-12-14' }, Row: { value: 60, weight: 50, reps: 6, date: '2026-12-21' } })
    expect(n.estimateHistory).toEqual([{ date: '2026-12-14', estimate: 70 }])
  })
  it('the number of sets leaves warm-ups out and says so', () => {
    expect(setCountText(logs.slice(0, 4))).toBe('3 sets + 1 warm-up')
    expect(setCountText([row('w', 'A', 0, 1, 5, 20, W), row('w', 'A', 0, 2, 5, 30, W)])).toBe('2 warm-ups')
    expect(setCountText([row('w', 'A', 0, 1, 5, 20)])).toBe('1 set')
    expect(setCountText([])).toBe('')
    expect(workoutMeta(workouts[0], logs.slice(0, 4))).toBe('Mon, 14 Dec · 50 min · 3 sets + 1 warm-up · 940 kg')
  })
  it('the history names the type in words', () => {
    expect(summarizeSets(logs.slice(0, 4))[0].text).toBe('20×90kg (warm-up), 5×60kg, 8×50kg (drop set), 4×60kg (to failure)')
  })
  it('the form shows W, D and F in place of the number, and the first set that counts is set 1', () => {
    expect(nameSets([{ type: 'warmup' }, { type: 'warmup' }, {}, { type: 'drop' }, { type: 'failure' }, { type: 'normal' }])).toEqual([
      { mark: 'W', name: 'Warm-up 1', type: 'Warm-up' }, { mark: 'W', name: 'Warm-up 2', type: 'Warm-up' }, { mark: '1', name: 'Set 1', type: 'Normal' },
      { mark: 'D', name: 'Set 2', type: 'Drop set' }, { mark: 'F', name: 'Set 3', type: 'To failure' }, { mark: '4', name: 'Set 4', type: 'Normal' },
    ])
  })
})

describe('workout form ↔ stored sets', () => {
  const library = [{ id: 'lib1', name: 'Bench Press' }]
  const form = [
    { name: 'bench press', superset: 4, sets: [{ reps: 12, weight: 20, type: 'warmup' }, { reps: 10, weight: 60, type: 'normal', done: true }] },
    { name: 'Row', superset: 4, sets: [{ reps: 10, weight: 40 }] },
    { name: 'Curl', superset: 9, sets: [{ reps: 10, weight: 10 }] },
  ]
  it('writes only what is marked, so an ordinary workout is saved exactly as before', () => {
    expect(workoutRows([{ name: 'Row', sets: [{ reps: 10, weight: 40, type: 'normal', done: true }] }], library)).toEqual([
      { exercise_name: 'Row', exercise_id: null, order_index: 0, set_number: 1, reps: 10, weight_kg: 40 },
    ])
    expect(workoutRows(form, library)).toEqual([
      { exercise_name: 'bench press', exercise_id: 'lib1', order_index: 0, set_number: 1, reps: 12, weight_kg: 20, set_type: 'warmup', superset: 1 },
      { exercise_name: 'bench press', exercise_id: 'lib1', order_index: 0, set_number: 2, reps: 10, weight_kg: 60, superset: 1 },
      { exercise_name: 'Row', exercise_id: null, order_index: 1, set_number: 1, reps: 10, weight_kg: 40, superset: 1 },
      { exercise_name: 'Curl', exercise_id: null, order_index: 2, set_number: 1, reps: 10, weight_kg: 10 }, // alone: no superset
    ])
  })
  it('reads them back for editing', () => {
    const stored = workoutRows(form, library).map((r) => ({ set_type: 'normal', superset: null, ...r, weight_kg: String(r.weight_kg) }))
    expect(exercisesFromSets([...stored].reverse())).toEqual([
      { name: 'bench press', superset: 1, sets: [{ reps: 12, weight: 20, type: 'warmup' }, { reps: 10, weight: 60 }] },
      { name: 'Row', superset: 1, sets: [{ reps: 10, weight: 40 }] },
      { name: 'Curl', sets: [{ reps: 10, weight: 10 }] },
    ])
  })
  it('the same exercise done twice in a workout stays two exercises', () => {
    const sets = [row('w', 'Bench', 0, 1, 10, 60, { superset: 1 }), row('w', 'Row', 1, 1, 10, 40, { superset: 1 }), row('w', 'Bench', 2, 1, 5, 70)]
    expect(summarizeSets(sets)).toEqual([{ name: 'Bench', text: '10×60kg', superset: 1 }, { name: 'Row', text: '10×40kg', superset: 1 }, { name: 'Bench', text: '5×70kg' }])
    expect(exercisesFromSets(sets).map((e) => [e.name, e.superset, e.sets.length])).toEqual([['Bench', 1, 1], ['Row', 1, 1], ['Bench', undefined, 1]])
  })
  it('a routine hands its supersets to the workout', () => {
    const routine = { exercises: [{ name: 'A', sets: 2, reps: 8, weight_kg: 60, superset: 2 }, { name: 'B', sets: 1, reps: 10, weight_kg: 0, superset: 2 }, { name: 'C', sets: 1, reps: 5, weight_kg: 100 }] }
    expect(routineToExercises(routine)).toEqual([
      { name: 'A', superset: 1, sets: [{ reps: 8, weight: 60 }, { reps: 8, weight: 60 }] }, { name: 'B', superset: 1, sets: [{ reps: 10, weight: 0 }] }, { name: 'C', sets: [{ reps: 5, weight: 100 }] },
    ])
  })
})

describe('supersets', () => {
  const list = (...names) => names.map((n) => (typeof n === 'string' ? { name: n } : { name: n[0], superset: n[1] }))
  const show = (exercises) => exercises.map((e) => e.name + (e.superset ?? '')).join(' ')

  it('are neighbours with the same number, numbered in order; an exercise on its own is none', () => {
    expect(supersetNumbers(list(['A', 7], ['B', 7], 'C', ['D', 3], ['E', 3], ['F', 9]))).toEqual([1, 1, null, 2, 2, null])
    expect(supersetNumbers(list(['A', 1], 'B', ['C', 1]))).toEqual([null, null, null]) // an older app took something out or in
    expect(supersetNumbers(list(['A', null], ['B', null]))).toEqual([null, null])
  })
  it('are written without a leftover number', () => {
    const tidy = withSupersets(list(['A', 5], ['B', 5], ['C', 6]))
    expect(tidy).toEqual([{ name: 'A', superset: 1 }, { name: 'B', superset: 1 }, { name: 'C' }])
    expect('superset' in tidy[2]).toBe(false)
  })
  it('are drawn as one block', () => {
    const blocks = supersetBlocks(list('A', ['B', 1], ['C', 1], 'D'))
    expect(blocks.map((b) => [b.superset, b.items.map((x) => `${x.index}${x.exercise.name}`)])).toEqual([[null, ['0A']], [1, ['1B', '2C']], [null, ['3D']]])
  })
  it('joining brings the other exercise next to this one, which stays where it is', () => {
    expect(show(joinSuperset(list('A', 'B', 'C', 'D'), 0, 3))).toBe('A1 D1 B C')
    expect(show(joinSuperset(list('A', 'B', 'C', 'D'), 3, 0))).toBe('B C A1 D1')
    expect(show(joinSuperset(list('A', 'B'), 1, 0))).toBe('A1 B1')
  })
  it('a third exercise joins the group from either side, and two groups become one', () => {
    const two = list(['A', 1], ['B', 1], 'C', 'D')
    expect(show(joinSuperset(two, 1, 3))).toBe('A1 B1 D1 C')
    expect(show(joinSuperset(two, 3, 0))).toBe('C A1 B1 D1')
    expect(show(joinSuperset(list(['A', 1], ['B', 1], ['C', 2], ['D', 2], 'E'), 0, 3))).toBe('A1 B1 C1 D1 E')
  })
  it('leaves other supersets alone and does not change the list it was given', () => {
    const before = list(['A', 1], ['B', 1], 'C', 'D')
    expect(show(joinSuperset(before, 2, 3))).toBe('A1 B1 C2 D2')
    expect(show(before)).toBe('A1 B1 C D')
  })
  it('offers the exercises outside the group, each with its place in the list', () => {
    const list3 = [{ name: 'A', superset: 1 }, { name: ' B ', superset: 1 }, { name: 'C' }, { name: '' }]
    expect(supersetChoices(list3, 0)).toEqual([{ index: 2, label: '3. C' }, { index: 3, label: 'Exercise 4' }])
    expect(supersetChoices(list3, 2).map((c) => c.label)).toEqual(['1. A', '2. B', 'Exercise 4'])
    expect(supersetChoices([{ name: 'A' }], 0)).toEqual([])
  })
  it('splitting takes the whole group apart, and only that one', () => {
    expect(show(splitSuperset(list(['A', 1], ['B', 1], ['C', 2], ['D', 2]), 1))).toBe('A B C1 D1')
  })
})

describe('rest after a set', () => {
  const N = {}, W = { type: 'warmup' }, D = { type: 'drop' }, F = { type: 'failure' }
  const ex = (superset, ...sets) => ({ name: 'x', sets, ...(superset && { superset }) })

  it('an exercise on its own: after every set, except when a drop set follows', () => {
    const one = [ex(null, W, N, D, D, F)]
    expect([0, 1, 2, 3, 4].map((k) => restAfterSet(one, 0, k))).toEqual([true, false, false, true, true])
  })
  it('a superset: only after its last exercise, round by round', () => {
    const list = [ex(1, N, N), ex(1, N, N), ex(null, N)]
    expect([[0, 0], [1, 0], [0, 1], [1, 1], [2, 0]].map(([i, k]) => restAfterSet(list, i, k))).toEqual([false, true, false, true, true])
    const three = [ex(1, N), ex(1, N), ex(1, N)]
    expect([0, 1, 2].map((i) => restAfterSet(three, i, 0))).toEqual([false, false, true])
  })
  it('a round the later exercises do not have ends with the exercise that has it', () => {
    const list = [ex(1, N, N, N), ex(1, N)]
    expect([0, 1, 2].map((k) => restAfterSet(list, 0, k))).toEqual([false, true, true])
  })
  it('warm-ups are rounds of their own', () => {
    const list = [ex(1, W, N), ex(1, N)] // only the first exercise warms up
    expect(restAfterSet(list, 0, 0)).toBe(true)
    expect(restAfterSet(list, 0, 1)).toBe(false)
    expect(restAfterSet([ex(1, W, N), ex(1, W, N)], 0, 0)).toBe(false)
  })
  it('a drop set belongs to the round of the set it follows', () => {
    const list = [ex(1, N, D, N), ex(1, N, N, D)]
    expect([0, 1, 2].map((k) => restAfterSet(list, 0, k))).toEqual([false, false, false]) // drop follows; then B1; then B2
    expect([0, 1, 2].map((k) => restAfterSet(list, 1, k))).toEqual([true, false, true]) // round over; drop follows; workout over
  })
  it('a group done in another order, or a set ticked late, still ends in a rest', () => {
    const done = (s) => ({ ...s, done: true })
    expect(restAfterSet([ex(1, N), ex(1, done(N))], 0, 0)).toBe(true) // the later exercise was done first
    expect(restAfterSet([ex(1, N), ex(1, done(N), D)], 0, 0)).toBe(false) // but its drop set is still to come
    expect(restAfterSet([ex(null, N, done(D))], 0, 0)).toBe(true)
  })
  it('an odd list never throws', () => {
    expect(restAfterSet([ex(null, D)], 0, 0)).toBe(true)
    expect(restAfterSet([ex(1, N), { name: 'y', superset: 1, sets: [] }], 0, 0)).toBe(true)
  })
})

describe('marking a set done, with the real timer', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000) })
  afterEach(() => vi.useRealTimers())
  const superset = () => [
    { name: 'Bench', superset: 1, sets: [{ reps: 10 }, { reps: 10 }, { reps: 8, type: 'drop' }] },
    { name: 'Row', superset: 1, sets: [{ reps: 10 }, { reps: 10 }] },
  ]
  /** Ticks the sets in turn and tells after each whether a rest is running. */
  const ticks = (timer, exercises, order) => order.map(([i, k]) => { exercises[i].sets[k].done = true; restOnTick(timer, exercises, i, k); return !!timer.get().rest })

  it('in a superset the rest starts only after the last exercise of the round, and never before a drop set', () => {
    const timer = createRestTimer()
    const list = superset()
    expect(ticks(timer, list, [[0, 0], [1, 0], [0, 1], [0, 2], [1, 1]])).toEqual([false, true, false, false, true])
  })
  it('every set that calls for a rest gets a full one', () => {
    const timer = createRestTimer()
    const list = [{ name: 'Squat', sets: [{}, {}] }]
    restOnTick(timer, list, 0, 0)
    vi.advanceTimersByTime(60_000)
    restOnTick(timer, list, 0, 1)
    expect(timer.get().rest).toEqual({ seconds: 90, endsAt: Date.now() + 90_000 })
  })
  it('a rest still running ends when the next set needs none: it cannot ring in the middle of the round', () => {
    const onDone = vi.fn()
    const timer = createRestTimer({ onDone })
    ticks(timer, superset(), [[0, 0], [1, 0]])
    vi.advanceTimersByTime(60_000)
    expect(ticks(timer, superset(), [[0, 1]])).toEqual([false])
    vi.advanceTimersByTime(120_000)
    expect(onDone).not.toHaveBeenCalled()
  })
  it('saving a workout with every set ticked ends the rest after its last set; otherwise the rest goes on', () => {
    const timer = createRestTimer()
    const list = superset()
    ticks(timer, list, [[0, 0], [1, 0]])
    restOnSave(timer, list)
    expect(timer.get().rest).not.toBeNull() // sets left to do
    list.forEach((e) => e.sets.forEach((s) => { s.done = true }))
    restOnSave(timer, list)
    expect(timer.get().rest).toBeNull()
    timer.start()
    restOnSave(timer, []) // started by hand, nothing ticked
    restOnSave(timer, [{ name: 'x', sets: [] }])
    expect(timer.get().rest).not.toBeNull()
  })
})

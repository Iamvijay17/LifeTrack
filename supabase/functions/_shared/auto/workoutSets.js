// GENERATED from packages/core/src/workoutSets.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// The sets of a workout, shared by web and mobile: set types, supersets, the conversions between stored rows and the form, and when to rest.
// A stored set (an exercise_logs row) has `set_type` and `superset`. In the form a set has `type` and its exercise has `superset`, as in a routine.
// Both are left out when there is nothing to say (a normal set, an exercise on its own), so an unmarked workout is saved as it was before set types.
import { plural } from '@lifetrack/utils'

/**
 * @typedef {'normal' | 'warmup' | 'drop' | 'failure'} SetType
 * @typedef {{ name: string, superset?: number, sets: { reps: number, weight: number, type?: SetType }[] }} FormExercise
 */

// --------------------------------------------------------------- set types
/** `mark` stands in the form where the set's number would be; `note` follows the set in the history. */
export const SET_TYPES = [
  { value: 'normal', label: 'Normal', mark: '', note: '' },
  { value: 'warmup', label: 'Warm-up', mark: 'W', note: 'warm-up' },
  { value: 'drop', label: 'Drop set', mark: 'D', note: 'drop set' },
  { value: 'failure', label: 'To failure', mark: 'F', note: 'to failure' },
]
const TYPES = new Map(SET_TYPES.map((t) => [t.value, t]))
const typeInfo = (s) => TYPES.get(s.set_type ?? s.type) ?? SET_TYPES[0]

/** A set's type, stored or in the form. Missing (saved before set types, or by an older app) or unknown: normal. */
export const setTypeOf = (s) => typeInfo(s).value

/** Warm-ups count for no number: not for records, volume, the estimated 1RM, progress or how many sets there were. Every other set does. */
export const countingSets = (sets) => sets.filter((s) => setTypeOf(s) !== 'warmup')

/** Total volume of stored sets = Σ reps × weight. */
export const volume = (sets) => countingSets(sets).reduce((a, s) => a + s.reps * Number(s.weight_kg), 0)

/** '3 sets', '3 sets + 1 warm-up', '2 warm-ups', or '' without sets. */
export function setCountText(sets) {
  const counted = countingSets(sets).length, warm = sets.length - counted
  return [counted && plural(counted, 'set'), warm && plural(warm, 'warm-up')].filter(Boolean).join(' + ')
}

/** What the form calls each set: [{ mark: 'W', name: 'Warm-up 1', type: 'Warm-up' }, { mark: '1', name: 'Set 1', type: 'Normal' }]. */
export function nameSets(sets) {
  let n = 0, warm = 0
  return sets.map((s) => {
    const { value, label, mark } = typeInfo(s)
    const name = value === 'warmup' ? `Warm-up ${++warm}` : `Set ${++n}`
    return { mark: mark || String(n), name, type: label }
  })
}

// --------------------------------------------------------------- supersets
// Exercises next to each other with the same `superset` number are done as one group. The numbers only tell groups apart: they are given out
// again, in order, whenever a list is read, changed or saved, and an exercise left on its own is in no superset.

/** Each exercise's superset, 1, 2, … in order, or null. */
export function supersetNumbers(exercises) {
  const id = (i) => exercises[i]?.superset ?? null
  let n = 0
  return exercises.map((_, i) => {
    if (id(i) == null) return null
    if (id(i - 1) === id(i)) return n
    return id(i + 1) === id(i) ? ++n : null
  })
}

/** The same exercises with tidy numbers, and without the key where there is no superset. */
export function withSupersets(exercises) {
  const numbers = supersetNumbers(exercises)
  return exercises.map(({ superset: _old, ...e }, i) => (numbers[i] ? { ...e, superset: numbers[i] } : e))
}

/**
 * How to draw a list: a superset is one block, any other exercise a block of its own.
 * @template E
 * @param {E[]} exercises
 * @returns {{ superset: number | null, items: { exercise: E, index: number }[] }[]}
 */
export function supersetBlocks(exercises) {
  const blocks = []
  supersetNumbers(exercises).forEach((superset, index) => {
    const item = { exercise: exercises[index], index }
    if (superset && blocks.at(-1)?.superset === superset) blocks.at(-1).items.push(item)
    else blocks.push({ superset, items: [item] })
  })
  return blocks
}

/** What exercise `i` can still be joined with: [{ index, label: '2. Row' }].
 * @returns {{ index: number, label: string }[]} */
export function supersetChoices(exercises, i) {
  const numbers = supersetNumbers(exercises)
  return exercises
    .map((e, index) => ({ index, label: e.name?.trim() ? `${index + 1}. ${e.name.trim()}` : `Exercise ${index + 1}` }))
    .filter(({ index }) => index !== i && !(numbers[i] && numbers[index] === numbers[i]))
}

/** Puts `i` and `j`, with the groups they are in, into one superset. `i` stays where it is; the others move next to it and keep their order. */
export function joinSuperset(exercises, i, j) {
  const numbers = supersetNumbers(exercises)
  const member = (k) => [i, j].some((x) => k === x || (numbers[k] && numbers[k] === numbers[x]))
  const joined = exercises.length // more than any number in use
  const list = exercises.map((e, k) => ({ e: { ...e, superset: member(k) ? joined : numbers[k] }, k, in: member(k) }))
  const others = list.filter((x) => !x.in)
  const at = others.filter((x) => x.k < i).length
  return withSupersets([...others.slice(0, at), ...list.filter((x) => x.in), ...others.slice(at)].map((x) => x.e))
}

/** Takes the superset of exercise `i` apart. */
export function splitSuperset(exercises, i) {
  const numbers = supersetNumbers(exercises)
  return withSupersets(exercises.map((e, k) => ({ ...e, superset: numbers[k] === numbers[i] ? null : numbers[k] })))
}

// ------------------------------------------------ stored sets ↔ the form
/** exercise_logs rows indexed by workout id. */
export function setsByWorkout(logs) {
  const m = new Map()
  for (const s of logs) m.set(s.workout_id, [...(m.get(s.workout_id) ?? []), s])
  return m
}

/** A workout's rows per exercise, in the order performed: [{ name, superset?, sets: rows }]. An exercise done twice in a workout stays two. */
function exercisesOf(sets) {
  const by = new Map()
  for (const s of [...sets].sort((a, b) => a.order_index - b.order_index || a.set_number - b.set_number)) {
    const key = `${s.order_index}|${s.exercise_name}`
    if (by.has(key)) by.get(key).sets.push(s)
    else by.set(key, { name: s.exercise_name, superset: s.superset, sets: [s] })
  }
  return withSupersets([...by.values()])
}

const setText = (s) => `${s.reps}×${Number(s.weight_kg)}kg${typeInfo(s).note && ` (${typeInfo(s).note})`}`
/** The history of a workout: [{ name, text: '12×20kg (warm-up), 10×60kg', superset? }] */
export const summarizeSets = (sets) => exercisesOf(sets).map(({ sets: rows, ...e }) => ({ ...e, text: rows.map(setText).join(', ') }))

/** Stored set rows → the form's exercises.
 * @returns {FormExercise[]} */
export const exercisesFromSets = (sets) =>
  exercisesOf(sets).map((e) => ({
    ...e,
    sets: e.sets.map((s) => ({ reps: s.reps, weight: Number(s.weight_kg), ...(setTypeOf(s) !== 'normal' && { type: setTypeOf(s) }) })),
  }))

/** A routine template → the form's exercises (one set row per planned set).
 * @returns {FormExercise[]} */
export const routineToExercises = (routine) =>
  withSupersets(
    routine.exercises.map((e) => ({
      name: e.name,
      superset: e.superset,
      sets: Array.from({ length: Math.max(1, Number(e.sets) || 1) }, () => ({ reps: Number(e.reps) || 0, weight: Number(e.weight_kg) || 0 })),
    })),
  )

/** The form's exercises → exercise_logs rows (without workout_id). Matches library exercises by name, case-insensitively. */
export const workoutRows = (exercises, library) =>
  withSupersets(exercises).flatMap((e, oi) =>
    e.sets.map((s, si) => ({
      exercise_name: e.name,
      exercise_id: library.find((l) => l.name.toLowerCase() === e.name.toLowerCase())?.id ?? null,
      order_index: oi,
      set_number: si + 1,
      reps: s.reps,
      weight_kg: s.weight,
      ...(setTypeOf(s) !== 'normal' && { set_type: setTypeOf(s) }),
      ...(e.superset && { superset: e.superset }),
    })),
  )

// -------------------------------------------------------- rest after a set
/**
 * Which round of a superset each set is in. The first warm-up goes with the other exercises' first warm-up, the first working set with their
 * first working set, and so on; a drop set is part of the set it follows.
 */
function rounds(sets) {
  const n = {}
  let round
  return sets.map((s) => {
    const type = setTypeOf(s)
    if (type === 'drop' && round) return round
    const kind = type === 'warmup' ? 'warm-up' : 'set'
    n[kind] = (n[kind] ?? 0) + 1
    return (round = `${kind} ${n[kind]}`)
  })
}

/**
 * Is it time to rest once set `k` of exercise `i` is done? Not when a drop set follows, and in a superset not while a later exercise still has its
 * set of this round to do. Sets already ticked (`done`) are not waited for, so a group done in another order still ends in a rest.
 */
export function restAfterSet(exercises, i, k) {
  const { sets } = exercises[i]
  const next = sets[k + 1]
  if (next && !next.done && setTypeOf(next) === 'drop') return false
  const numbers = supersetNumbers(exercises)
  if (!numbers[i]) return true
  const round = rounds(sets)[k]
  return !exercises.some((e, j) => j > i && numbers[j] === numbers[i] && rounds(e.sets).some((r, q) => r === round && !e.sets[q].done))
}

/** The rest timer when a set is ticked. If it is not time to rest, a rest that is still running is over: the next set follows at once. */
export function restOnTick(timer, exercises, i, k) {
  if (restAfterSet(exercises, i, k)) timer.start()
  else if (timer.get().rest) timer.skip()
}

/** The rest timer when the workout is saved. With every set ticked the workout is over, and so is the rest after its last set. */
export function restOnSave(timer, exercises) {
  const sets = exercises.flatMap((e) => e.sets)
  if (sets.length && sets.every((s) => s.done) && timer.get().rest) timer.skip()
}

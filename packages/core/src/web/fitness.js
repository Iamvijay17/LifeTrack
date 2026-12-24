// Pure fitness logic (no React, no Supabase): volume, weekly stats, plan labels, workout <-> form conversions.
import { addDays, eachDay, fmtDay, weekday } from '@lifetrack/utils'
import { volume } from '../workoutSets'

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

// The sets themselves (volume, types, supersets, form <-> rows) are shared with the phone, under this module's own names.
export {
  exercisesFromSets as groupSets,
  routineToExercises as routineToFormExercises,
  setCountText,
  setsByWorkout,
  summarizeSets,
  volume,
  workoutRows as formExercisesToLogs,
} from '../workoutSets'

// ------------------------------------------------------------- weekly plan
/** The plan for a date's weekday: a routine id, 'rest', or undefined (flexible). */
export const planFor = (plan, date) => plan?.[String(weekday(date))]

/** 'Rest', a routine's name, 'Routine removed' (plan points at a deleted routine) or null (flexible). */
export function planLabel(plan, routines, date) {
  const p = planFor(plan, date)
  return p === 'rest' ? 'Rest' : p ? (routines.find((r) => r.id === p)?.name ?? 'Routine removed') : null
}

export const isTrainingDay = (plan, date) => {
  const p = planFor(plan, date)
  return !!p && p !== 'rest'
}

/** This week's headline numbers: workouts, planned-vs-hit days, minutes, cardio minutes and volume. */
export function weekStats({ completed, weekStart, plan, logsByWorkout }) {
  const weekEnd = addDays(weekStart, 6)
  const inWeek = completed.filter((x) => x.workout_date >= weekStart && x.workout_date <= weekEnd)
  const planned = eachDay(weekStart, weekEnd).filter((d) => isTrainingDay(plan, d))
  return {
    count: inWeek.length,
    planned: planned.length,
    hit: planned.filter((d) => completed.some((x) => x.workout_date === d)).length,
    minutes: inWeek.reduce((a, x) => a + (x.duration_minutes ?? 0), 0),
    cardio: inWeek.reduce((a, x) => a + (x.cardio_minutes ?? 0), 0),
    vol: inWeek.reduce((a, x) => a + volume(logsByWorkout.get(x.id) ?? []), 0),
  }
}

/** Workouts and volume per week for the last `weeks` weeks, the last bucket being the current week. */
export function weeklySeries(completed, logsByWorkout, weekStart, weeks = 8) {
  return Array.from({ length: weeks }, (_, i) => {
    const ws = addDays(weekStart, -(weeks - 1 - i) * 7)
    const we = addDays(ws, 6)
    const ins = completed.filter((x) => x.workout_date >= ws && x.workout_date <= we)
    return {
      label: fmtDay(ws, 'd MMM'),
      workouts: ins.length,
      volume: Math.round(ins.reduce((a, x) => a + volume(logsByWorkout.get(x.id) ?? []), 0)),
    }
  })
}

/** The headline for today's card, from today's workout records and the plan label. */
export function todayStatus(todays, planToday) {
  if (todays.some((x) => x.status === 'completed')) return 'Workout done 💪'
  if (todays[0]?.status === 'rest') return 'Rest day'
  if (todays[0]?.status === 'skipped') return 'Skipped'
  if (planToday) return planToday === 'Rest' ? 'Rest day planned' : planToday
  return 'Nothing planned'
}

export const historyOf = (workouts) =>
  [...workouts].sort((a, b) => (b.workout_date + b.created_at).localeCompare(a.workout_date + a.created_at))

// ------------------------------------------------------------ body & library
/** The exercise library as [{ group, items }], items A–Z, groups in first-seen order of the sorted list ('' -> 'Other'). */
export function libraryGroups(exercises) {
  const sorted = [...exercises].sort((a, b) => a.name.localeCompare(b.name))
  const groups = [...new Set(sorted.map((e) => e.muscle_group || 'Other'))]
  return groups.map((group) => ({ group, items: sorted.filter((e) => (e.muscle_group || 'Other') === group) }))
}

// -------------------------------------------------------- measurement form
const MEASURE_FIELDS = ['chest_cm', 'waist_cm', 'hips_cm', 'arm_cm', 'thigh_cm', 'body_fat_pct']

/**
 * Body-metrics form -> what to store. Tape measurements go to body_measurements (one row per day); body weight goes to the
 * daily health log. `empty` is true when nothing at all was entered.
 * The row is upserted on (user, day), so it carries only the fields that were filled in: logging the waist later the same day keeps the
 * chest and hips from earlier (a blank field means "not measured now", not "erase").
 */
export function splitMeasurements(v) {
  const measurements = Object.fromEntries(MEASURE_FIELDS.filter((k) => v[k] !== '' && v[k] != null).map((k) => [k, Number(v[k])]))
  const hasTape = Object.keys(measurements).length > 0
  const weight = v.weight_kg === '' ? null : Number(v.weight_kg)
  return {
    tape: hasTape ? { measured_on: v.measured_on, ...measurements, ...(v.notes ? { notes: v.notes } : {}) } : null,
    weight,
    empty: !hasTape && weight == null, // notes alone are not a measurement
  }
}

/** The dashboard's one-word gym status for today: Done / Rest day / Skipped / Planned / Not planned. */
export function gymStatus(todays, planned) {
  if (todays.some((x) => x.status === 'completed')) return 'Done'
  if (todays.some((x) => x.status === 'rest') || planned === 'rest') return 'Rest day'
  if (todays.some((x) => x.status === 'skipped')) return 'Skipped'
  return planned ? 'Planned' : 'Not planned'
}

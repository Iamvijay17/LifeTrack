// GENERATED from packages/core/src/fitness.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Fitness logic shared by web and mobile.
import { addDays, compareNames, compareText, eachDay, fmtDay, fmtDuration, formatNumber, startOfWeek, weekday } from '@lifetrack/utils'
import { isImported } from './healthImport.js'
import { setCountText, setsByWorkout, volume } from './workoutSets.js'

export { exercisesFromSets, routineToExercises, setCountText, setsByWorkout, summarizeSets, volume, workoutRows } from './workoutSets.js'

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const STEPS_PER_KM = 1300
export const STEPS_PER_MINUTE = 100
/**
 * Steps estimated from completed cardio on `date` (treadmill, run, walk). Distance wins when logged
 * (~1,300 steps/km); otherwise cardio minutes, or the workout's Duration when its type is Cardio (~100 steps/min).
 * Strength-only sessions add nothing.
 */
export function cardioSteps(workouts, date) {
  let n = 0
  for (const w of workouts ?? []) {
    if (w.workout_date !== date || w.status !== 'completed') continue
    // A pure-cardio workout often only has the overall Duration filled in, so use that when "Cardio minutes" is blank.
    const km = Number(w.cardio_distance_km) || 0, min = Number(w.cardio_minutes) || (w.kind === 'cardio' ? Number(w.duration_minutes) || 0 : 0)
    n += km > 0 ? km * STEPS_PER_KM : min * STEPS_PER_MINUTE
  }
  return Math.round(n)
}
/** The cardio estimate to add to a day's logged steps. None when the steps were imported from the phone: it already counted the walk or run. */
export const addedCardioSteps = (health, workouts, date) => (isImported(health, 'steps') ? 0 : cardioSteps(workouts, date))
/** Steps for a day: what was logged in Health plus the estimate from cardio workouts (typed steps only, see addedCardioSteps). */
export const stepsForDay = (health, workouts, date) => (health?.steps ?? 0) + addedCardioSteps(health, workouts, date)

/** The plan for a date's weekday: a routine id, 'rest', or undefined (flexible). */
export const planValue = (plan, date) => plan?.[String(weekday(date))]
export const isTrainingDay = (plan, date) => {
  const p = planValue(plan, date)
  return !!p && p !== 'rest'
}
/** What the plan says about a date: null (flexible), 'Rest', a routine name, or 'Routine removed' (the plan points at a deleted routine). */
export function planFor(date, plan, routines) {
  const p = planValue(plan, date)
  return p === 'rest' ? 'Rest' : p ? routines.find((r) => r.id === p)?.name ?? 'Routine removed' : null
}
export const dayStatus = (date, workouts) => {
  if (workouts.some((x) => x.workout_date === date && x.status === 'completed')) return 'done'
  const off = workouts.find((x) => x.workout_date === date && x.status !== 'completed')
  return off ? off.status : null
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
    vol: volumeOf(inWeek, logsByWorkout),
  }
}
const volumeOf = (workouts, logsByWorkout) => workouts.reduce((a, x) => a + volume(logsByWorkout.get(x.id) ?? []), 0)

/** Workouts and volume per week for the last `weeks` weeks, the last one being the current week. */
export function weeklySeries(completed, logsByWorkout, weekStart, weeks = 8) {
  return Array.from({ length: weeks }, (_, i) => {
    const ws = addDays(weekStart, -(weeks - 1 - i) * 7), we = addDays(ws, 6)
    const ins = completed.filter((x) => x.workout_date >= ws && x.workout_date <= we)
    return { label: fmtDay(ws, 'd MMM'), workouts: ins.length, volume: Math.round(volumeOf(ins, logsByWorkout)) }
  })
}

/**
 * Weekly stats + the last 8 weeks of workout counts/volume.
 * @param {{ workouts: any[], logs: any[], plan?: any, today: string, weekStartsOn?: number }} opts
 */
export function fitnessWeek({ workouts, logs, plan = {}, today, weekStartsOn = 1 }) {
  const byWorkout = setsByWorkout(logs)
  const completed = workouts.filter((x) => x.status === 'completed')
  const weekStart = startOfWeek(today, weekStartsOn)
  return {
    weekStart, weekDays: eachDay(weekStart, addDays(weekStart, 6)), byWorkout, completed,
    weeks: weeklySeries(completed, byWorkout, weekStart),
    stats: weekStats({ completed, weekStart, plan, logsByWorkout: byWorkout }),
  }
}

/** Headline for "Today": done / rest / skipped / planned / nothing. */
export function todayHeadline(todayWorkouts, planToday) {
  if (todayWorkouts.some((x) => x.status === 'completed')) return 'Workout done 💪'
  if (todayWorkouts[0]?.status === 'rest') return 'Rest day'
  if (todayWorkouts[0]?.status === 'skipped') return 'Skipped'
  return planToday ? (planToday === 'Rest' ? 'Rest day planned' : planToday) : 'Nothing planned'
}
export const offDayWorkout = (status, date) => ({ workout_date: date, status, name: status === 'rest' ? 'Rest day' : 'Skipped', kind: 'other' })

export function weightHistory(healthLogs, last = 40) {
  const weights = healthLogs.filter((h) => h.weight_kg != null).sort((a, b) => compareText(a.log_date, b.log_date))
  return { weights, latest: weights.at(-1) ?? null, series: weights.slice(-last).map((h) => ({ label: fmtDay(h.log_date, 'd MMM'), kg: Number(h.weight_kg) })) }
}
export function workoutMeta(x, sets) {
  return [
    fmtDay(x.workout_date),
    x.duration_minutes && fmtDuration(x.duration_minutes),
    sets.length && `${setCountText(sets)} · ${formatNumber(Math.round(volume(sets)))} kg`,
    x.cardio_minutes && `cardio ${fmtDuration(x.cardio_minutes)}${x.cardio_distance_km ? ` / ${x.cardio_distance_km} km` : ''}`,
  ].filter(Boolean).join(' · ')
}
export const measurementLine = (m) => [['Chest', m.chest_cm], ['Waist', m.waist_cm], ['Hips', m.hips_cm], ['Arm', m.arm_cm], ['Thigh', m.thigh_cm], ['BF%', m.body_fat_pct]].filter(([, v]) => v != null).map(([k, v]) => `${k} ${v}`).join(' · ')
export const sortedHistory = (workouts) => [...workouts].sort((a, b) => compareText(b.workout_date + b.created_at, a.workout_date + a.created_at))
export function exerciseGroups(exercises) {
  const lib = [...exercises].sort((a, b) => compareNames(a.name, b.name))
  return { lib, groups: [...new Set(lib.map((e) => e.muscle_group || 'Other'))].map((g) => ({ group: g, items: lib.filter((e) => (e.muscle_group || 'Other') === g) })) }
}

/** The dashboard's one-word gym status for today: Done / Rest day / Skipped / Planned / Not planned. */
export function gymStatus(todays, planned) {
  if (todays.some((x) => x.status === 'completed')) return 'Done'
  if (todays.some((x) => x.status === 'rest') || planned === 'rest') return 'Rest day'
  if (todays.some((x) => x.status === 'skipped')) return 'Skipped'
  return planned ? 'Planned' : 'Not planned'
}

// ---- measurement form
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

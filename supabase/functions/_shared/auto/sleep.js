// GENERATED from packages/core/src/sleep.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
export { sleepMinutes } from '@lifetrack/utils'

/** Used until the user sets their own goal. Also the target the daily score has always used. */
export const DEFAULT_SLEEP_GOAL_MINUTES = 450
export const MIN_SLEEP_GOAL_MINUTES = 240
export const MAX_SLEEP_GOAL_MINUTES = 720

/** The goal is kept in the `habit_prefs` settings blob, so it syncs across devices without a schema change. */
export const sleepGoalOf = (settings) => {
  const v = Number(settings?.habit_prefs?.sleep_goal_minutes)
  return v >= MIN_SLEEP_GOAL_MINUTES && v <= MAX_SLEEP_GOAL_MINUTES ? v : DEFAULT_SLEEP_GOAL_MINUTES
}

const toMinutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const DAY_MINUTES = 1440
const clock = (minutes) => {
  const m = ((Math.round(minutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/**
 * Mean and spread (minutes) of clock times treated as points on a 24-hour circle, so 23:30 and 00:30 are an hour apart and average to midnight.
 * The spread is the circular standard deviation; `mean` is null when the times point nowhere (evenly spread round the clock).
 */
export function circularTimeStats(times) {
  const angles = times.map((t) => (toMinutes(t) / DAY_MINUTES) * 2 * Math.PI)
  const x = angles.reduce((a, v) => a + Math.cos(v), 0) / angles.length
  const y = angles.reduce((a, v) => a + Math.sin(v), 0) / angles.length
  const length = Math.min(1, Math.hypot(x, y))
  if (length < 1e-6) return { mean: null, spread: DAY_MINUTES / 2 }
  const spread = Math.min(DAY_MINUTES / 2, (Math.sqrt(-2 * Math.log(length)) * DAY_MINUTES) / (2 * Math.PI))
  return { mean: (Math.atan2(y, x) / (2 * Math.PI)) * DAY_MINUTES, spread: Math.round(spread) || 0 } // `|| 0`: identical times give -0
}

/** A spread of this many minutes or more scores 0. */
export const MAX_SCORED_SPREAD_MINUTES = 120

/**
 * How regular sleep has been: average bedtime and wake time, how much each varies (circular standard deviation, minutes), a 0-100 score and a word
 * for it, and how many logged nights met the goal. Score and word follow whichever of the two times varies more: 0 minutes is 100, 30 is 75
 * ("Very regular" up to there), 60 is 50 ("Fairly regular" up to there), 120 or more is 0. `logs` are health logs. Needs three timed nights,
 * because a "consistency" from one or two means nothing.
 */
export function sleepConsistency(logs, { goalMinutes = DEFAULT_SLEEP_GOAL_MINUTES } = {}) {
  const timed = logs.filter((l) => l.bedtime && l.wake_time)
  const slept = logs.filter((l) => l.sleep_minutes != null)
  const nightsMetGoal = slept.filter((l) => l.sleep_minutes >= goalMinutes).length
  const base = { nights: timed.length, nightsLogged: slept.length, nightsMetGoal }
  if (timed.length < 3) return { ...base, avgBedtime: null, avgWake: null, spreadMinutes: null, wakeSpreadMinutes: null, score: null, label: null }
  const bed = circularTimeStats(timed.map((l) => l.bedtime))
  const wake = circularTimeStats(timed.map((l) => l.wake_time))
  const worst = Math.max(bed.spread, wake.spread)
  return {
    ...base,
    avgBedtime: bed.mean == null ? null : clock(bed.mean),
    avgWake: wake.mean == null ? null : clock(wake.mean),
    spreadMinutes: bed.spread,
    wakeSpreadMinutes: wake.spread,
    score: Math.round(100 * Math.max(0, 1 - worst / MAX_SCORED_SPREAD_MINUTES)),
    label: worst <= 30 ? 'Very regular' : worst <= 60 ? 'Fairly regular' : 'Irregular',
  }
}

/** Average energy (1–5) over logs that have one; null when none do. */
export function averageEnergy(logs) {
  const vals = logs.filter((l) => l.energy_level != null).map((l) => l.energy_level)
  return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null
}

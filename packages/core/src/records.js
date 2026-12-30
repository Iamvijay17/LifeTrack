// Personal records and per-exercise progress. Computed from logged sets (nothing extra is stored), so editing a workout corrects them.
import { compareNames, compareText, plural } from '@lifetrack/utils'
import { countingSets } from './workoutSets'

/** Sets of completed workouts, oldest first, each with its workout date. Warm-ups and sets with no reps never count. */
function countedSets(logs, workouts) {
  const dates = new Map(workouts.filter((w) => w.status === 'completed').map((w) => [w.id, w.workout_date]))
  return countingSets(logs)
    .filter((l) => dates.has(l.workout_id) && Number(l.reps) > 0)
    .map((l) => ({ name: l.exercise_name, reps: Number(l.reps), weight: Number(l.weight_kg) || 0, date: dates.get(l.workout_id) }))
    .sort((a, b) => compareText(a.date, b.date))
}

/** A heavier set beats a lighter one; at the same weight more reps win (so bodyweight exercises get a record too). */
const beats = (s, best) => s.weight > best.weight || (s.weight === best.weight && s.reps > best.reps)

/** Each exercise's best set and most recent training date; the most recently set records come first. */
export function personalRecords(logs, workouts) {
  const best = new Map()
  for (const s of countedSets(logs, workouts)) {
    const cur = best.get(s.name)
    if (!cur) best.set(s.name, { name: s.name, weight: s.weight, reps: s.reps, date: s.date, sessions: new Set([s.date]), last: s.date })
    else {
      cur.sessions.add(s.date)
      cur.last = s.date
      if (beats(s, cur)) Object.assign(cur, { weight: s.weight, reps: s.reps, date: s.date })
    }
  }
  return [...best.values()]
    .map(({ sessions, ...r }) => ({ ...r, sessions: sessions.size }))
    .sort((a, b) => compareText(b.date, a.date) || compareNames(a.name, b.name))
}

/** One point per training day for an exercise: its heaviest set, its top reps and total volume. */
export function exerciseProgress(logs, workouts, name) {
  const byDay = new Map()
  for (const s of countedSets(logs, workouts)) {
    if (s.name !== name) continue
    const d = byDay.get(s.date) ?? { date: s.date, weight: 0, reps: 0, volume: 0 }
    d.weight = Math.max(d.weight, s.weight)
    d.reps = Math.max(d.reps, s.reps)
    d.volume += s.reps * s.weight
    byDay.set(s.date, d)
  }
  return [...byDay.values()]
}

export const recordText = (r) => (r.weight > 0 ? `${r.weight} kg × ${r.reps}` : plural(r.reps, 'rep'))

// ------------------------------------------------- estimated one-rep max
export const MAX_ESTIMATE_REPS = 12 // the formula drifts too far above this

/** Epley estimate of a one-rep max in kg: weight × (1 + reps / 30). One rep is the weight itself. null: bodyweight, empty, or too many reps. */
export function estimatedOneRepMax(weight, reps) {
  const w = Number(weight), r = Number(reps)
  if (!(w > 0) || !Number.isFinite(w) || !(r >= 1) || r > MAX_ESTIMATE_REPS) return null
  return r === 1 ? w : w * (1 + r / 30)
}

const round1 = (n) => Math.round(n * 10) / 10

/** Each exercise's best estimate, by name: { value (kg, 1 decimal), weight, reps, date }. On a tie the earliest set keeps it. */
export function bestEstimates(logs, workouts) {
  const best = new Map()
  for (const s of countedSets(logs, workouts)) {
    const raw = estimatedOneRepMax(s.weight, s.reps)
    if (raw != null && raw > (best.get(s.name)?.raw ?? 0)) best.set(s.name, { raw, weight: s.weight, reps: s.reps, date: s.date })
  }
  return new Map([...best].map(([name, { raw, ...b }]) => [name, { value: round1(raw), ...b }]))
}

/** The best estimate of each training day for an exercise, oldest first. Days without a set that allows an estimate are left out. */
export function estimateHistory(logs, workouts, name) {
  const byDay = new Map()
  for (const s of countedSets(logs, workouts)) {
    const raw = s.name === name ? estimatedOneRepMax(s.weight, s.reps) : null
    if (raw != null) byDay.set(s.date, Math.max(byDay.get(s.date) ?? 0, raw))
  }
  return [...byDay].map(([date, raw]) => ({ date, estimate: round1(raw) }))
}

export const estimateText = (e) => `Est. 1RM ${e.value} kg`

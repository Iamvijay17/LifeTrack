import { fmtDay } from '@lifetrack/utils'
import { bestEstimates, estimateHistory, exerciseProgress, MAX_ESTIMATE_REPS, recordText } from '@lifetrack/core/records'
import type { RowOf } from '../../data/rows'

export type ProgressMetric = 'weight' | 'volume' | 'reps' | 'estimate'
/** The same four choices, in the same order, as the web's Progress tab. */
export const PROGRESS_METRICS: { value: ProgressMetric; label: string; unit: string }[] = [
  { value: 'weight', label: 'Top weight', unit: 'kg' },
  { value: 'volume', label: 'Volume', unit: 'kg' },
  { value: 'reps', label: 'Top reps', unit: 'reps' },
  { value: 'estimate', label: 'Est. 1RM', unit: 'kg' },
]

/** What to show first: weight, or reps for an exercise done without weight (its weight line would lie flat at 0). */
export const firstMetric = (record?: { weight: number }): ProgressMetric => (record && !(record.weight > 0) ? 'reps' : 'weight')

/** Everything the progress sheet shows for one exercise. `emptyText` is set when there are too few days for a line. */
export function progressView(logs: RowOf<'exercise_logs'>[], workouts: RowOf<'workouts'>[], exercise: string, metric: ProgressMetric) {
  const estimating = metric === 'estimate'
  const { label, unit } = PROGRESS_METRICS.find((m) => m.value === metric)!
  const days: { date: string; weight?: number; volume?: number; reps?: number; estimate?: number }[] = estimating ? estimateHistory(logs, workouts, exercise) : exerciseProgress(logs, workouts, exercise)
  // Volume adds up fractions of a kilo (3 × 22.1), so it is rounded for display.
  const points = days.map((d) => ({ label: fmtDay(d.date, 'd MMM'), value: Math.round((d[metric] ?? 0) * 10) / 10 }))
  const emptyText = points.length >= 2 ? null
    : estimating ? `Log a weighted set of 1–${MAX_ESTIMATE_REPS} reps on two or more days to see a trend.`
      : 'Train this exercise on two or more days to see a trend.'
  const latest = points.at(-1)
  const summary = latest
    ? `${exercise}, ${label}, ${points.length} training ${points.length === 1 ? 'day' : 'days'}. Latest ${estimating ? 'estimated one-rep max ' : ''}${latest.value} ${unit} on ${latest.label}.`
    : ''
  const best = estimating ? bestEstimates(logs, workouts).get(exercise) : undefined
  const note = estimating
    ? `${best ? `Best: ${best.value} kg, from ${recordText(best)} on ${fmtDay(best.date, 'd MMM yyyy')}. ` : ''}An estimate of the most you could lift once (Epley formula, sets of 1–${MAX_ESTIMATE_REPS} reps), not a tested maximum.`
    : null
  return { points, unit, emptyText, summary, note }
}

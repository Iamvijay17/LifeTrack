import { describe, expect, it } from 'vitest'
import { bestEstimates, estimatedOneRepMax, estimateHistory, estimateText } from '../src/records'

describe('estimatedOneRepMax (Epley)', () => {
  it('weight × (1 + reps / 30), and one rep is the weight itself', () => {
    expect(estimatedOneRepMax(60, 10)).toBeCloseTo(80)
    expect(estimatedOneRepMax('100', '5')).toBeCloseTo(116.667, 2) // numeric columns arrive as text
    expect(estimatedOneRepMax(140, 1)).toBe(140)
    expect(estimatedOneRepMax(50, 12)).toBeCloseTo(70)
  })
  it('gives nothing for bodyweight, empty or zero sets, or more than 12 reps', () => {
    for (const [w, r] of [[0, 10], [null, 10], ['', 5], [-20, 5], [60, 0], [60, null], [60, ''], [60, 13], [undefined, undefined], [NaN, 5], [Infinity, 5]])
      expect(estimatedOneRepMax(w, r)).toBeNull()
  })
})

describe('best estimate per exercise and its history', () => {
  const workouts = [
    { id: 'w1', status: 'completed', workout_date: '2026-10-01' },
    { id: 'w2', status: 'completed', workout_date: '2026-10-08' },
    { id: 'w3', status: 'skipped', workout_date: '2026-10-09' },
    { id: 'w4', status: 'completed', workout_date: '2026-10-15' },
  ]
  const set = (workout_id, exercise_name, reps, weight_kg) => ({ workout_id, exercise_name, reps, weight_kg })
  const logs = [
    set('w2', 'Bench', 1, '80'), set('w1', 'Bench', 10, '70'), set('w1', 'Bench', 5, '75'), set('w2', 'Bench', 8, '65'), set('w3', 'Bench', 5, '200'),
    set('w4', 'Bench', 20, '60'), set('w1', 'Pull-up', 10, 0), set('w1', 'Row', 10, '60'), set('w2', 'Row', 10, '60'),
  ]
  it('can come from a lighter set than the record, only from completed workouts, and the first of equals keeps it', () => {
    const best = bestEstimates(logs, workouts)
    expect(best.get('Bench')).toEqual({ value: 93.3, weight: 70, reps: 10, date: '2026-10-01' })
    expect(best.get('Row').date).toBe('2026-10-01')
    expect(best.has('Pull-up')).toBe(false)
    expect(bestEstimates([], workouts).size).toBe(0)
  })
  it('history has one point per day that allows an estimate, oldest first', () => {
    expect(estimateHistory(logs, workouts, 'Bench')).toEqual([{ date: '2026-10-01', estimate: 93.3 }, { date: '2026-10-08', estimate: 82.3 }])
    expect(estimateHistory(logs, workouts, 'Pull-up')).toEqual([])
  })
  it('is labelled as an estimate', () => expect(estimateText({ value: 93.3 })).toBe('Est. 1RM 93.3 kg'))
})

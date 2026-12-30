import { afterEach, describe, expect, it } from 'vitest'
import { getDisplayPrefs, setDisplayPrefs } from '@lifetrack/utils'
import { firstMetric, progressView } from '../src/features/fitness/exerciseProgressView'
import { rowOf } from './rows'

const workouts = [
  rowOf('workouts', { id: 'w1', status: 'completed', workout_date: '2026-11-01' }),
  rowOf('workouts', { id: 'w2', status: 'completed', workout_date: '2026-11-08' }),
  rowOf('workouts', { id: 'w3', status: 'skipped', workout_date: '2026-11-15' }),
]
const set = (workout_id: string, exercise_name: string, reps: number, weight_kg: string) => // a numeric column can come as text
  rowOf('exercise_logs', { workout_id, exercise_name, reps, weight_kg: weight_kg as unknown as number })
const logs = [
  set('w2', 'Bench', 8, '62.5'), set('w1', 'Bench', 10, '60'), set('w1', 'Bench', 12, '50'), set('w3', 'Bench', 1, '200'),
  set('w1', 'Pull-up', 8, '0'), set('w2', 'Pull-up', 10, '0'),
  set('w1', 'Curl', 3, '22.1'),
]
const values = (name: string, metric: any) => progressView(logs, workouts, name, metric).points.map((p) => p.value)

describe('exercise progress on the phone', () => {
  const before = getDisplayPrefs()
  afterEach(() => { setDisplayPrefs(before) })

  it('gives one value per completed training day, oldest first, for each choice', () => {
    expect(values('Bench', 'weight')).toEqual([60, 62.5])
    expect(values('Bench', 'volume')).toEqual([1200, 500])
    expect(values('Bench', 'reps')).toEqual([12, 8])
    expect(values('Bench', 'estimate')).toEqual([80, 79.2])
  })
  it('says the latest value for a screen reader, with its unit and day', () => {
    expect(progressView(logs, workouts, 'Bench', 'reps').summary).toBe('Bench, Top reps, 2 training days. Latest 8 reps on 8 Nov.')
    expect(progressView(logs, workouts, 'Bench', 'estimate').summary).toBe('Bench, Est. 1RM, 2 training days. Latest estimated one-rep max 79.2 kg on 8 Nov.')
    expect(progressView(logs, workouts, 'Curl', 'weight').summary).toContain('1 training day.')
  })
  it('follows the chosen date format', () => {
    setDisplayPrefs({ date: 'dmy' })
    expect(progressView(logs, workouts, 'Bench', 'weight').points.map((p) => p.label)).toEqual(['01/11', '08/11'])
  })
  it('rounds the fractions a volume adds up', () => expect(values('Curl', 'volume')).toEqual([66.3]))
  it('asks for a second day, or for sets that allow an estimate', () => {
    expect(progressView(logs, workouts, 'Bench', 'weight').emptyText).toBeNull()
    expect(progressView(logs, workouts, 'Curl', 'weight').emptyText).toBe('Train this exercise on two or more days to see a trend.')
    expect(progressView(logs, workouts, 'Pull-up', 'reps').emptyText).toBeNull()
    expect(progressView(logs, workouts, 'Pull-up', 'estimate')).toMatchObject({ points: [], summary: '', emptyText: 'Log a weighted set of 1–12 reps on two or more days to see a trend.' })
  })
  it('explains the estimate, and only the estimate, with the set it came from', () => {
    expect(progressView(logs, workouts, 'Bench', 'weight').note).toBeNull()
    expect(progressView(logs, workouts, 'Bench', 'estimate').note).toMatch(/^Best: 80 kg, from 60 kg × 10 on 1 Nov 2026\. An estimate .* not a tested maximum\.$/)
    expect(progressView(logs, workouts, 'Pull-up', 'estimate').note).toMatch(/^An estimate /)
  })
  it('starts on reps when the exercise has no weight', () => {
    expect(firstMetric({ weight: 60 })).toBe('weight')
    expect(firstMetric({ weight: 0 })).toBe('reps')
    expect(firstMetric(undefined)).toBe('weight')
  })
})

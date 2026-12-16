import { describe, expect, it } from 'vitest'
import { sleepDetailsToForm, sleepDetailsToPayload } from '@lifetrack/utils'
import {
  bmiOf,
  bodyPrefsOf,
  bodyPrefsPatch,
  bucketOf,
  filterHistory,
  healthRange,
  healthSeries,
  lastWaterEntry,
  paginate,
  qualitySummary,
  rangeSummary,
  targetProgress,
  weightAverages,
  weightTrend,
} from '../src/healthTracking'
import { circularTimeStats, sleepConsistency } from '../src/sleep'

const TODAY = '2026-11-30' // a Monday
const log = (log_date, o = {}) => ({ log_date, sleep_minutes: null, water_ml: 0, steps: 0, energy_level: null, weight_kg: null, notes: '', ...o })

describe('ranges and series', () => {
  it('builds preset and custom ranges', () => {
    expect(healthRange('7d', TODAY)).toEqual({ from: '2026-11-24', to: TODAY, days: 7 })
    expect(healthRange('1y', TODAY).days).toBe(365)
    expect(healthRange('custom', TODAY, { from: '2026-11-10', to: '2026-11-01' })).toEqual({ from: '2026-11-01', to: '2026-11-10', days: 10 })
    expect(healthRange('custom', TODAY, { from: '', to: TODAY }).days).toBe(30)
    expect(healthRange('custom', TODAY, { from: '1990-01-01', to: TODAY }).days).toBe(1830)
    expect([7, 45, 46, 214, 215].map(bucketOf)).toEqual(['day', 'day', 'week', 'week', 'month'])
  })
  it('keeps unlogged days as gaps and counts cardio steps once', () => {
    const logs = [log('2026-11-30', { sleep_minutes: 420, steps: 1000, water_ml: 500 })]
    const workouts = [{ workout_date: '2026-11-29', cardio: [] }]
    const rows = healthSeries(logs, { from: '2026-11-28', to: TODAY, workouts })
    expect(rows.map((r) => r.sleep)).toEqual([null, null, 7])
    expect(rows[0]).toMatchObject({ water: null, steps: null, quality: null, weight: null, energy: null })
    expect(rows[2].steps).toBe(1000)
  })
  it('averages logged days within a week or month', () => {
    const logs = [log('2026-09-01', { sleep_minutes: 360, weight_kg: '80' }), log('2026-09-03', { sleep_minutes: 480 }), log('2026-11-01', { sleep_minutes: 600 })]
    const weekly = healthSeries(logs, { from: '2026-09-01', to: TODAY })
    expect(weekly[0]).toMatchObject({ sleep: 7, weight: 80 })
    const monthly = healthSeries(logs, { from: '2025-12-01', to: TODAY })
    expect(monthly.at(-3)).toMatchObject({ d: '2026-09-01', sleep: 7 })
    expect(rangeSummary(logs, { from: '2026-09-01', to: TODAY, goalMinutes: 450 })).toMatchObject({ sleep: { average: 8, days: 3 }, nightsMetGoal: 2, steps: { average: null, days: 0 } })
  })
})

describe('sleep quality', () => {
  it('compares nights by rating and waits for enough of them', () => {
    const logs = [4, 4, 2, 5, null].map((q, i) => log(`2026-11-0${i + 1}`, { sleep_quality: q, sleep_minutes: 400 + i * 10, energy_level: i === 0 ? 4 : null }))
    expect(qualitySummary(logs)).toMatchObject({ rated: 4, enough: false, average: 3.8 })
    const s = qualitySummary([...logs, log('2026-11-09', { sleep_quality: 4 })])
    expect(s.enough).toBe(true)
    expect(s.byQuality.find((g) => g.quality === 4)).toEqual({ quality: 4, nights: 3, avgMinutes: 405, sleepNights: 2, avgEnergy: 4, energyNights: 1 })
  })
  it('sends only fields with a value, or ones the stored row already has', () => {
    const blank = sleepDetailsToForm(null)
    expect(sleepDetailsToPayload(blank)).toEqual({})
    expect(sleepDetailsToPayload({ ...blank, sleep_quality: '5', awake_minutes: '0' })).toEqual({ sleep_quality: 5, awake_minutes: 0 })
    expect(sleepDetailsToPayload(blank, { sleep_quality: 3, sleep_disturbances: ['Noise'] })).toEqual({ sleep_quality: null, sleep_disturbances: [] })
  })
})

describe('regularity', () => {
  it('treats wake-up times either side of midnight as close', () => {
    expect(circularTimeStats(['23:50', '00:10']).spread).toBe(10)
    const r = sleepConsistency(['23:30', '23:50', '00:30'].map((wake_time) => ({ bedtime: '15:00', wake_time })))
    expect(r.avgWake).toBe('23:57')
    expect(r.spreadMinutes).toBe(0)
    expect(r.wakeSpreadMinutes).toBeLessThan(30)
  })
  it('scores by whichever time varies more', () => {
    const steady = sleepConsistency([1, 2, 3].map(() => ({ bedtime: '23:00', wake_time: '07:00' })))
    expect(steady).toMatchObject({ score: 100, label: 'Very regular' })
    const wakes = sleepConsistency(['05:00', '08:00', '11:00'].map((wake_time) => ({ bedtime: '23:00', wake_time })))
    expect(wakes).toMatchObject({ spreadMinutes: 0, score: 0, label: 'Irregular' })
  })
})

describe('history', () => {
  const logs = [log('2026-11-01', { sleep_minutes: 500, sleep_quality: 4 }), log('2026-11-02', { sleep_minutes: 300, notes: ' ' }), log('2026-11-03', { water_ml: 100 })]
  const dates = (f) => filterHistory(logs, f, { goalMinutes: 450 }).map((h) => h.log_date.slice(8))
  it('filters by date, quality, goal and logged data, newest first', () => {
    expect(dates({})).toEqual(['03', '02', '01'])
    expect(dates({ from: '2026-11-02', to: '2026-11-02' })).toEqual(['02'])
    expect(dates({ quality: '4' })).toEqual(['01'])
    expect(dates({ goal: 'met' })).toEqual(['01'])
    expect(dates({ goal: 'missed' })).toEqual(['02'])
    expect(dates({ has: 'water' })).toEqual(['03'])
    expect(dates({ has: 'notes' })).toEqual([])
  })
  it('clamps the page', () => {
    expect(paginate([1, 2, 3], 9, 2)).toEqual({ rows: [3], page: 1, pages: 2, total: 3 })
    expect(paginate([], 0)).toEqual({ rows: [], page: 0, pages: 1, total: 0 })
  })
})

describe('body', () => {
  it('computes BMI only with both values', () => {
    expect(bmiOf('70', 175)).toMatchObject({ value: 22.9, category: 'Healthy range' })
    expect(bmiOf(95, 175).category).toBe('Obesity range')
    expect(bmiOf(null, 175)).toBeNull()
    expect(bmiOf(70, null)).toBeNull()
  })
  it('validates body goals, keeps other preferences and remembers the starting weight', () => {
    const settings = { habit_prefs: { sleep_goal_minutes: 480 } }
    const prefs = bodyPrefsPatch(settings, { height_cm: '175', target_weight_kg: '70', target_date: '2027-01-01' }, '80')
    expect(prefs.sleep_goal_minutes).toBe(480)
    expect(prefs.body).toEqual({ height_cm: 175, target_weight_kg: 70, target_date: '2027-01-01', start_weight_kg: 80 })
    expect(bodyPrefsPatch({ habit_prefs: prefs }, { target_weight_kg: '70' }, 75).body.start_weight_kg).toBe(80)
    expect(bodyPrefsPatch({ habit_prefs: prefs }, { target_weight_kg: '68' }, 75).body.start_weight_kg).toBe(75)
    expect(bodyPrefsPatch({ habit_prefs: prefs }, {}, 75).body).toEqual({ height_cm: null, target_weight_kg: null, target_date: null, start_weight_kg: null })
    expect(() => bodyPrefsPatch(settings, { height_cm: '20' }, null)).toThrow(/Height/)
    expect(bodyPrefsOf({ habit_prefs: { body: { height_cm: 5 } } }).heightCm).toBeNull()
  })
  it('measures progress both ways and never past the ends', () => {
    const at = (kg, targetKg, startKg) => targetProgress([log('2026-11-30', { weight_kg: kg })], { targetKg, startKg, targetDate: '2026-12-10' }, TODAY)
    expect(at(75, 70, 80)).toMatchObject({ percent: 50, remaining: 5, reached: false, daysLeft: 10 })
    expect(at(69, 70, 80)).toMatchObject({ percent: 100, remaining: 0, reached: true })
    expect(at(85, 70, 80).percent).toBe(0)
    expect(at(62, 65, 60).percent).toBe(40)
    expect(targetProgress([], { targetKg: 70 }, TODAY)).toBeNull()
  })
  it('compares weekly averages, not single readings', () => {
    const logs = [log('2026-10-29', { weight_kg: 82 }), log('2026-10-31', { weight_kg: 80 }), log('2026-11-27', { weight_kg: 79 }), log('2026-11-30', { weight_kg: 80 })]
    expect(weightTrend(logs, TODAY)).toEqual({ weekAverage: 79.5, monthAverage: 79.5, change: -1.5 })
    expect(weightTrend([logs[3]], TODAY).change).toBeNull()
    expect(weightAverages(logs, { by: 'month' })).toEqual([{ start: '2026-10-01', kg: 81, weighIns: 2 }, { start: '2026-11-01', kg: 79.5, weighIns: 2 }])
  })
})

describe('water undo', () => {
  it('picks the entry created last on that day', () => {
    const rows = [{ id: 'a', log_date: TODAY, log_time: '23:00', created_at: '1' }, { id: 'b', log_date: TODAY, log_time: '06:00', created_at: '2' }, { id: 'c', log_date: '2026-11-29', created_at: '3' }]
    expect(lastWaterEntry(rows, TODAY).id).toBe('b')
    expect(lastWaterEntry([], TODAY)).toBeNull()
  })
})

describe('regressions', () => {
  it('the range average of sleep converts back to the right minutes', () => {
    const { sleep } = rangeSummary([{ log_date: '2026-11-02', sleep_minutes: 440 }], { from: '2026-11-01', to: '2026-11-02', goalMinutes: 450 })
    expect(Math.round(sleep.average * 60)).toBe(440)
  })
})

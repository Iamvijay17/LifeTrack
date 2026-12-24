import { describe, expect, it } from 'vitest'
import { averageWater, foodBucket, foodPeriod, loggedDaysText, onCalorieTarget } from '../src/nutritionReport'
import { buildInsightsReport, periodFor } from '../src/insights'
import { buildReport, reportToRows } from '../src/report'
import { healthLogsWithDrinks } from '../src/nutrition'

const TODAY = '2026-11-18' // Wednesday
let n = 0
const ate = (date, kcal, protein_g = 0, meal_type = 'lunch') => ({ id: `f${n++}`, log_date: date, meal_type, name: 'Meal', kcal, protein_g, carbs_g: 0, fat_g: 0, fiber_g: 0 })
const water = (date, water_ml) => ({ id: `h${date}`, log_date: date, water_ml })
const targets = { calorie_goal: 2000, protein_goal_g: 100 }
const range = { from: '2026-11-16', to: '2026-11-22', today: TODAY }

describe('foodPeriod', () => {
  it('averages logged days only: a day with nothing logged is not zero', () => {
    const f = foodPeriod({ foodLogs: [ate('2026-11-10', 1800, 60), ate('2026-11-10', 200, 20), ate('2026-11-12', 1000, 40)], from: '2026-11-09', to: '2026-11-15', today: TODAY })
    expect(f).toMatchObject({ kcalAvg: 1500, proteinAvg: 60, loggedDays: 2, days: 6 }) // the 9th is before the first entry ever
    expect(f.daily.map((d) => d.kcal)).toEqual([null, 2000, null, 1000, null, null, null])
  })
  it("today's unfinished day never lowers an average, and future days do not exist", () => {
    const f = foodPeriod({ foodLogs: [ate('2026-11-16', 2000, 100), ate('2026-11-17', 1800, 90), ate(TODAY, 300, 5), ate('2026-11-20', 9000)], healthLogs: [water('2026-11-17', 3000), water(TODAY, 250)], ...range })
    expect(f).toMatchObject({ kcalAvg: 1900, proteinAvg: 95, waterAvgMl: 3000, loggedDays: 3, days: 3 })
    expect(f.daily).toHaveLength(3)
  })
  it('an empty today is not a missed day', () => {
    expect(foodPeriod({ foodLogs: [ate('2026-11-16', 2000)], ...range })).toMatchObject({ loggedDays: 1, days: 2 })
  })
  it('uses today when it is the only day there is, but does not judge its calories yet', () => {
    const f = foodPeriod({ foodLogs: [ate(TODAY, 2000, 40)], nutritionSettings: targets, from: TODAY, to: TODAY, today: TODAY })
    expect(f.kcalAvg).toBe(2000)
    expect(f.calorieDays).toEqual({ hit: 0, of: 0, rate: null })
    expect(f.proteinDays.rate).toBeNull()
  })
  it('days on target: calories within 10% either way, protein and water at or above', () => {
    const f = foodPeriod({
      foodLogs: [ate('2026-11-14', 1800, 100), ate('2026-11-15', 2201, 99.9), ate('2026-11-16', 2200, 120), ate('2026-11-17', 1000, 10), ate(TODAY, 2000, 110)],
      healthLogs: [water('2026-11-15', 2999), water('2026-11-16', 3000), water(TODAY, 3500)],
      nutritionSettings: targets, waterGoalMl: 3000, from: '2026-11-14', to: TODAY, today: TODAY,
    })
    expect(f.calorieDays).toEqual({ hit: 2, of: 4, rate: 0.5 }) // today can still go past the target
    expect(f.proteinDays).toEqual({ hit: 3, of: 5, rate: 0.6 }) // today's target is already reached
    expect(f.waterDays).toEqual({ hit: 2, of: 3, rate: 2 / 3 })
    expect([1799, 1800, 2200, 2201].map((k) => onCalorieTarget(k, 2000))).toEqual([false, true, true, false])
  })
  it('no target set is null, not 0%', () => {
    for (const nutritionSettings of [null, { calorie_goal: null, protein_goal_g: 0 }]) {
      const f = foodPeriod({ foodLogs: [ate('2026-11-16', 2000)], nutritionSettings, waterGoalMl: 0, ...range })
      expect(f).toMatchObject({ calorieDays: null, proteinDays: null, waterDays: null, goal: { kcal: null, protein: null, waterMl: null } })
    }
  })
  it('null before the first entry, for a future range and with nothing logged; a gap after it has no averages', () => {
    expect(foodPeriod({ foodLogs: [], healthLogs: [water('2026-11-16', 2000)], ...range })).toBeNull()
    expect(foodPeriod({ foodLogs: [ate('2026-11-16', 2000)], from: '2026-11-01', to: '2026-11-07', today: TODAY })).toBeNull()
    expect(foodPeriod({ foodLogs: [ate('2026-11-16', 2000)], from: '2026-12-01', to: '2026-12-07', today: TODAY })).toBeNull()
    expect(loggedDaysText(foodPeriod({ foodLogs: [ate('2026-11-01', 2000)], ...range, from: range.today, to: range.today }))).toBe('nothing logged yet today') // not "0 of 0"
    expect(foodPeriod({ foodLogs: [ate('2026-11-01', 2000)], ...range })).toMatchObject({ loggedDays: 0, days: 2, kcalAvg: null, proteinAvg: null, waterAvgMl: null })
  })
  it('a logged 0 kcal day is a real zero', () => {
    expect(foodPeriod({ foodLogs: [ate('2026-11-16', 0)], ...range }).kcalAvg).toBe(0)
  })
  it('buckets leave gaps and leave out an unfinished today', () => {
    const daily = [{ date: '2026-11-17', kcal: 2000, protein: 80, waterMl: null }, { date: TODAY, kcal: 100, protein: 1, waterMl: null }]
    expect(foodBucket(daily, TODAY)).toEqual({ kcal: 2000, protein: 80, waterMl: null })
    expect(foodBucket([daily[1]], TODAY).kcal).toBe(100)
  })
  it('average water counts days that have any', () => {
    expect(averageWater([water('2026-11-16', 2000), water('2026-11-17', 0), water(TODAY, 100)], TODAY)).toBe(2000)
    expect(averageWater([], TODAY)).toBeNull()
  })
})

describe('in the reports', () => {
  const raw = {
    tasks: [], habits: [], habit_logs: [], study_sessions: [], focus_sessions: [], workouts: [], transactions: [], goals: [], milestones: [],
    job_applications: [], application_history: [], interview_events: [],
    food_logs: [ate('2026-11-09', 2000, 100), ate('2026-11-16', 1000, 50), ate('2026-11-17', 2000, 110, 'dinner'), ate(TODAY, 100, 1), ate('2026-11-21', 5000)],
    nutrition_settings: [targets],
    // Drinks above the typed total win: the raw column is never read on its own.
    health_logs: healthLogsWithDrinks([water('2026-11-16', 500)], [{ log_date: '2026-11-16', amount_ml: 3000 }, { log_date: '2026-11-17', amount_ml: 2000 }]),
  }
  const settings = { timezone: 'Asia/Kolkata', workout_plan: {}, water_goal_ml: 3000 }
  const report = (d) => buildReport(d, range.from, range.to, { today: TODAY, settings, weekStartsOn: 1 })
  const insights = (d) => buildInsightsReport(d, { kind: 'week', range: periodFor('week', TODAY), today: TODAY, tz: 'Asia/Kolkata', waterGoalMl: 3000 })

  it('Reports and Insights show the same numbers', () => {
    const r = report(raw)
    const i = insights(raw)
    expect(r.food).toMatchObject({ kcalAvg: 1500, proteinAvg: 80, waterAvgMl: 2500, loggedDays: 3, days: 3, calorieDays: { hit: 1, of: 2 }, waterDays: { hit: 1, of: 2 } })
    expect(i.current.food).toEqual(r.food)
    expect(r.summary.waterAvgMl).toBe(2500)
    expect(i.current.health.waterAvgMl).toBe(2500)
    expect(i.notes.future).toBe(1)
    const row = (k) => i.comparison.find((x) => x.key === k)
    expect(row('kcalAvg')).toMatchObject({ cur: 1500, prev: 2000, verdict: 'changed' }) // eating less is neither better nor worse
    expect(row('waterGoal')).toMatchObject({ cur: 0.5, prev: null, verdict: 'unavailable' })
    expect(i.current.series.rows.map((x) => x.kcal)).toEqual([1000, 2000, 100])
  })
  it('the summary rows are filled, and blank without food', () => {
    const value = (rep, m) => reportToRows(rep, String).summary.find((x) => x.metric === m).value
    expect(value(report(raw), 'Average calories (kcal)')).toBe(1500)
    expect(value(report(raw), 'Days on calorie target')).toBe('1 of 2')
    const none = report({ ...raw, food_logs: undefined, nutrition_settings: undefined })
    expect(none.food).toBeNull()
    for (const m of ['Average calories (kcal)', 'Days food logged', 'Days on calorie target', 'Days water goal met']) expect(value(none, m)).toBe('')
    expect(none.daily.every((d) => d.kcal === null && d.waterMl === null)).toBe(true)
  })
  it('food never changes the daily score', () => {
    const scores = (d) => report(d).daily.map((x) => x.score)
    expect(scores(raw)).toEqual(scores({ ...raw, food_logs: [] }))
  })
  it('without food tables Insights says unavailable, never zero', () => {
    const i = insights({ ...raw, food_logs: undefined })
    expect(i.current.food).toBeNull()
    expect(i.comparison.filter((x) => x.group === 'Food & Nutrition').every((x) => x.cur === null && x.verdict === 'unavailable')).toBe(true)
  })
})

// GENERATED from packages/core/src/nutritionReport.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Food and water over a period, for Reports and Insights: one calculation, so both pages and their exports show the same numbers.
// The daily totals come from nutrition.js; this file only decides which days a figure is made of:
//   * a day with no food logged is "not logged" (null), never zero calories, and a day with no water recorded is unknown, not 0 ml;
//   * today is still open, so it never lowers an average or counts as a missed target (countsBy / settledScores follow the same rule).
import { eachDay } from '@lifetrack/utils'
import { averages, dailySeries, firstLogDate, goalsOf, mealDistribution } from './nutrition.js'
import { countsBy } from './streaks.js'

/** A day is on its calorie target within this share of it, either way: the target may be a floor for one person and a ceiling for another. */
export const CALORIE_TOLERANCE = 0.1
export const onCalorieTarget = (kcal, goal) => Math.abs(kcal - goal) <= goal * CALORIE_TOLERANCE + 1e-9

/** The recorded days an average is made of: those that are over, or today when it is the only one. Rows are `{ date, ... }`. */
export function settledDays(rows, today) {
  const over = rows.filter((r) => r.date < today)
  return over.length ? over : rows
}

/** Average water (ml) over the days that have any, from health logs that already include the logged drinks (healthLogsWithDrinks). */
export function averageWater(healthLogs, today) {
  const rows = settledDays(
    healthLogs.filter((h) => h.water_ml > 0).map((h) => ({ date: h.log_date, ml: Number(h.water_ml) })),
    today,
  )
  return rows.length ? rows.reduce((a, r) => a + r.ml, 0) / rows.length : null
}

const score = (rows, met) => {
  const hit = rows.filter(met).length
  return { hit, of: rows.length, rate: rows.length ? hit / rows.length : null }
}

/** "3 of 7 days logged". There are no days yet when the period is only today and nothing was eaten so far. */
export const loggedDaysText = (food) => (food.days ? `${food.loggedDays} of ${food.days} days logged` : 'nothing logged yet today')

/**
 * Food and water for from..to (cut at today), or null when no food had been logged by then. Water is read from `healthLogs`, which must already
 * carry the drinks (healthLogsWithDrinks). Targets are the ones set now: they keep no history. A target that is not set gives null, not 0%.
 *  - `loggedDays` of `days`: days with food, out of the days since the first ever entry (an empty today is not a missed day yet).
 *  - `calorieDays` / `proteinDays` / `waterDays`: `{ hit, of, rate }` over the days that have a record. Calories can still go past the target
 *    today, so today is left out of them; protein and water count today once the target is reached.
 */
export function foodPeriod({ foodLogs = [], healthLogs = [], nutritionSettings = null, waterGoalMl = null, from, to, today }) {
  const last = to > today ? today : to
  const first = firstLogDate(foodLogs)
  if (from > last || first == null || first > last) return null
  const goals = goalsOf(nutritionSettings)
  const goal = { kcal: goals.kcal > 0 ? goals.kcal : null, protein: goals.protein_g > 0 ? goals.protein_g : null, waterMl: waterGoalMl > 0 ? waterGoalMl : null }

  const water = new Map(healthLogs.filter((h) => h.water_ml > 0).map((h) => [h.log_date, Number(h.water_ml)]))
  const series = dailySeries(foodLogs, from, last).map((p) => ({ ...p, date: p.d }))
  const logged = series.filter((p) => p.logged)
  const avg = averages(settledDays(logged, today))
  const watered = eachDay(from, last).filter((d) => water.has(d)).map((d) => ({ date: d, ml: water.get(d) }))
  const waterAvg = averageWater(healthLogs.filter((h) => h.log_date >= from && h.log_date <= last), today)
  const metProtein = (p) => p.protein_g >= goal.protein
  const metWater = (w) => w.ml >= goal.waterMl

  return {
    loggedDays: logged.length,
    days: series.filter((p) => p.date >= first && countsBy(p.date, today, p.logged)).length,
    kcalAvg: avg.kcal,
    proteinAvg: avg.protein_g,
    waterAvgMl: waterAvg == null ? null : Math.round(waterAvg),
    goal,
    calorieDays: goal.kcal && score(logged.filter((p) => p.date < today), (p) => onCalorieTarget(p.kcal, goal.kcal)),
    proteinDays: goal.protein && score(logged.filter((p) => countsBy(p.date, today, metProtein(p))), metProtein),
    waterDays: goal.waterMl && score(watered.filter((w) => countsBy(w.date, today, metWater(w))), metWater),
    meals: mealDistribution(foodLogs, from, last),
    daily: series.map((p) => ({
      date: p.date,
      kcal: p.logged ? p.kcal : null,
      protein: p.logged ? p.protein_g : null,
      waterMl: water.get(p.date) ?? null,
    })),
  }
}

/** The averages of a chart bucket (a day, week or month) from `daily` rows of foodPeriod: null where nothing was recorded, never zero. */
export function foodBucket(rows, today) {
  const mean = (key) => {
    const days = settledDays(rows.filter((r) => r[key] != null), today)
    return days.length ? Math.round(days.reduce((a, r) => a + r[key], 0) / days.length) : null
  }
  return { kcal: mean('kcal'), protein: mean('protein'), waterMl: mean('waterMl') }
}

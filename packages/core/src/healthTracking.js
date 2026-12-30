// Pure Sleep & Health tracking logic shared by web and mobile: chart ranges, history filtering, sleep quality comparisons, body weight, BMI and
// water undo. No React, no Supabase. A day that was not logged is always a gap (null), never a zero.
import { addDays, compareText, diffDays, eachDay, fmtDay, isValidDay, monthStart, startOfWeek } from '@lifetrack/utils'
import { stepsForDay } from './fitness'

const round = (n, dp = 1) => (n == null ? null : Math.round(n * 10 ** dp) / 10 ** dp)
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null)

// ------------------------------------------------------------------ ranges
export const HEALTH_RANGES = [
  { value: '7d', label: '7 days', short: '7d', days: 7 },
  { value: '14d', label: '14 days', short: '14d', days: 14 },
  { value: '30d', label: '30 days', short: '30d', days: 30 },
  { value: '90d', label: '90 days', short: '90d', days: 90 },
  { value: '6m', label: '6 months', short: '6m', days: 183 },
  { value: '1y', label: '1 year', short: '1y', days: 365 },
  { value: 'custom', label: 'Custom', short: 'Custom', days: null },
]
export const MAX_RANGE_DAYS = 1830

/** { from, to, days } for a preset, or for `custom` {from,to} (swapped if reversed, capped at five years). Bad custom dates fall back to 30 days. */
export function healthRange(key, today, custom) {
  if (key === 'custom' && isValidDay(custom?.from) && isValidDay(custom?.to)) {
    let [from, to] = custom.from <= custom.to ? [custom.from, custom.to] : [custom.to, custom.from]
    if (diffDays(to, from) >= MAX_RANGE_DAYS) from = addDays(to, 1 - MAX_RANGE_DAYS)
    return { from, to, days: diffDays(to, from) + 1 }
  }
  const days = HEALTH_RANGES.find((r) => r.value === key)?.days ?? 30
  return { from: addDays(today, 1 - days), to: today, days }
}

/** Daily bars up to a month and a half, weekly averages up to seven months, monthly beyond. */
export const bucketOf = (days) => (days <= 45 ? 'day' : days <= 214 ? 'week' : 'month')
export const BUCKET_NOTE = { day: 'per day', week: 'weekly average of logged days', month: 'monthly average of logged days' }

const VALUES = {
  sleep: (h) => (h?.sleep_minutes != null ? h.sleep_minutes / 60 : null),
  quality: (h) => h?.sleep_quality ?? null,
  water: (h) => (h?.water_ml > 0 ? h.water_ml : null),
  energy: (h) => h?.energy_level ?? null,
  weight: (h) => (h?.weight_kg != null ? Number(h.weight_kg) : null),
}
const DECIMALS = { sleep: 1, quality: 1, water: 0, steps: 0, energy: 1, weight: 1 }
export const HEALTH_METRICS = Object.keys(DECIMALS)

/**
 * Chart rows for [from, to]: one per day, week or month. Each metric is the average over the days of that bucket that have it, else null.
 * Steps include the estimate from cardio workouts, exactly as the daily score and the steps card count them.
 * @param {any[]} logs
 * @param {{ from: string, to: string, workouts?: any[], weekStartsOn?: number }} range
 */
export function healthSeries(logs, { from, to, workouts = [], weekStartsOn = 1 }) {
  const byDate = new Map(logs.map((h) => [h.log_date, h]))
  const bucket = bucketOf(diffDays(to, from) + 1)
  const keyOf = (d) => (bucket === 'day' ? d : bucket === 'week' ? startOfWeek(d, weekStartsOn) : monthStart(d))
  const groups = new Map()
  for (const d of eachDay(from, to)) {
    const k = keyOf(d)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(d)
  }
  const cardioDays = new Set(workouts.map((w) => w.workout_date))
  const label = (k) => (bucket === 'month' ? fmtDay(k, 'MMM yy') : fmtDay(k, bucket === 'day' && diffDays(to, from) < 7 ? 'EEE' : 'd MMM'))
  return [...groups].map(([k, days]) => {
    const row = { d: days[0], label: label(k) }
    for (const [name, pick] of Object.entries(VALUES)) row[name] = round(mean(days.map((d) => pick(byDate.get(d))).filter((v) => v != null)), DECIMALS[name])
    const steps = days
      .map((d) => (byDate.has(d) || cardioDays.has(d) ? stepsForDay(byDate.get(d) ?? null, cardioDays.has(d) ? workouts : [], d) : 0))
      .filter((v) => v > 0)
    row.steps = round(mean(steps), 0)
    return row
  })
}

/**
 * Averages over the logged days of the range (not over the chart buckets, which would weight a thin week like a full one).
 * @param {any[]} logs
 * @param {{ from: string, to: string, workouts?: any[], goalMinutes: number }} range
 */
export function rangeSummary(logs, { from, to, workouts = [], goalMinutes }) {
  const inRange = logs.filter((h) => h.log_date >= from && h.log_date <= to)
  const out = {}
  for (const [name, pick] of Object.entries(VALUES)) {
    const values = inRange.map(pick).filter((v) => v != null)
    // Sleep is in hours and is turned back into minutes for display: one decimal would move 7h 20m to 7h 18m.
    out[name] = { average: round(mean(values), name === 'sleep' ? 2 : DECIMALS[name]), days: values.length }
  }
  const cardioDays = workouts.filter((w) => w.workout_date >= from && w.workout_date <= to).map((w) => w.workout_date)
  const byDate = new Map(inRange.map((h) => [h.log_date, h]))
  const steps = [...new Set([...byDate.keys(), ...cardioDays])].map((d) => stepsForDay(byDate.get(d) ?? null, workouts, d)).filter((v) => v > 0)
  out.steps = { average: round(mean(steps), 0), days: steps.length }
  out.nightsMetGoal = inRange.filter((h) => h.sleep_minutes != null && h.sleep_minutes >= goalMinutes).length
  return out
}

// ------------------------------------------------------------ sleep quality
/** Fewer rated nights than this and the comparisons are not shown: they would only be noise. */
export const MIN_RATED_NIGHTS = 5

/**
 * Nights grouped by quality rating, with the average sleep and next-day energy of each group (and how many nights stand behind each).
 * These are the person's own records side by side; they do not show that one causes the other.
 */
export function qualitySummary(logs) {
  const rated = logs.filter((h) => h.sleep_quality != null)
  const byQuality = [1, 2, 3, 4, 5]
    .map((quality) => {
      const group = rated.filter((h) => h.sleep_quality === quality)
      const slept = group.filter((h) => h.sleep_minutes != null).map((h) => h.sleep_minutes)
      const energy = group.filter((h) => h.energy_level != null).map((h) => h.energy_level)
      return { quality, nights: group.length, avgMinutes: round(mean(slept), 0), sleepNights: slept.length, avgEnergy: round(mean(energy)), energyNights: energy.length }
    })
    .filter((g) => g.nights > 0)
  return { rated: rated.length, average: round(mean(rated.map((h) => h.sleep_quality))), enough: rated.length >= MIN_RATED_NIGHTS, byQuality }
}

// ----------------------------------------------------------------- history
export const HISTORY_PAGE_SIZE = 14
export const HISTORY_METRIC_FILTERS = [
  { value: '', label: 'Any record' },
  { value: 'sleep', label: 'Has sleep' },
  { value: 'quality', label: 'Has sleep quality' },
  { value: 'water', label: 'Has water' },
  { value: 'steps', label: 'Has steps' },
  { value: 'energy', label: 'Has energy' },
  { value: 'weight', label: 'Has weight' },
  { value: 'notes', label: 'Has notes' },
]
const HAS = {
  sleep: (h) => h.sleep_minutes != null,
  quality: (h) => h.sleep_quality != null,
  water: (h) => h.water_ml > 0,
  steps: (h) => h.steps > 0,
  energy: (h) => h.energy_level != null,
  weight: (h) => h.weight_kg != null,
  notes: (h) => !!h.notes?.trim(),
}

/**
 * Newest first. filters: { from, to (yyyy-MM-dd, either optional), quality (1-5 or ''), goal ('met' | 'missed' | ''), has (HISTORY_METRIC_FILTERS) }.
 * A night with no sleep logged neither met nor missed the goal.
 * @template T
 * @param {T[]} logs
 * @param {{ from?: string, to?: string, quality?: string | number, goal?: string, has?: string }} [filters]
 * @param {{ goalMinutes?: number }} [opts]
 * @returns {T[]}
 */
export function filterHistory(logs, filters = {}, { goalMinutes } = {}) {
  const { from, to, quality, goal, has } = filters
  return logs
    .filter(
      (h) =>
        (!from || h.log_date >= from) &&
        (!to || h.log_date <= to) &&
        (!quality || h.sleep_quality === Number(quality)) &&
        (!goal || (h.sleep_minutes != null && (goal === 'met' ? h.sleep_minutes >= goalMinutes : h.sleep_minutes < goalMinutes))) &&
        (!has || HAS[has]?.(h)),
    )
    .sort((a, b) => compareText(b.log_date, a.log_date))
}

/** One page of a list; `page` is clamped, so a filter that shrinks the list never leaves an empty page. */
export function paginate(list, page, pageSize = HISTORY_PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(list.length / pageSize))
  const current = Math.min(Math.max(0, page), pages - 1)
  return { rows: list.slice(current * pageSize, (current + 1) * pageSize), page: current, pages, total: list.length }
}

// -------------------------------------------------------------------- body
export const HEIGHT_LIMITS_CM = [100, 250]
export const WEIGHT_LIMITS_KG = [20, 500]
const within = (v, [min, max]) => {
  const n = Number(v)
  return v !== null && v !== '' && v !== undefined && Number.isFinite(n) && n >= min && n <= max ? n : null
}

/** Height and weight target, kept in the `habit_prefs` settings blob (no schema change). Anything out of range reads as not set. */
export function bodyPrefsOf(settings) {
  const b = settings?.habit_prefs?.body ?? {}
  return {
    heightCm: within(b.height_cm, HEIGHT_LIMITS_CM),
    targetKg: within(b.target_weight_kg, WEIGHT_LIMITS_KG),
    targetDate: isValidDay(b.target_date) ? b.target_date : null,
    startKg: within(b.start_weight_kg, WEIGHT_LIMITS_KG),
  }
}

/**
 * Validates the body form (text values) and returns the new `habit_prefs`. The starting weight is the latest logged weight at the moment the target
 * is set or changed, so progress is measured from there.
 */
export function bodyPrefsPatch(settings, form, latestKg) {
  const read = (text, limits, name, unit) => {
    if (String(text ?? '').trim() === '') return null
    const n = within(text, limits)
    if (n == null) throw new Error(`${name}: enter ${limits[0]}–${limits[1]} ${unit}.`)
    return n
  }
  const height = read(form.height_cm, HEIGHT_LIMITS_CM, 'Height', 'cm')
  const target = read(form.target_weight_kg, WEIGHT_LIMITS_KG, 'Target weight', 'kg')
  const date = String(form.target_date ?? '').trim()
  if (date && !isValidDay(date)) throw new Error('Target date: use a real date.')
  const prev = bodyPrefsOf(settings)
  const keepStart = target != null && target === prev.targetKg && prev.startKg != null
  const body = {
    height_cm: height,
    target_weight_kg: target,
    target_date: target != null && date ? date : null,
    start_weight_kg: target == null ? null : keepStart ? prev.startKg : latestKg != null ? Number(latestKg) : null,
  }
  return { ...(settings?.habit_prefs ?? {}), body }
}

/** BMI to one decimal with the general adult WHO band, or null without both a height and a weight. */
export function bmiOf(weightKg, heightCm) {
  if (weightKg == null || !heightCm) return null
  const value = round(Number(weightKg) / (heightCm / 100) ** 2)
  const band = value < 18.5 ? 'Below 18.5' : value < 25 ? '18.5 to 24.9' : value < 30 ? '25 to 29.9' : '30 or above'
  const category = value < 18.5 ? 'Underweight range' : value < 25 ? 'Healthy range' : value < 30 ? 'Overweight range' : 'Obesity range'
  return { value, band, category }
}
export const BMI_NOTE =
  'BMI is a rough screening measure from height and weight. It does not measure body fat, and its ranges are general adult ones that do not fit everyone.'

const weighed = (logs) => logs.filter((h) => h.weight_kg != null).sort((a, b) => compareText(a.log_date, b.log_date))

/** Average weight per week or month (only periods with a weigh-in), oldest first. */
export function weightAverages(logs, { by = 'week', weekStartsOn = 1 } = {}) {
  const groups = new Map()
  for (const h of weighed(logs)) {
    const k = by === 'month' ? monthStart(h.log_date) : startOfWeek(h.log_date, weekStartsOn)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(Number(h.weight_kg))
  }
  return [...groups].map(([start, values]) => ({ start, kg: round(mean(values), 2), weighIns: values.length }))
}

/**
 * The current weekly and monthly average and how the weekly average moved over `days` (null without a weigh-in in both periods). Averages, because
 * one day's reading swings with water and food and says little about real change.
 */
export function weightTrend(logs, today, { days = 30, weekStartsOn = 1 } = {}) {
  const avgBetween = (from, to) => round(mean(weighed(logs).filter((h) => h.log_date >= from && h.log_date <= to).map((h) => Number(h.weight_kg))), 2)
  const week = avgBetween(addDays(today, -6), today)
  const then = addDays(today, -days)
  const before = avgBetween(addDays(then, -6), then)
  return {
    weekAverage: week,
    monthAverage: avgBetween(monthStart(today), today),
    change: week != null && before != null ? round(week - before, 1) : null,
  }
}

/**
 * Progress from the starting weight to the target (works for losing or gaining). `percent` is null when there is nothing to measure it from.
 * `daysLeft` is null without a target date and negative once it has passed.
 */
export function targetProgress(logs, prefs, today) {
  const list = weighed(logs)
  if (prefs.targetKg == null || !list.length) return null
  const current = Number(list.at(-1).weight_kg)
  const start = prefs.startKg ?? Number(list[0].weight_kg)
  const span = prefs.targetKg - start
  const remaining = round(Math.abs(prefs.targetKg - current), 1)
  const reached = span === 0 ? remaining === 0 : span < 0 ? current <= prefs.targetKg : current >= prefs.targetKg
  const percent = reached ? 100 : span === 0 ? null : Math.round(Math.min(100, Math.max(0, ((current - start) / span) * 100)))
  return { current, start, target: prefs.targetKg, remaining: reached ? 0 : remaining, reached, percent, daysLeft: prefs.targetDate ? diffDays(prefs.targetDate, today) : null }
}

// ------------------------------------------------------------------- water
/** The day's most recently ADDED water entry (by creation, not by the clock time typed on it): what "Undo" removes. */
export function lastWaterEntry(waterLogs, date) {
  let last = null
  for (const w of waterLogs) if (w.log_date === date && (!last || String(w.created_at) >= String(last.created_at))) last = w
  return last
}

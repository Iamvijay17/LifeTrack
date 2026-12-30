// GENERATED from packages/core/src/habits.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Habit presentation logic shared by web and mobile (streak maths lives in ./streaks).
import { addDays, eachDay, groupBy, plural } from '@lifetrack/utils'
import { streaks, completion, isDueToday, isScheduled, withPauses } from './streaks.js'

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const scheduleLabel = (h) =>
  h.frequency === 'daily' ? 'Every day' : h.frequency === 'weekly' ? `${h.weekly_target}× / week` : WEEKDAY_SHORT.filter((_, i) => h.days_of_week.includes(i)).join(' · ')
export const pctText = (r) => (r == null ? '—' : `${Math.round(r * 100)}%`)
/** 0..4 intensity for a completion ratio (heatmap cell colour). */
export const levelFor = (ratio) => (ratio <= 0 ? 0 : ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio < 1 ? 3 : 4)

/**
 * What today asks of each habit: { habit, logs, today, due } with today's check-in (or null) and whether it is still due. For a list to tick off: the streaks
 * below read every day of a habit's life, this only looks at today (and at this week, for "3 times a week").
 */
export function habitsToday(habits, habitLogs, today, weekStartsOn = 1) {
  const byHabit = groupBy(habitLogs, (l) => l.habit_id)
  return habits.map((h) => {
    const logs = byHabit.get(h.id) ?? []
    return { habit: h, logs, today: logs.find((l) => l.log_date === today) ?? null, due: isDueToday(h, logs, today, weekStartsOn) }
  })
}

/**
 * Per-habit stats: habitsToday() plus the streaks, and 30-day and overall completion. `habitPauses`: the habit_pauses rows, unless the
 * habits carry them already (withPauses). Without them a paused day counts as missed.
 */
export function habitStats(habits, habitLogs, today, weekStartsOn = 1, habitPauses = undefined) {
  return habitsToday(withPauses(habits, habitPauses), habitLogs, today, weekStartsOn).map((s) => ({
    ...s,
    ...streaks(s.habit, s.logs, today, weekStartsOn),
    rate30: completion(s.habit, s.logs, addDays(today, -29), today, today, weekStartsOn).rate,
    rateAll: completion(s.habit, s.logs, s.habit.start_date, today, today, weekStartsOn).rate,
  }))
}

/**
 * The longest of the streaks in time (3 weeks beat 11 days), as text ('3 weeks') and with its habit.
 * @param {any[]} stats @param {'current' | 'longest'} key
 * @returns {{ count: number, days: number, text: string, habit: { name: string } | null }}
 */
function longestStreak(stats, key) {
  let best = { count: 0, days: 0, text: '0 days', habit: null }
  for (const s of stats) {
    const weekly = s.unit === 'wk'
    const days = s[key] * (weekly ? 7 : 1)
    if (days > best.days) best = { count: s[key], days, text: plural(s[key], weekly ? 'week' : 'day'), habit: s.habit }
  }
  return best
}

/** Headline numbers for the Habits screen. `stats` comes from habitStats. */
export function habitSummary(stats, day) {
  const active = stats.filter((s) => !s.habit.archived_at)
  const doneToday = active.filter((s) => s.logs.some((l) => l.log_date === day && l.status === 'done')).length
  const rates = active.map((s) => s.rate30).filter((x) => x != null)
  return {
    active,
    doneToday,
    total: active.length,
    longest: longestStreak(active, 'longest'),
    bestCurrent: longestStreak(active, 'current'),
    avg30: rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null,
  }
}

/**
 * For each day with something planned, how many habits were done out of how many were planned: Map of 'yyyy-MM-dd' -> { done, planned }.
 * Skipped and rest-day habits are removed from the plan, so they never count against you.
 */
export function heatmapCounts(stats, from, to) {
  const out = new Map()
  const rows = stats.map((s) => ({ habit: s.habit, statusOn: new Map(s.logs.map((l) => [l.log_date, l.status])) }))
  for (const d of eachDay(from, to)) {
    let done = 0, planned = 0
    for (const { habit, statusOn } of rows) {
      const status = statusOn.get(d)
      if (status === 'skipped' || status === 'rest') continue
      if (status === 'done') { done++; planned++ } else if (habit.frequency !== 'weekly' && isScheduled(habit, d)) planned++
    }
    if (planned) out.set(d, { done, planned })
  }
  return out
}

/** Heatmap data for the last ~27 weeks. `focus` = 'all' or a habit id. Returns Maps keyed by 'yyyy-MM-dd'. */
export function habitHeatmap(active, focus, today) {
  const levels = new Map(), titles = new Map()
  const subset = focus === 'all' ? active : active.filter((s) => s.habit.id === focus)
  for (const [d, { done, planned }] of heatmapCounts(subset, addDays(today, -26 * 7 - 7), today)) {
    levels.set(d, levelFor(done / planned))
    titles.set(d, `${done}/${planned} done`)
  }
  return { levels, titles }
}

/** Whether a habit shows as scheduled on `date` (weekly "X times a week" habits count any day). */
export const isScheduledOn = (habit, date) => habit.frequency === 'weekly' || isScheduled(habit, date)

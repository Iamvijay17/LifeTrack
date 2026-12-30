// GENERATED from packages/core/src/thenNow.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Then vs Now: one comparison of "this period" with "the period before it" across every module. It reuses the Insights engine
// (periodMetrics, comparisonRanges, compareValue) so the numbers here are the SAME numbers the Insights page shows, and adds the few figures
// Insights does not have (weight, sleep consistency, budget use, missed habits, topics and milestones, time tracked).
//
// Rules that run through it (they are what keeps a comparison honest):
//   * `null` is "not available", `0` is "recorded, and the answer is zero". A period that predates a module's first record is never compared:
//     there is no history to compare with, and none is invented.
//   * A percentage is never shown against a previous value of zero ("up 400 %" from nothing): the change is `fromZero` and the screen says "new".
//   * "Better" and "worse" belong to the metric: lower spending and fewer missed habits are better, lower savings is worse, and a metric
//     where neither direction is right (weight, tracked hours) is only ever "changed".
//   * A period still in progress is compared with the same number of days of the one before it, and says so (`partial`).
import { addDays, addMonths, compareText, dateStrInTz, DEFAULT_TZ, diffDays, eachDay, fmtDay, fmtDuration, formatNumber, monthEnd, monthStart } from '@lifetrack/utils'
import { cleanInsightsData, compareValue, comparisonRanges, firstDates, periodFor, periodMetrics, normalizeRange } from './insights.js'
import { categoryIndex, rangeSummary } from './timeAudit.js'

const round = (n, dp = 1) => Math.round(n * 10 ** dp) / 10 ** dp
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const avg = (xs) => (xs.length ? sum(xs) / xs.length : null)

// ------------------------------------------------------------------------------------------------------------- periods
export const PRESETS = [
  { key: 'day', label: 'Today vs yesterday', short: 'Day', names: ['Today', 'Yesterday'] },
  { key: 'week', label: 'This week vs last week', short: 'Week', names: ['This week', 'Last week'] },
  { key: 'month', label: 'This month vs last month', short: 'Month', names: ['This month', 'Last month'] },
  { key: '3m', label: 'Last 3 months', short: '3 months', names: ['Last 3 months', 'The 3 months before'] },
  { key: '6m', label: 'Last 6 months', short: '6 months', names: ['Last 6 months', 'The 6 months before'] },
  { key: 'year', label: 'This year vs last year', short: 'Year', names: ['This year', 'Last year'] },
  { key: 'custom', label: 'Custom range', short: 'Custom', names: ['Selected range', 'The range before'] },
]
export const presetDef = (key) => PRESETS.find((p) => p.key === key) ?? PRESETS[2]

/** `date` moved by whole months, keeping the day (a day that does not exist in the target month becomes its last day). */
function shiftMonths(date, n) {
  const first = addMonths(date, n)
  const last = Number(monthEnd(first).slice(8))
  return `${first.slice(0, 8)}${String(Math.min(Number(date.slice(8)), last)).padStart(2, '0')}`
}

/**
 * The two periods for a preset. Calendar presets (day, week, month, year) are the calendar period that contains today and the one before it;
 * "last 3 / 6 months" and a custom range are rolling windows ending today (or the chosen end) compared with the window of the same length just before.
 * A period that is not over yet is compared with the same number of days of the earlier one.
 * @param {{ weekStartsOn?: 0|1, custom?: {from: string, to: string} }} [opts]
 */
export function presetRanges(key, today, { weekStartsOn = 1, custom } = {}) {
  const def = presetDef(key)
  let kind = key
  let range
  if (key === 'day') range = { from: today, to: today }
  else if (key === 'week' || key === 'month' || key === 'year') range = periodFor(key, today, weekStartsOn)
  else if (key === '3m' || key === '6m') {
    const months = key === '3m' ? 3 : 6
    range = { from: addDays(shiftMonths(today, -months), 1), to: today }
    kind = 'custom'
  } else {
    const c = custom?.from && custom?.to ? normalizeRange(custom) : { from: addDays(today, -29), to: today }
    range = c
    kind = 'custom'
  }
  const cmp = comparisonRanges(range, kind, today)
  return { preset: def.key, label: def.label, names: def.names, kind, range, ...cmp }
}

// ----------------------------------------------------------------------------------------------------------- metrics
/**
 * Where each module's pages live, so every group can send the person to the details ("drill down").
 * `web` is a router path; `mobile` an Expo Router path.
 */
export const GROUPS = [
  { key: 'learning', label: 'Career & Learning', web: '/learning', mobile: '/module/learning', first: 'learning' },
  { key: 'fitness', label: 'Gym & Fitness', web: '/fitness', mobile: '/module/fitness', first: 'fitness' },
  { key: 'finance', label: 'Finance', web: '/finance', mobile: '/finance', first: 'finance' },
  { key: 'health', label: 'Sleep & Health', web: '/health', mobile: '/module/health', first: 'health' },
  { key: 'habits', label: 'Routine & Habits', web: '/habits', mobile: '/habits', first: 'habits' },
  { key: 'time', label: 'Time Audit', web: '/time', mobile: '/time', first: 'time' },
]
export const groupDef = (key) => GROUPS.find((g) => g.key === key)

/**
 * `get(m, x)` reads a figure out of one period's insights metrics `m` and the extras `x` (below). `kind` tells the screen how to format it:
 * minutes | hours | count | rate (0..1) | money (paise) | kg | ml | steps | score (0..5) | points (0..100).
 */
export const THEN_NOW_METRICS = [
  // ---- Career & learning
  { key: 'studyMinutes', group: 'learning', label: 'Study time', kind: 'minutes', good: 'up', get: (m) => m.learning?.studyMinutes },
  { key: 'problems', group: 'learning', label: 'DSA problems solved', kind: 'count', good: 'up', get: (m) => m.learning?.problems },
  { key: 'topicsStudied', group: 'learning', label: 'Topics studied', kind: 'count', good: 'up', get: (m, x) => x.learning?.topicsStudied },
  { key: 'milestonesDone', group: 'learning', label: 'Milestones completed', kind: 'count', good: 'up', get: (m, x) => x.goals?.milestonesDone },
  { key: 'goalsDone', group: 'learning', label: 'Goals completed', kind: 'count', good: 'up', get: (m, x) => x.goals?.goalsDone },
  { key: 'learnConsistency', group: 'learning', label: 'Learning consistency', kind: 'rate', good: 'up', get: (m) => m.learning?.consistency, hint: 'Share of days with any study or focus time.' },
  { key: 'focusMinutes', group: 'learning', label: 'Focus time', kind: 'minutes', good: 'up', get: (m) => m.learning?.focusMinutes },
  // ---- Gym & fitness
  { key: 'workouts', group: 'fitness', label: 'Workout sessions', kind: 'count', good: 'up', get: (m) => m.fitness?.workouts },
  { key: 'workoutMinutes', group: 'fitness', label: 'Workout time', kind: 'minutes', good: 'up', get: (m) => m.fitness?.minutes },
  { key: 'fitConsistency', group: 'fitness', label: 'Exercise consistency', kind: 'rate', good: 'up', get: (m) => m.fitness?.consistency, hint: 'Planned workout days that were done. Needs a weekly plan.' },
  { key: 'volumeKg', group: 'fitness', label: 'Training volume', kind: 'kg', good: 'up', get: (m) => m.fitness?.volumeKg },
  { key: 'weightAvg', group: 'fitness', label: 'Average weight', kind: 'kg', good: null, get: (m, x) => x.weight?.avg, hint: 'Neither direction is better or worse: it depends on your goal.' },
  { key: 'weightChange', group: 'fitness', label: 'Weight change in the period', kind: 'kg', good: null, signed: true, get: (m, x) => x.weight?.change, hint: 'Last weigh-in minus first weigh-in inside the period. Needs two weigh-ins.' },
  { key: 'steps', group: 'fitness', label: 'Daily steps', kind: 'steps', good: 'up', get: (m) => m.health?.stepsAvg, hint: 'Average on days with steps logged.' },
  // ---- Finance
  { key: 'income', group: 'finance', label: 'Income', kind: 'money', good: 'up', get: (m) => m.finance?.income },
  { key: 'expense', group: 'finance', label: 'Expenses', kind: 'money', good: 'down', get: (m) => m.finance?.expense },
  { key: 'savings', group: 'finance', label: 'Savings', kind: 'money', good: 'up', get: (m) => m.finance?.savings },
  { key: 'savingsRate', group: 'finance', label: 'Savings rate', kind: 'rate', good: 'up', get: (m) => m.finance?.savingsRate },
  { key: 'budgetUse', group: 'finance', label: 'Budget used', kind: 'rate', good: 'down', get: (m, x) => x.budget?.used, hint: 'Spent against the monthly budget (a part of a month gets the same part of its budget). Months with no budget are left out.' },
  // ---- Sleep & health
  { key: 'sleep', group: 'health', label: 'Average sleep', kind: 'minutes', good: 'up', get: (m) => m.health?.sleepAvgMinutes },
  { key: 'sleepConsistency', group: 'health', label: 'Sleep irregularity', kind: 'minutes', good: 'down', get: (m, x) => x.sleep?.spread, hint: 'How much the nights differ from the average (standard deviation). Lower is steadier. Needs 4 nights.' },
  { key: 'water', group: 'health', label: 'Water intake', kind: 'ml', good: 'up', get: (m) => m.health?.waterAvgMl, hint: 'Average on days with water logged.' },
  { key: 'stepsHealth', group: 'health', label: 'Daily steps', kind: 'steps', good: 'up', duplicateOf: 'steps', get: (m) => m.health?.stepsAvg },
  { key: 'energy', group: 'health', label: 'Energy level', kind: 'score', good: 'up', get: (m, x) => x.health?.energy, hint: 'Average of the 1 to 5 energy ratings.' },
  // ---- Routine & habits
  { key: 'habitsDone', group: 'habits', label: 'Habits completed', kind: 'count', good: 'up', get: (m) => m.habits?.done },
  { key: 'habitsMissed', group: 'habits', label: 'Habits missed', kind: 'count', good: 'down', get: (m) => (m.habits ? m.habits.expected - m.habits.done : null), hint: 'Scheduled check-ins with no check-in. Paused and rest days never count, and today is not missed yet.' },
  { key: 'habitRate', group: 'habits', label: 'Completion', kind: 'rate', good: 'up', get: (m) => m.habits?.rate },
  { key: 'habitDays', group: 'habits', label: 'Routine consistency', kind: 'rate', good: 'up', get: (m, x) => x.habits?.activeDayRate, hint: 'Share of days with at least one habit check-in.' },
  { key: 'taskRate', group: 'habits', label: 'Task completion', kind: 'rate', good: 'up', get: (m) => m.tasks?.rate },
  // ---- Time audit (only when the person logs their time)
  { key: 'timeTracked', group: 'time', label: 'Tracked per tracked day', kind: 'minutes', good: null, get: (m, x) => x.time?.tracked, hint: 'Average over the days with something logged. Untracked time is not counted as anything.' },
  { key: 'timeProductive', group: 'time', label: 'Productive time per tracked day', kind: 'minutes', good: 'up', get: (m, x) => x.time?.productive },
  { key: 'timeProductivity', group: 'time', label: 'Productivity', kind: 'rate', good: 'up', get: (m, x) => x.time?.productivity, hint: 'Productive share of the awake time that was logged.' },
]
export const metricsOfGroup = (key) => THEN_NOW_METRICS.filter((m) => m.group === key)

// -------------------------------------------------------------------------------------------------------------- extras
const stdev = (xs) => {
  if (xs.length < 4) return null
  const mean = sum(xs) / xs.length
  return Math.sqrt(sum(xs.map((x) => (x - mean) ** 2)) / xs.length)
}

/** Budget used over a range: spent / budget, counting each month's budget only for the part of the month the range covers. */
function budgetUse(budgets, transactions, range, today) {
  const to = range.to > today ? today : range.to
  if (to < range.from) return null
  const overall = new Map((budgets ?? []).filter((b) => (b.category ?? '') === '').map((b) => [String(b.month).slice(0, 7), Number(b.amount_paise)]))
  let spent = 0
  let budget = 0
  for (let ms = monthStart(range.from); ms <= to; ms = addMonths(ms, 1)) {
    const amount = overall.get(ms.slice(0, 7))
    if (amount == null) continue
    const from = ms < range.from ? range.from : ms
    const end = monthEnd(ms) > to ? to : monthEnd(ms)
    const days = diffDays(end, from) + 1
    const monthDays = diffDays(monthEnd(ms), ms) + 1
    budget += (amount * days) / monthDays
    spent += sum((transactions ?? []).filter((t) => t.type === 'expense' && t.txn_date >= from && t.txn_date <= end).map((t) => t.amount_paise))
  }
  return budget > 0 ? { used: spent / budget, spent, budget: Math.round(budget) } : null
}

/** The figures Insights does not compute, for one period, from the same cleaned data. */
export function periodExtras(data, extra, range, m, ctx) {
  const to = range.to > ctx.today ? ctx.today : range.to
  const inR = (d) => d != null && d >= range.from && d <= to
  const days = to < range.from ? 0 : diffDays(to, range.from) + 1
  const health = data.health_logs.filter((h) => inR(h.log_date))
  const weights = health.filter((h) => h.weight_kg != null).sort((a, b) => compareText(a.log_date, b.log_date)).map((h) => Number(h.weight_kg))
  const nights = health.filter((h) => h.sleep_minutes != null).map((h) => h.sleep_minutes)
  const energy = health.filter((h) => h.energy_level != null).map((h) => h.energy_level)
  const topics = new Set(data.study_sessions.filter((s) => inR(s.session_date) && s.topic_id).map((s) => s.topic_id))
  const dayOf = (iso) => (iso ? dateStrInTz(iso, ctx.tz || DEFAULT_TZ) : null)
  // Goals that were all made after this period did not exist in it: "not available", not "none completed".
  const tracked = [...data.goals, ...(extra.milestonesAll ?? [])]
  const goalsExisted = !tracked.length || tracked.some((g) => !g.created_at || dayOf(g.created_at) <= to || (g.completed_at && dayOf(g.completed_at) <= to))
  const milestones = (extra.milestonesAll ?? []).filter((x) => x.done && x.completed_at && inR(dayOf(x.completed_at)))
  // Archived goals count too: archiving a finished goal (by hand, or by a routine) keeps its completion date and must not erase it from history.
  const goalsDone = data.goals.filter((g) => (g.status === 'completed' || g.status === 'archived') && g.completed_at && inR(dayOf(g.completed_at)))
  const habitDays = new Set(data.habit_logs.filter((l) => l.status === 'done' && inR(l.log_date)).map((l) => l.log_date))
  const t = extra.time
  const b = budgetUse(extra.budgets, data.transactions, range, ctx.today)
  const hAvail = m.available.health
  return {
    learning: m.available.learning ? { topicsStudied: topics.size } : null,
    goals: goalsExisted && (m.available.learning || data.goals.length) ? { milestonesDone: milestones.length, goalsDone: goalsDone.length } : null,
    weight: hAvail ? { avg: weights.length ? round(avg(weights), 1) : null, change: weights.length > 1 ? round(weights.at(-1) - weights[0], 1) : null } : null,
    sleep: hAvail ? { spread: stdev(nights) == null ? null : Math.round(stdev(nights)) } : null,
    health: hAvail ? { energy: energy.length ? round(avg(energy), 1) : null } : null,
    habits: m.available.habits && days > 0 ? { activeDayRate: habitDays.size / days } : null,
    budget: b ? { used: b.used, spent: b.spent, budget: b.budget } : null,
    time: t?.hasData ? { tracked: t.avgPerTrackedDay.tracked, productive: t.avgPerTrackedDay.productive, productivity: t.productivityPct == null ? null : t.productivityPct / 100, trackedDays: t.trackedDays } : null,
  }
}

/** One period: Insights' metrics plus the extras. `raw` are the loaded tables (budgets, milestones and time_entries are optional). */
export function periodView(data, raw, range, ctx, cache = {}) {
  const m = periodMetrics(data, range, { ...ctx, first: ctx.first }, { series: false })
  const timeRange = rangeSummary(raw?.time_entries ?? [], range, ctx.tz, cache.timeCats ?? categoryIndex(raw?.time_categories ?? []), { nowMs: ctx.nowMs, today: ctx.today })
  const x = periodExtras(data, { budgets: raw?.budgets, milestonesAll: raw?.milestones, time: timeRange }, range, m, ctx)
  return { m, x, time: timeRange }
}

// ----------------------------------------------------------------------------------------------------------- comparing
/**
 * Compares one metric across two periods and explains an unavailable one. `firstOf` says when the module first had a record.
 */
function compareOne(def, cur, prev, ranges, first) {
  const a = def.get(cur.m, cur.x) ?? null
  const b = def.get(prev.m, prev.x) ?? null
  const c = compareValue(a, b, def.good, def.kind === 'rate' ? 'rate' : def.kind)
  let reason = ''
  if (c.verdict === 'unavailable') {
    const f = first[groupDef(def.group)?.first]
    if (f == null) reason = 'Nothing recorded yet.'
    else if (b == null && f > ranges.previous.upto) reason = `Nothing recorded before ${fmtDay(f, 'd MMM yyyy')}, so there is nothing to compare with.`
    else reason = 'Not enough records in this period.'
    if (b != null && a == null) reason = 'Not enough records in this period.'
  }
  return { ...def, ...c, fromZero: c.prev === 0 && c.cur != null && c.cur > 0, reason }
}

const rowsByKey = (list, keyOf) => new Map(list.map((x) => [keyOf(x), x]))

/** Per-category comparison of two lists ({label, value}). A category present on one side only has a true zero on the other, except a rate: a habit that did not exist has no completion, not 0%. */
function compareBreakdown(curList, prevList, good, kind, haveBoth) {
  const a = rowsByKey(curList, (x) => x.label)
  const b = rowsByKey(prevList, (x) => x.label)
  return [...new Set([...a.keys(), ...b.keys()])]
    .map((label) => {
      const none = kind === 'rate' ? null : 0
      const c = haveBoth ? compareValue(a.get(label)?.value ?? none, b.get(label)?.value ?? none, good, kind) : compareValue(null, null, good, kind)
      return { label, ...c, fromZero: c.prev === 0 && c.cur > 0 }
    })
    .sort((x, y) => (y.cur ?? 0) + (y.prev ?? 0) - ((x.cur ?? 0) + (x.prev ?? 0)))
}

/**
 * The whole comparison for the page, the phone and the exports.
 * @param raw  the loaded tables (insights tables, plus optionally budgets, milestones, time_entries, time_categories)
 * @param opts { preset, custom, today, tz, nowMs, weekStartsOn, plan, historyMonths }
 */
export function buildThenNow(raw, opts) {
  const { preset = 'month', custom, today, tz, nowMs = Date.parse(`${today}T12:00:00Z`), weekStartsOn = 1, plan = {}, historyMonths = 6 } = opts
  const ranges = presetRanges(preset, today, { weekStartsOn, custom })
  const { data, notes } = cleanInsightsData(raw, today)
  const first = firstDates(data, tz)
  const timeFirst = (raw?.time_entries ?? []).reduce((m, e) => { const d = dateStrInTz(e.start_at, tz || DEFAULT_TZ); return m == null || d < m ? d : m }, null)
  first.time = timeFirst
  const ctx = { today, weekStartsOn, plan, tz, first, nowMs }
  const cache = { timeCats: categoryIndex(raw?.time_categories ?? []) }
  const cur = periodView(data, raw, { from: ranges.current.from, to: ranges.current.to }, ctx, cache)
  const prev = periodView(data, raw, { from: ranges.previous.from, to: ranges.previous.upto }, ctx, cache)
  const hasPrev = ranges.previous.days > 0 && !ranges.future
  const metrics = THEN_NOW_METRICS.map((def) => (hasPrev ? compareOne(def, cur, prev, ranges, first) : { ...def, ...compareValue(null, null, def.good, def.kind), fromZero: false, reason: 'This period has not started yet.' }))
  const groups = GROUPS.map((g) => {
    const list = metrics.filter((x) => x.group === g.key)
    const known = list.filter((x) => x.verdict !== 'unavailable')
    return {
      ...g,
      metrics: list,
      available: known.length > 0,
      better: known.filter((x) => x.verdict === 'better').length,
      worse: known.filter((x) => x.verdict === 'worse').length,
      // Headline: a group is "improving" only when more of its comparable metrics got better than worse. Ties and neutral changes say "mixed".
      trend: !known.length ? 'unavailable' : known.filter((x) => x.verdict === 'better').length > known.filter((x) => x.verdict === 'worse').length ? 'improving' : known.filter((x) => x.verdict === 'worse').length > known.filter((x) => x.verdict === 'better').length ? 'declining' : 'mixed',
    }
  })
  const both = hasPrev
  const breakdowns = {
    spending: compareBreakdown((cur.m.finance?.categories ?? []).map((c) => ({ label: c.category, value: c.paise })), (prev.m.finance?.categories ?? []).map((c) => ({ label: c.category, value: c.paise })), 'down', 'money', both && cur.m.finance != null && prev.m.finance != null),
    study: compareBreakdown((cur.m.learning?.topics ?? []).map((t) => ({ label: t.label, value: t.minutes })), (prev.m.learning?.topics ?? []).map((t) => ({ label: t.label, value: t.minutes })), 'up', 'minutes', both && cur.m.learning != null && prev.m.learning != null),
    workouts: compareBreakdown((cur.m.fitness?.kinds ?? []).map((k) => ({ label: k.kind, value: k.count })), (prev.m.fitness?.kinds ?? []).map((k) => ({ label: k.kind, value: k.count })), 'up', 'count', both && cur.m.fitness != null && prev.m.fitness != null),
    habits: compareBreakdown((cur.m.habits?.perHabit ?? []).map((h) => ({ label: h.name, value: h.rate })), (prev.m.habits?.perHabit ?? []).map((h) => ({ label: h.name, value: h.rate })), 'up', 'rate', both && cur.m.habits != null && prev.m.habits != null),
    time: compareBreakdown((cur.time.byCategory ?? []).map((c) => ({ label: c.label, value: cur.time.trackedDays ? c.minutes / cur.time.trackedDays : 0 })), (prev.time.byCategory ?? []).map((c) => ({ label: c.label, value: prev.time.trackedDays ? c.minutes / prev.time.trackedDays : 0 })), null, 'minutes', both && cur.time.hasData && prev.time.hasData),
  }
  return {
    preset,
    ...ranges,
    // `current` and `previous` below are the two period VIEWS (metrics, extras); the date ranges they cover stay available here.
    ranges: { current: ranges.current, previous: ranges.previous },
    first,
    notes,
    hasAnyData: Object.values(first).some((x) => x != null),
    current: cur,
    previous: prev,
    metrics,
    groups,
    breakdowns,
    summary: summarise(metrics),
    history: history(data, raw, ranges.current.to < today ? ranges.current.to : today, historyMonths, ctx, cache),
  }
}

/** Headline counts for the top of the page: how many comparable metrics got better, worse or stayed. */
export function summarise(metrics) {
  const own = metrics.filter((m) => !m.duplicateOf)
  const known = own.filter((m) => m.verdict !== 'unavailable')
  return {
    comparable: known.length,
    better: known.filter((m) => m.verdict === 'better').length,
    worse: known.filter((m) => m.verdict === 'worse').length,
    same: known.filter((m) => m.verdict === 'same').length,
    changed: known.filter((m) => m.verdict === 'changed').length,
    unavailable: own.length - known.length,
  }
}

/** The last `count` calendar months ending with the month of `endDate`: each metric's value, null where there was nothing to measure. */
export function history(data, raw, endDate, count, ctx, cache = {}) {
  const out = []
  for (let i = count - 1; i >= 0; i--) {
    const ms = addMonths(monthStart(endDate), -i)
    const r = { from: ms, to: monthEnd(ms) }
    const v = periodView(data, raw, r, ctx, cache)
    out.push({
      month: ms.slice(0, 7),
      partial: r.to > ctx.today,
      future: v.m.days === 0,
      values: Object.fromEntries(THEN_NOW_METRICS.map((d) => [d.key, v.m.days === 0 ? null : (d.get(v.m, v.x) ?? null)])),
    })
  }
  return out
}

/** The same metrics for a daily trend inside the current period (a line chart of one figure). Only days that carry a figure are returned. */
export function dailyTrend(buildResult, key) {
  const cur = buildResult.current.m
  const pick = { studyMinutes: 'studyMin', workouts: 'workouts', workoutMinutes: 'workoutMin', income: 'income', expense: 'expense', savings: 'savings', habitsDone: 'habitsDone', sleep: 'sleepMin' }[key]
  if (!pick) return []
  return cur.daily.filter((d) => d[pick] != null).map((d) => ({ date: d.date, value: d[pick] }))
}

/** Every date the two periods span, for a chart axis that lines the same day of each period up. */
export function alignedDays(ranges) {
  const cur = eachDay(ranges.current.from, ranges.current.upto < ranges.current.from ? ranges.current.from : ranges.current.upto)
  const prev = ranges.previous.days ? eachDay(ranges.previous.from, ranges.previous.upto) : []
  return cur.map((date, i) => ({ i, current: date, previous: prev[i] ?? null }))
}

// ---------------------------------------------------------------------------------------------------------- formatting
/**
 * What a change reads as, in words: "+12 %", "new", "no change", "n/a". Never a percentage against zero.
 * @param {(kind: string, v: number) => string} fmt  formats a value for its kind (the screen's own formatter)
 */
export function describeChange(m, fmt) {
  if (m.verdict === 'unavailable') return { text: 'Not available', tone: 'muted' }
  const tone = m.verdict === 'better' ? 'good' : m.verdict === 'worse' ? 'bad' : 'muted'
  if (m.verdict === 'same') return { text: 'No change', tone: 'muted' }
  if (m.kind === 'rate') return { text: `${m.diff > 0 ? '+' : '−'}${Math.abs(Math.round(m.diff * 100))} pts`, tone }
  if (m.fromZero) return { text: `New: ${fmt(m.kind, m.cur)}`, tone }
  if (m.pct == null) return { text: `${m.diff > 0 ? '+' : '−'}${fmt(m.kind, Math.abs(m.diff))}`, tone }
  return { text: `${m.diff > 0 ? '+' : '−'}${Math.round(Math.abs(m.pct) * 100)}%`, tone }
}

const num = (n) => formatNumber(Number(n), { maximumFractionDigits: 1 })

/**
 * One value, written for people (web and phone share it). `null` is always an em dash: "no data" is never shown as 0.
 * @param {string} kind  a metric's `kind`
 * @param {(paise: number) => string} money  formats minor units in the person's currency
 */
export function formatThenNowValue(kind, v, money) {
  if (v == null) return '—'
  const neg = v < 0 ? '−' : ''
  const a = Math.abs(v)
  switch (kind) {
    case 'minutes':
      return `${neg}${fmtDuration(Math.round(a))}`
    case 'hours':
      return `${neg}${num(a)} h`
    case 'rate':
      return `${Math.round(v * 100)}%`
    case 'money':
      return money(v)
    case 'kg':
      return `${neg}${num(a)} kg`
    case 'ml':
      return a >= 1000 ? `${neg}${num(a / 1000)} L` : `${neg}${Math.round(a)} ml`
    case 'score':
      return `${num(v)} / 5`
    default:
      return `${neg}${num(a)}`
  }
}

/** The word that goes with the arrow and the colour, so a verdict never rests on colour alone. */
export const VERDICT_WORD = { better: 'Better', worse: 'Worse', same: 'No change', changed: 'Changed', unavailable: 'Not available' }
export const TREND_WORD = { improving: 'Improving', declining: 'Declining', mixed: 'Mixed', unavailable: 'Nothing to compare' }

/** describeChange for a screen: a signed metric (weight change) can start from 0 without being "new", so it shows the plain difference. */
export const changeText = (m, money) => describeChange(m.signed ? { ...m, fromZero: false } : m, (kind, v) => formatThenNowValue(kind, v, money))

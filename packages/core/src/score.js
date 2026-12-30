// Configurable daily score (0–100). Pure functions: everything is derived from real records and configured targets.
//
// Method (shown to the user in the "How is this calculated?" panel):
//  1. Each category (learning, career, fitness, habits, health) turns the day's planned/recorded activities into a
//     0–1 fraction. A category with nothing planned AND nothing recorded is "not applicable" for that day.
//  2. The score is the weighted average of the APPLICABLE categories only — their weights are re-normalised, so a rest
//     day, a day with no job-search plan, or missing sleep data is never counted as a zero.
//  3. null (shown as "—") means nothing at all was applicable; a number is never invented.
import { addDays, dateStrInTz, eachDay, fmtDuration, fmtMl, formatNumber, groupBy, weekday } from '@lifetrack/utils'
import { countedMinutes, isStudying, STUDY_LOOKBACK_DAYS } from './learning'
import { habitDay } from './progress'
import { stepsForDay } from './fitness'
import { DEFAULT_SLEEP_GOAL_MINUTES, sleepGoalOf } from './sleep'

export const SCORE_CATEGORIES = [
  { key: 'learning', label: 'Learning', hint: 'Study time against your daily target, plus Learning tasks due today.' },
  { key: 'career', label: 'Career', hint: 'Job Search tasks due today, applications sent today and interviews completed today.' },
  { key: 'fitness', label: 'Fitness', hint: 'Planned workout and steps, plus Gym tasks due today. Rest days and skipped workouts are not penalised.' },
  { key: 'habits', label: 'Habits', hint: 'Habits scheduled today, plus Personal and Finance tasks due today. Skipped and rest-day habits are removed from the plan.' },
  { key: 'health', label: 'Sleep & Health', hint: 'Sleep and water against your goals once logged, plus Health tasks due today.' },
]
export const DEFAULT_WEIGHTS = { learning: 25, career: 25, fitness: 20, habits: 15, health: 15 }
export const SLEEP_TARGET_MINUTES = DEFAULT_SLEEP_GOAL_MINUTES

/** Sanitise user weights: non-negative numbers; falls back to defaults when everything is zero/invalid. */
export function normalizeWeights(w) {
  const out = {}
  let sum = 0
  for (const c of SCORE_CATEGORIES) {
    const v = Number(w?.[c.key])
    out[c.key] = Number.isFinite(v) && v > 0 ? v : 0
    sum += out[c.key]
  }
  return sum > 0 ? out : { ...DEFAULT_WEIGHTS }
}

const mean = (items) => items.reduce((a, i) => a + i.fraction, 0) / items.length
const isTaskPlanned = (t, date) => t.due_date === date && t.status !== 'cancelled' && t.status !== 'skipped'
/** A task category's items for the day: one row of "done / planned". */
const taskItem = (label, tasks) =>
  tasks.length ? { label, fraction: tasks.filter((t) => t.status === 'done').length / tasks.length, detail: `${tasks.filter((t) => t.status === 'done').length} / ${tasks.length}` } : null
const frac = (done, target) => (target > 0 ? Math.max(0, Math.min(1, done / target)) : 0)

/** @param {{ date?: string, tasks?: any[], habits?: any[], habitLogs?: any[], sessions?: any[], workouts?: any[], health?: any, applications?: any[], interviews?: any[], settings?: any, tz?: string }} [day] */
export function dailyScore({
  date,
  tasks = [],
  habits = [],
  habitLogs = [],
  sessions = [],
  workouts = [],
  health = null,
  applications = [],
  interviews = [],
  settings = {},
  tz,
} = {}) {
  const cats = Object.fromEntries(SCORE_CATEGORIES.map((c) => [c.key, []]))
  const tasksOf = (category) => tasks.filter((t) => isTaskPlanned(t, date) && t.category === category)

  // learning
  const target = settings.daily_study_target_minutes ?? 0
  const minutes = countedMinutes(sessions.filter((s) => s.session_date === date))
  // The default target is 120 minutes, so it only applies once the user actually studies: a non-learner is not scored zero every day.
  if (target > 0 && isStudying(sessions, date, minutes))
    cats.learning.push({ label: 'Study time', fraction: frac(minutes, target), detail: `${fmtDuration(minutes)} / ${fmtDuration(target)}` })
  else if (minutes > 0) cats.learning.push({ label: 'Study time', fraction: 1, detail: `${fmtDuration(minutes)} (no target set)` })
  const learnTasks = tasksOf('Learning')
  if (learnTasks.length)
    cats.learning.push({
      label: 'Learning tasks',
      fraction: learnTasks.filter((t) => t.status === 'done').length / learnTasks.length,
      detail: `${learnTasks.filter((t) => t.status === 'done').length} / ${learnTasks.length}`,
    })

  // career
  const jobTasks = tasksOf('Job Search')
  if (jobTasks.length)
    cats.career.push({
      label: 'Job Search tasks',
      fraction: jobTasks.filter((t) => t.status === 'done').length / jobTasks.length,
      detail: `${jobTasks.filter((t) => t.status === 'done').length} / ${jobTasks.length}`,
    })
  const sent = applications.filter((a) => a.applied_date === date).length
  if (sent) cats.career.push({ label: 'Applications sent', fraction: 1, detail: `${sent} today` })
  const dayInterviews = interviews.filter((e) => e.status !== 'cancelled' && e.scheduled_at && dateOf(e.scheduled_at, tz) === date)
  if (dayInterviews.length)
    cats.career.push({
      label: 'Interviews',
      fraction: dayInterviews.filter((e) => e.status === 'completed').length / dayInterviews.length,
      detail: `${dayInterviews.filter((e) => e.status === 'completed').length} / ${dayInterviews.length}`,
    })

  // fitness
  const dayWorkouts = workouts.filter((w) => w.workout_date === date)
  const plan = settings.workout_plan?.[String(weekday(date))]
  const didWorkout = dayWorkouts.some((w) => w.status === 'completed')
  const off = dayWorkouts.some((w) => w.status === 'rest' || w.status === 'skipped') && !didWorkout
  const workoutPlanned = !off && (didWorkout || (plan && plan !== 'rest'))
  if (workoutPlanned) cats.fitness.push({ label: 'Workout', fraction: didWorkout ? 1 : 0, detail: didWorkout ? 'done' : 'planned' })
  const steps = stepsForDay(health, workouts, date)
  if ((settings.steps_goal ?? 0) > 0 && (steps > 0 || workoutPlanned))
    cats.fitness.push({ label: 'Steps', fraction: frac(steps, settings.steps_goal), detail: `${formatNumber(steps)} / ${formatNumber(settings.steps_goal)}` })

  // habits (and everyday Personal / Finance tasks, which have no module of their own)
  const h = habitDay(habits, habitLogs, date)
  if (h.total) cats.habits.push({ label: 'Habits', fraction: h.done / h.total, detail: `${h.done} / ${h.total}` })
  const everyday = taskItem('Personal tasks', [...tasksOf('Personal'), ...tasksOf('Finance')])
  if (everyday) cats.habits.push(everyday)
  const gymTasks = taskItem('Gym tasks', tasksOf('Gym'))
  if (gymTasks) cats.fitness.push(gymTasks)
  const healthTasks = taskItem('Health tasks', tasksOf('Health'))
  if (healthTasks) cats.health.push(healthTasks)

  // sleep & health: only once something was logged — an unlogged day is "unknown", not "bad"
  if (health?.sleep_minutes != null)
    cats.health.push({
      label: 'Sleep',
      fraction: frac(health.sleep_minutes, sleepGoalOf(settings)),
      detail: fmtDuration(health.sleep_minutes),
    })
  if (health && (settings.water_goal_ml ?? 0) > 0 && (health.water_ml > 0 || health.sleep_minutes != null))
    cats.health.push({
      label: 'Water',
      fraction: frac(health.water_ml ?? 0, settings.water_goal_ml),
      detail: `${formatNumber(health.water_ml ?? 0)} / ${fmtMl(settings.water_goal_ml)}`,
    })

  const weights = normalizeWeights(settings.score_weights)
  const categories = SCORE_CATEGORIES.map((c) => {
    const items = cats[c.key]
    const applicable = items.length > 0
    return { ...c, weight: weights[c.key], items, applicable, fraction: applicable ? mean(items) : null }
  })
  const active = categories.filter((c) => c.applicable && c.weight > 0)
  const totalWeight = active.reduce((a, c) => a + c.weight, 0)
  for (const c of categories) c.effectiveWeight = c.applicable && c.weight > 0 && totalWeight ? (c.weight / totalWeight) * 100 : 0
  const score = totalWeight ? Math.round((active.reduce((a, c) => a + c.fraction * c.weight, 0) / totalWeight) * 100) : null
  return { date, score, categories }
}

const dateOf = (iso, tz) => dateStrInTz(iso, tz || undefined)

/**
 * dailyScore() for any day of the same rows: returns `(date) => result`. The rows are put into days once and a day is worked out once, so a month of scores
 * is one pass over the history, not thirty.
 * @param {{ tasks?: any[], habits?: any[], habitLogs?: any[], sessions?: any[], workouts?: any[], healthLogs?: any[], applications?: any[], interviews?: any[], settings?: any, tz?: string }} rows
 */
export function scoresByDay({ tasks = [], habits = [], habitLogs = [], sessions = [], workouts = [], healthLogs = [], applications = [], interviews = [], settings = {}, tz } = {}) {
  const on = {
    tasks: groupBy(tasks, (t) => t.due_date),
    habitLogs: groupBy(habitLogs, (l) => l.log_date),
    sessions: groupBy(sessions, (s) => s.session_date),
    workouts: groupBy(workouts, (w) => w.workout_date),
    health: groupBy(healthLogs, (h) => h.log_date),
    applications: groupBy(applications, (a) => a.applied_date),
    interviews: groupBy(interviews, (e) => (e.scheduled_at ? dateOf(e.scheduled_at, tz) : null)),
  }
  const known = new Map()
  return (date) => {
    if (!known.has(date))
      known.set(
        date,
        dailyScore({
          date,
          tasks: on.tasks.get(date),
          habits,
          habitLogs: on.habitLogs.get(date),
          // The study target counts for somebody who studied lately, so the days before belong to the question (isStudying).
          sessions: eachDay(addDays(date, -STUDY_LOOKBACK_DAYS), date).flatMap((d) => on.sessions.get(d) ?? []),
          workouts: on.workouts.get(date),
          health: on.health.get(date)?.[0] ?? null,
          applications: on.applications.get(date),
          interviews: on.interviews.get(date),
          settings,
          tz,
        }),
      )
    return known.get(date)
  }
}

/**
 * The rows ({ date, score }) an average is made of: scored days that are over. Today is still open, so averaging it in would count
 * everything not done yet as missed; it is used only when no finished day has a score (a first day, or a week that starts today).
 */
export function settledScores(rows, today) {
  const scored = rows.filter((r) => r.score != null)
  const over = scored.filter((r) => r.date < today)
  return over.length ? over : scored
}

/** Average score over the settled days (see settledScores). Returns { avg, days, scored }. */
export function averageScore(daily, today) {
  const scored = settledScores(daily, today)
  return {
    avg: scored.length ? Math.round(scored.reduce((a, d) => a + d.score, 0) / scored.length) : null,
    days: daily.length,
    scored: scored.length,
  }
}

/** Plain-language explanation of how a score was reached. */
export function explainScore(result) {
  if (result.score == null)
    return 'Nothing was planned or recorded for this day, so there is no score yet. Add a task, habit or study session to start.'
  const parts = result.categories
    .filter((c) => c.effectiveWeight > 0)
    .map((c) => `${c.label} ${Math.round(c.fraction * 100)}% × ${Math.round(c.effectiveWeight)}%`)
  const skipped = result.categories.filter((c) => !c.applicable).map((c) => c.label)
  return `${parts.join(' + ')} = ${result.score}.${skipped.length ? ` ${skipped.join(', ')} had nothing planned or logged, so ${skipped.length > 1 ? 'their' : 'its'} weight was shared among the rest instead of counting as zero.` : ''}`
}

/** Validate user-entered score weights (string/number per category). Returns plain numbers or throws a friendly Error. */
export function validateScoreWeights(w) {
  const out = {}
  for (const c of SCORE_CATEGORIES) {
    const v = Number(w[c.key])
    if (!Number.isFinite(v) || v < 0 || v > 100) throw new Error(`${c.label}: enter a weight between 0 and 100.`)
    out[c.key] = v
  }
  if (Object.values(out).reduce((a, b) => a + b, 0) <= 0) throw new Error('At least one weight must be above zero.')
  return out
}

/** Each category's share of the total weight as a whole percentage (0 when every weight is zero). */
export function weightShares(weights) {
  const total = SCORE_CATEGORIES.reduce((a, c) => a + (Number(weights?.[c.key]) || 0), 0)
  return Object.fromEntries(
    SCORE_CATEGORIES.map((c) => [c.key, total > 0 ? Math.round(((Number(weights?.[c.key]) || 0) / total) * 100) : 0]),
  )
}

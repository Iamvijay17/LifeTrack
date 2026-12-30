// Report builder: pure functions over already-loaded records. No AI, no estimation — only sums, counts and averages.
import { addDays, eachDay, groupBy, monthStart, weekday } from '@lifetrack/utils'
import { countedMinutes } from './learning'
import { averageScore, scoresByDay } from './score'
import { completion, countsBy } from './streaks'
import { funnel } from './jobs'
import { goalPercent } from './goals'
import { focusMinutes } from './focus'
import { averageWater, foodPeriod } from './nutritionReport'

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

/** The first date on which the user recorded anything — days before it are not scored (no history ≠ a bad day). */
export function firstActivityDate(d) {
  const dates = [
    ...d.tasks.map((t) => t.due_date),
    ...d.study_sessions.map((s) => s.session_date),
    ...d.workouts.map((w) => w.workout_date),
    ...d.health_logs.map((h) => h.log_date),
    ...d.habit_logs.map((l) => l.log_date),
    ...d.job_applications.map((a) => a.applied_date),
    ...d.transactions.map((t) => t.txn_date),
  ].filter(Boolean)
  return dates.length ? dates.sort()[0] : null
}

export function buildReport(d, from, to, { today, settings, weekStartsOn = 1 }) {
  const tz = settings.timezone
  const last = to > today ? today : to
  const first = firstActivityDate(d)
  const days = from <= last ? eachDay(from, last) : []
  // Food is reported next to the score, never in it. null = no food logged by the end of the period (or the module is locked).
  const food = foodPeriod({
    foodLogs: d.food_logs,
    healthLogs: d.health_logs,
    nutritionSettings: d.nutrition_settings?.[0],
    waterGoalMl: settings.water_goal_ml,
    from,
    to,
    today,
  })
  const foodByDay = new Map((food?.daily ?? []).map((x) => [x.date, x]))

  const scoreFor = scoresByDay({
    tasks: d.tasks,
    habits: d.habits,
    habitLogs: d.habit_logs,
    sessions: d.study_sessions,
    workouts: d.workouts,
    healthLogs: d.health_logs,
    applications: d.job_applications,
    interviews: d.interview_events,
    settings,
    tz,
  })
  // The rows of every day, sorted out once: a year's report would otherwise read the whole history for each of its days.
  const on = {
    tasks: groupBy(d.tasks, (t) => t.due_date),
    study: groupBy(d.study_sessions, (s) => s.session_date),
    focus: groupBy(d.focus_sessions, (s) => s.session_date),
    workouts: groupBy(d.workouts, (w) => w.workout_date),
    habitLogs: groupBy(d.habit_logs, (l) => l.log_date),
    health: groupBy(d.health_logs, (h) => h.log_date),
    transactions: groupBy(d.transactions, (t) => t.txn_date),
  }
  const daily = days.map((date) => {
    const of = (table) => on[table].get(date) ?? []
    const [h] = of('health')
    return {
      date,
      score: first && date >= first ? scoreFor(date).score : null,
      tasksDone: of('tasks').filter((t) => t.status === 'done').length,
      tasksPlanned: of('tasks').filter((t) => t.status !== 'cancelled' && t.status !== 'skipped').length,
      studyMinutes: Math.round(countedMinutes(of('study'))),
      focusMinutes: Math.round(focusMinutes(of('focus'))),
      workout: of('workouts').some((w) => w.status === 'completed'),
      habitsDone: of('habitLogs').filter((l) => l.status === 'done').length,
      sleepMinutes: h?.sleep_minutes ?? null,
      sleepHours: h?.sleep_minutes != null ? Math.round((h.sleep_minutes / 60) * 10) / 10 : null,
      spentPaise: of('transactions').filter((t) => t.type === 'expense').reduce((a, t) => a + t.amount_paise, 0),
      kcal: foodByDay.get(date)?.kcal ?? null,
      protein: foodByDay.get(date)?.protein ?? null,
      waterMl: foodByDay.get(date)?.waterMl ?? null,
    }
  })

  // weekly + monthly productivity trends (average of scored days)
  const group = (keyOf) => {
    const m = new Map()
    for (const x of daily) if (x.score != null) m.set(keyOf(x.date), [...(m.get(keyOf(x.date)) ?? []), x])
    return [...m].map(([key, rows]) => {
      const { avg: score, scored } = averageScore(rows, today)
      return { key, score, days: scored }
    })
  }
  const weekKey = (dt) => addDays(dt, -((weekday(dt) - weekStartsOn + 7) % 7))
  const weekly = group(weekKey),
    monthly = group(monthStart)

  const inR = (x) => x != null && x >= from && x <= to
  const workoutsDone = d.workouts.filter((w) => w.status === 'completed' && inR(w.workout_date))
  const trained = new Set(workoutsDone.map((w) => w.workout_date))
  const plannedDays = days.filter((x) => {
    const p = settings.workout_plan?.[String(weekday(x))]
    return p && p !== 'rest' && countsBy(x, today, trained.has(x))
  })
  const planHit = plannedDays.filter((x) => trained.has(x)).length
  const habitStats = d.habits
    .map((h) =>
      completion(
        h,
        d.habit_logs.filter((l) => l.habit_id === h.id),
        from,
        to,
        today,
        weekStartsOn,
        tz,
      ),
    )
    .filter((x) => x.expected > 0)
  const hExp = habitStats.reduce((a, x) => a + x.expected, 0),
    hDone = habitStats.reduce((a, x) => a + x.done, 0)
  const health = d.health_logs.filter((h) => inR(h.log_date))
  const tx = d.transactions.filter((t) => inR(t.txn_date))
  const sum = (type) => tx.filter((t) => t.type === type).reduce((a, t) => a + t.amount_paise, 0)
  const goals = d.goals.filter((g) => g.status !== 'archived')
  const jobs = funnel(d.job_applications, d.application_history, d.interview_events, from, to)

  const score = averageScore(daily, today)
  const studyMinutes = countedMinutes(d.study_sessions.filter((s) => inR(s.session_date)))
  const focusTotal = focusMinutes(d.focus_sessions.filter((s) => inR(s.session_date)))
  return {
    from,
    to,
    daily,
    weekly,
    monthly,
    food,
    summary: {
      productivityScore: score.avg,
      scoredDays: score.scored,
      days: days.length,
      studyMinutes: Math.round(studyMinutes),
      studyHours: Math.round((studyMinutes / 60) * 10) / 10,
      focusMinutes: Math.round(focusTotal),
      focusHours: Math.round((focusTotal / 60) * 10) / 10,
      workouts: workoutsDone.length,
      fitnessConsistency: plannedDays.length ? planHit / plannedDays.length : null,
      habitRate: hExp ? hDone / hExp : null,
      sleepAvgHours: avg(health.filter((h) => h.sleep_minutes != null).map((h) => h.sleep_minutes / 60)),
      waterAvgMl: averageWater(health, today),
      stepsAvg: avg(health.filter((h) => h.steps > 0).map((h) => h.steps)),
      incomePaise: sum('income'),
      expensePaise: sum('expense'),
      savingsPaise: sum('savings'),
      goalsActive: goals.filter((g) => g.status === 'active').length,
      goalCompletion: goals.length ? d.goals.filter((g) => g.status === 'completed').length / goals.length : null,
      goalAvgProgress: goals.filter((g) => g.status === 'active').length
        ? Math.round(avg(goals.filter((g) => g.status === 'active').map((g) => goalPercent(g, d.milestones, d.study_sessions).percent)))
        : null,
      applications: jobs.applied,
      interviews: jobs.interviews,
      offers: jobs.offers,
      rejections: jobs.rejections,
      interviewRate: jobs.conversion,
    },
  }
}

const pct = (v) => (v == null ? '' : `${Math.round(v * 100)}%`)
const daysOf = (x) => (x?.of ? `${x.hit} of ${x.of}` : '')
const num = (v, dp = 1) => (v == null ? '' : Number(v.toFixed(dp)))

/** Flat rows for CSV export: a summary section and the day-by-day table. */
export function reportToRows(r, money) {
  const s = r.summary
  const f = r.food
  const summary = [
    ['Average daily score', s.productivityScore ?? ''],
    ['Days scored', `${s.scoredDays} of ${s.days}`],
    ['Study hours', s.studyHours],
    ['Focus hours', s.focusHours],
    ['Workouts completed', s.workouts],
    ['Fitness consistency', pct(s.fitnessConsistency)],
    ['Habit completion', pct(s.habitRate)],
    ['Average sleep (h)', num(s.sleepAvgHours)],
    ['Average water (ml)', num(s.waterAvgMl, 0)],
    ['Average steps', num(s.stepsAvg, 0)],
    ['Days food logged', daysOf(f && { hit: f.loggedDays, of: f.days })],
    ['Average calories (kcal)', num(f?.kcalAvg, 0)],
    ['Average protein (g)', num(f?.proteinAvg)],
    ['Days on calorie target', daysOf(f?.calorieDays)],
    ['Days protein target met', daysOf(f?.proteinDays)],
    ['Days water goal met', daysOf(f?.waterDays)],
    ['Income', money(s.incomePaise)],
    ['Expenses', money(s.expensePaise)],
    ['Savings', money(s.savingsPaise)],
    ['Active goals', s.goalsActive],
    ['Goal completion', pct(s.goalCompletion)],
    ['Job applications', s.applications],
    ['Interviews', s.interviews],
    ['Offers', s.offers],
    ['Rejections', s.rejections],
    ['Interview rate', pct(s.interviewRate)],
  ].map(([metric, value]) => ({ metric, value }))
  return { summary, daily: r.daily }
}

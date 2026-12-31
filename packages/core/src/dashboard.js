// Everything the Dashboard shows, computed from raw table rows. Shared by web and mobile so both render identical numbers.
import { addDays, eachDay, fmtDay, fmtDuration, formatMoney, monthKey, monthStart, startOfWeek, weekday, plural } from '@lifetrack/utils'
import { habitStats } from './habits'
import { activeDates, dailyProgress } from './progress'
import { addedCardioSteps, gymStatus, planValue, stepsForDay } from './fitness'
import { averageScore, scoresByDay } from './score'
import { goalList, goalRows, visibleGoals } from './goals'
import { STATUS_LABEL as JOB_STATUS_LABEL, appliedInWeek } from './jobs'
import { budgetForMonth, summarize } from './finance'
import { upcomingItems } from './upcoming'
import { todayAgenda } from './agenda'
import { eventsNear } from './calendarView'
import { activeDayStreak } from './streaks'
import { countedMinutes } from './learning'
import { groupTasksForDay } from './tasks'
import { dayStatus } from './nutrition'

export const WIDGETS = [
  { key: 'today', label: 'Today agenda' },
  { key: 'score', label: 'Daily score' },
  { key: 'progress', label: "Today's progress" },
  { key: 'priorities', label: 'Top priorities & tasks' },
  { key: 'upcoming', label: 'Upcoming deadlines' },
  { key: 'stats', label: 'Today at a glance' },
  { key: 'goals', label: 'Goal progress' },
  { key: 'spending', label: 'Monthly spending' },
  { key: 'nutrition', label: 'Food & nutrition' },
  { key: 'weekly', label: 'Weekly score chart' },
  { key: 'activity', label: 'Recent activity' },
  { key: 'quick', label: 'Quick actions' },
  { key: 'getting_started', label: 'Getting started guide' },
]
/** First steps for a new account. Each is ticked off by real data, so the guide disappears by itself once everything has been tried. */
export function gettingStartedSteps({ tasks = [], habits = [], goals = [], transactions = [], healthLogs = [] }) {
  const steps = [
    { key: 'task', label: 'Plan a task', done: tasks.length > 0 },
    { key: 'habit', label: 'Create a habit', done: habits.length > 0 },
    { key: 'goal', label: 'Set a goal', done: goals.length > 0 },
    { key: 'money', label: 'Log an expense', done: transactions.length > 0 },
    { key: 'health', label: "Log today's sleep or water", done: healthLogs.length > 0 },
  ]
  return { steps, done: steps.filter((x) => x.done).length, total: steps.length, complete: steps.every((x) => x.done) }
}

/** Widgets that are only rows of zeros until something has been logged. A new account sees the guide instead of them. */
export const WIDGETS_NEEDING_DATA = ['today', 'score', 'progress', 'stats', 'weekly', 'activity']
/** True until anything at all has been entered, in any module. Takes the table rows to check. */
export const isBrandNew = (...tables) => tables.every((rows) => !rows?.length)

/** A widget is visible unless the user explicitly turned it off (so new widgets appear by default). */
export const isWidgetOn = (prefs, key) => prefs?.[key] !== false

/** The order widgets appear in until the user arranges them, and how wide each wants to be on a 12-column grid. */
const DEFAULT_ORDER = [
  'getting_started',
  'today',
  'score',
  'progress',
  'priorities',
  'stats',
  'weekly',
  'upcoming',
  'goals',
  'spending',
  'nutrition',
  'activity',
  'quick',
]
const WIDGET_SPAN = {
  getting_started: 12,
  today: 7,
  score: 5,
  progress: 7,
  priorities: 5,
  stats: 12,
  weekly: 7,
  upcoming: 5,
  goals: 4,
  spending: 4,
  nutrition: 4,
  activity: 4,
  quick: 12,
}

/** Every widget key in the user's order. Saved keys come first; widgets added to the app later join in their default place. */
export function widgetOrder(prefs, defaults = DEFAULT_ORDER) {
  const saved = Array.isArray(prefs?.order) ? [...new Set(prefs.order.filter((k) => defaults.includes(k)))] : []
  const missing = defaults.filter((k) => !saved.includes(k))
  return [...saved, ...missing]
}

/**
 * Lays visible widgets out in rows of 12 columns: each widget keeps its preferred width while it fits, and a row that ends short is stretched
 * to fill, so hiding or moving a widget never leaves a hole. Returns [{ key, span }] in display order.
 */
export function arrangeWidgets(keys, spanOf = (key) => WIDGET_SPAN[key]) {
  const out = []
  let row = []
  let used = 0
  const flush = () => {
    if (!row.length) return
    const extra = 12 - used
    const each = Math.floor(extra / row.length)
    row.forEach((key, i) => out.push({ key, span: spanOf(key) + each + (i < extra - each * row.length ? 1 : 0) }))
    row = []
    used = 0
  }
  for (const key of keys) {
    if (used + spanOf(key) > 12) flush()
    row.push(key)
    used += spanOf(key)
  }
  flush()
  return out
}

export const QUICK_KINDS = [
  { kind: 'task', label: 'Add task' },
  { kind: 'study', label: 'Start study' },
  { kind: 'workout', label: 'Log workout' },
  { kind: 'expense', label: 'Add expense' },
  { kind: 'water', label: 'Log water' },
  { kind: 'habit', label: 'Complete habit' },
  { kind: 'application', label: 'Job application' },
]

/** Colour tone for a 0–100 daily score (null = nothing planned yet). */
export const scoreTone = (s) => (s == null ? 'primary' : s >= 75 ? 'success' : s >= 40 ? 'primary' : 'warning')

export const greetingFor = (hour) =>
  hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : hour < 22 ? 'Good evening' : 'Good night'
export function relTime(iso, nowMs = Date.now()) {
  const mins = Math.round((nowMs - new Date(iso).getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`
  return `${Math.round(mins / 1440)}d ago`
}

/**
 * Today's headline numbers. `habitStats` is habitStats(); `plan` the weekly workout plan.
 * Habits count when they are due today (or already have a log today) and are not archived.
 */
export function todayHeadlines({ tasks, sessions, healthLogs, transactions, applications, workouts, habitStats, plan, today, weekStart }) {
  const day = groupTasksForDay(tasks, today, today)
  const habitsDue = habitStats.filter((s) => !s.habit.archived_at && (s.due || s.today))
  const todayWorkouts = workouts.filter((x) => x.workout_date === today)
  return {
    priorities: day.priorities,
    hasTasksToday: day.count > 0,
    openTasks: day.priorities.length + day.pending.length,
    doneTasks: day.done.length,
    health: healthLogs.find((h) => h.log_date === today),
    studyMinutes: countedMinutes(sessions.filter((s) => s.session_date === today)),
    studyRunning: sessions.some((s) => s.status === 'running'),
    spentToday: transactions.filter((t) => t.type === 'expense' && t.txn_date === today).reduce((a, t) => a + t.amount_paise, 0),
    appliedThisWeek: appliedInWeek(applications, weekStart),
    habitsDue: habitsDue.length,
    habitsDone: habitsDue.filter((s) => s.today?.status === 'done').length,
    gym: gymStatus(todayWorkouts, planValue(plan, today)),
    workoutName: todayWorkouts[0]?.name,
  }
}

/** Daily score for each day of the week starting at `weekStart`; days after today are null. `scoreFor(date)` returns { score }. */
export function weekScoreSeries(scoreFor, weekStart, today) {
  return eachDay(weekStart, addDays(weekStart, 6)).map((d) => ({ d, label: fmtDay(d, 'EEE'), score: d > today ? null : scoreFor(d).score }))
}

/** The nearest-deadline active goals with their real progress (milestones / study / manual), at most `limit`. */
export function dashboardGoals(goals, milestones, sessions, limit = 4) {
  return visibleGoals(goalRows(goals, milestones, sessions), { tab: 'active' }).slice(0, limit)
}

/**
 * The latest things you did, newest first. `kind` tells the UI which icon to use:
 * task | study | workout | money | job | habit | sleep.
 */
const jobStatus = (s) => JOB_STATUS_LABEL[s] ?? s
export function recentActivity(
  { tasks, sessions, workouts, transactions, history, applications, habitLogs, habits, healthLogs = [], currency },
  limit = 8,
) {
  // Everything ever done passes by here and only the newest few are shown, so only those are kept on the way, and only those are put into words.
  const newest = []
  const pass = (at, kind, text) => {
    let place = newest.length
    while (place > 0 && newest[place - 1].at < at) place-- // of two at the same moment, the one that came first stays ahead
    if (place >= limit) return
    newest.splice(place, 0, { at, kind, text })
    if (newest.length > limit) newest.pop()
  }
  const appOf = new Map(applications.map((x) => [x.id, x]))
  const habitOf = new Map(habits.map((x) => [x.id, x]))
  for (const t of tasks) if (t.status === 'done' && t.completed_at) pass(t.completed_at, 'task', () => `Completed “${t.title}”`)
  for (const s of sessions)
    if (s.status === 'completed' && s.ended_at)
      pass(
        s.ended_at,
        'study',
        () => `Studied ${fmtDuration(s.duration_seconds / 60)}${s.problems_solved ? ` · ${plural(s.problems_solved, 'problem')}` : ''}`,
      )
  for (const x of workouts) if (x.status === 'completed') pass(x.created_at, 'workout', () => `Workout: ${x.name}`)
  for (const t of transactions)
    pass(
      t.created_at,
      'money',
      () =>
        `${t.type === 'income' ? 'Income' : t.type === 'savings' ? 'Saved' : 'Spent'} ${formatMoney(t.amount_paise, currency)} · ${t.category}`,
    )
  for (const h of history) {
    const app = appOf.get(h.application_id)
    if (app)
      pass(
        h.changed_at,
        'job',
        () => `${app.company}: ${h.from_status ? `${jobStatus(h.from_status)} → ` : 'added as '}${jobStatus(h.to_status)}`,
      )
  }
  for (const l of habitLogs) {
    const habit = l.status === 'done' && habitOf.get(l.habit_id)
    if (habit) pass(l.updated_at ?? l.created_at, 'habit', () => `Checked in: ${habit.name}`)
  }
  // Only nights that were actually recorded: a day with just water or steps is not a sleep entry.
  for (const h of healthLogs)
    if (h.sleep_minutes != null && h.created_at) pass(h.created_at, 'sleep', () => `Logged sleep · ${fmtDuration(h.sleep_minutes)}`)
  return newest.map(({ at, kind, text }) => ({ at, kind, text: text() }))
}

/**
 * @param d { tasks, studySessions, workouts, healthLogs, transactions, applications, history, interviews, goals, milestones, habits, habitLogs, foodLogs?, nutritionSettings?, events?, exceptions? }
 * Calendar events (`events` + `exceptions`) are listed in the agenda and in Upcoming; they never count as work done or left.
 */
export function dashboardData(d, { settings, today, tz = settings.timezone, nowMs = Date.now() }) {
  const w = settings.week_starts_on
  const stats = habitStats(d.habits, d.habitLogs, today, w)
  const events = eventsNear(d.events, d.exceptions, today, addDays(today, 7)) // the week Upcoming looks ahead
  const healthOn = (date) => d.healthLogs.find((h) => h.log_date === date) ?? null
  const progressFor = (date) =>
    dailyProgress({
      date,
      tasks: d.tasks,
      habits: d.habits,
      habitLogs: d.habitLogs,
      sessions: d.studySessions,
      workouts: d.workouts,
      health: healthOn(date) ?? undefined,
      settings,
    })
  const scoreFor = scoresByDay({
    tasks: d.tasks,
    habits: d.habits,
    habitLogs: d.habitLogs,
    sessions: d.studySessions,
    workouts: d.workouts,
    healthLogs: d.healthLogs,
    applications: d.applications,
    interviews: d.interviews,
    settings,
    tz,
  })

  const weekStart = startOfWeek(today, w)
  const weekScores = weekScoreSeries(scoreFor, weekStart, today)
  const head = todayHeadlines({
    tasks: d.tasks,
    sessions: d.studySessions,
    healthLogs: d.healthLogs,
    transactions: d.transactions,
    applications: d.applications,
    workouts: d.workouts,
    habitStats: stats,
    plan: settings.workout_plan,
    today,
    weekStart,
  })
  const health = healthOn(today)
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(new Date(nowMs))) % 24

  return {
    habitStats: stats,
    progress: progressFor(today),
    score: scoreFor(today),
    weekScores,
    weekAvg: averageScore(
      weekScores.map((x) => ({ date: x.d, score: x.score })),
      today,
    ).avg,
    activeGoals: goalList(d.goals, d.milestones, d.studySessions).slice(0, 4),
    nutrition: dayStatus(d.foodLogs ?? [], d.nutritionSettings ?? null, today),
    month: summarize(d.transactions, monthKey(today), budgetForMonth(d.budgets, monthStart(today), settings.monthly_budget_paise)),
    agenda: todayAgenda(
      {
        tasks: d.tasks,
        habits: d.habits,
        habitLogs: d.habitLogs,
        workouts: d.workouts,
        routines: d.routines,
        interviews: d.interviews,
        applications: d.applications,
        reminders: d.reminders,
        topics: d.topics,
        recurringRules: d.recurringRules,
        events,
        exceptions: d.exceptions,
      },
      { today, tz, weekStartsOn: w, workoutPlan: settings.workout_plan },
    ),
    upcoming: upcomingItems(
      {
        tasks: d.tasks,
        interviews: d.interviews,
        applications: d.applications,
        goals: d.goals,
        milestones: d.milestones,
        reminders: d.reminders,
        recurring: d.recurringRules,
        events,
        exceptions: d.exceptions,
      },
      { today, tz, nowMs },
    ),
    gettingStarted: gettingStartedSteps({
      tasks: d.tasks,
      habits: d.habits,
      goals: d.goals,
      transactions: d.transactions,
      healthLogs: d.healthLogs,
    }),
    openToday: head.openTasks,
    doneTodayTasks: head.doneTasks,
    hasTasksToday: head.hasTasksToday,
    topTasks: head.priorities,
    health,
    stepsToday: stepsForDay(health, d.workouts, today),
    cardioStepsToday: addedCardioSteps(health, d.workouts, today),
    studyMin: head.studyMinutes,
    timerRunning: head.studyRunning,
    weekApps: head.appliedThisWeek,
    spentToday: head.spentToday,
    habitsDue: head.habitsDue,
    habitsDone: head.habitsDone,
    todayWorkouts: d.workouts.filter((x) => x.workout_date === today),
    gym: head.gym,
    streak: activeDayStreak(
      activeDates({ habitLogs: d.habitLogs, tasks: d.tasks, sessions: d.studySessions, workouts: d.workouts }, tz),
      today,
    ),
    activity: recentActivity({
      tasks: d.tasks,
      sessions: d.studySessions,
      workouts: d.workouts,
      transactions: d.transactions,
      history: d.history,
      applications: d.applications,
      habitLogs: d.habitLogs,
      habits: d.habits,
      currency: settings.currency,
    }),
    greeting: greetingFor(hour),
  }
}

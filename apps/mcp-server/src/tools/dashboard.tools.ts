// Cross-module overviews. Each module's figures appear only when the connection may read that module; the numbers come from the same functions the
// web and mobile dashboards use.
import { z } from 'zod'
import { dashboardData } from '@lifetrack/core/dashboard'
import { todayList } from '@lifetrack/core/agenda'
import { buildInsightsReport, periodFor } from '@lifetrack/core/insights'
import { healthLogsWithDrinks } from '@lifetrack/core/nutrition'
import type { Row, TableName } from '@lifetrack/types'
import type { AgendaItem, DashboardData, InsightsReport, TodayList } from '@lifetrack/types/core'
import { addDays } from '@lifetrack/utils'
import { day, month } from '../utils/validation'
import { defineTool, money, round, sees, visible, type ToolContext } from './shared'

/** Which module a line of the day's agenda belongs to. */
const KIND_MODULE: Record<AgendaItem['kind'], string> = {
  task: 'goals', habit: 'habits', workout: 'health', interview: 'career', revision: 'career', followup: 'career', bill: 'finance', reminder: 'dashboard', event: 'dashboard',
}

export const notIncluded = (ctx: ToolContext, modules: string[]) => modules.filter((m) => !sees(ctx, m))

export async function agendaData(ctx: ToolContext) {
  const [tasks, habits, habitLogs, workouts, routines, interviews, applications, reminders, topics, recurringRules, events, exceptions] = await Promise.all([
    visible(ctx, 'goals', 'tasks'), visible(ctx, 'habits', 'habits'), visible(ctx, 'habits', 'habit_logs'), visible(ctx, 'health', 'workouts'),
    visible(ctx, 'health', 'routines'), visible(ctx, 'career', 'interview_events'), visible(ctx, 'career', 'job_applications'),
    visible(ctx, 'dashboard', 'reminders'), visible(ctx, 'career', 'learning_topics'), visible(ctx, 'finance', 'recurring_rules'),
    visible(ctx, 'dashboard', 'calendar_events'), visible(ctx, 'dashboard', 'calendar_event_exceptions'),
  ])
  return { tasks, habits, habitLogs, workouts, routines, interviews, applications, reminders, topics, recurringRules, events, exceptions }
}

const agendaItem = (i: AgendaItem) => ({
  type: i.kind,
  title: i.title,
  time: i.time ?? null,
  done: i.done,
  ...(i.kind === 'task' ? { task_id: i.refId, priority: i.priority } : {}),
  ...(i.kind === 'habit' ? { habit_id: i.refId } : {}),
  ...(i.date ? { date: i.date } : {}),
  ...(i.amount_paise ? { amount: money(i.amount_paise) } : {}),
})

/** The lines this connection may see. Leaving out the rows is not enough: the planned workout of the day comes from the settings. */
export const agendaItems = (ctx: ToolContext, lines: AgendaItem[]) => lines.filter((i) => sees(ctx, KIND_MODULE[i.kind])).map(agendaItem)

export async function todayOverview(ctx: ToolContext) {
  const list: TodayList = todayList(await agendaData(ctx), { today: ctx.today, tz: ctx.tz, weekStartsOn: ctx.weekStartsOn, workoutPlan: ctx.settings.workout_plan })
  const items = (lines: AgendaItem[]) => agendaItems(ctx, lines)
  return {
    date: ctx.today,
    timezone: ctx.tz,
    overdue: items(list.overdue),
    timed: items(list.timed),
    anytime: items(list.anytime),
    done: items(list.done),
    not_included: notIncluded(ctx, ['goals', 'habits', 'health', 'career', 'finance']),
  }
}

export async function dashboardSummary(ctx: ToolContext) {
  const v = <T extends TableName>(module: string, table: T) => visible(ctx, module, table)
  // A goal measured by study time needs the sessions to show its percentage, even when study figures themselves are not shared.
  const sessionsFor = sees(ctx, 'goals') ? 'goals' : 'career'
  const [
    tasks, studySessions, workouts, rawHealth, water, transactions, budgets, applications, history, interviews, goals, milestones, habits, habitLogs,
    routines, reminders, topics, recurringRules,
  ] = await Promise.all([
    v('goals', 'tasks'), v(sessionsFor, 'study_sessions'), v('health', 'workouts'), v('health', 'health_logs'), v('health', 'water_logs'),
    v('finance', 'transactions'), v('finance', 'budgets'), v('career', 'job_applications'), v('career', 'application_history'),
    v('career', 'interview_events'), v('goals', 'goals'), v('goals', 'milestones'), v('habits', 'habits'), v('habits', 'habit_logs'),
    v('health', 'routines'), v('dashboard', 'reminders'), v('career', 'learning_topics'), v('finance', 'recurring_rules'),
  ])
  const healthLogs = healthLogsWithDrinks(rawHealth, water)
  const d = dashboardData(
    { tasks, studySessions, workouts, healthLogs, transactions, budgets, applications, history, interviews, goals, milestones, habits, habitLogs, routines, reminders, topics, recurringRules },
    { settings: ctx.settings, today: ctx.today, tz: ctx.tz, nowMs: ctx.now },
  ) as DashboardData
  const out: Record<string, unknown> = {
    date: ctx.today,
    timezone: ctx.tz,
    currency: ctx.settings.currency,
    // The score blends several modules: it is only meaningful when all of them can be read.
    daily_score: ['goals', 'habits', 'career', 'health'].every((m) => sees(ctx, m)) ? { today: d.score.score, week_average: d.weekAvg } : null,
    active_day_streak: d.streak,
    upcoming: d.upcoming.items.map((u) => ({ title: u.title, date: u.date ?? null, type: u.kind })),
    not_included: notIncluded(ctx, ['goals', 'habits', 'career', 'health', 'finance']),
  }
  if (sees(ctx, 'goals')) {
    out.tasks_today = { open: d.openToday, done: d.doneTodayTasks, top: d.topTasks.map((t) => ({ task_id: t.id, title: t.title, priority: t.priority })) }
    out.goals = d.activeGoals.map((x) => ({ goal_id: x.g.id, title: x.g.title, percent: x.p.percent, due_date: x.g.due_date ?? null }))
  }
  if (sees(ctx, 'habits')) out.habits_today = { due: d.habitsDue, done: d.habitsDone }
  if (sees(ctx, 'career')) out.study = { minutes_today: round(d.studyMin, 0), daily_target_minutes: ctx.settings.daily_study_target_minutes, applications_this_week: d.weekApps }
  if (sees(ctx, 'health')) {
    out.health_today = {
      sleep_minutes: d.health?.sleep_minutes ?? null, water_ml: d.health?.water_ml ?? null, water_goal_ml: ctx.settings.water_goal_ml,
      steps: d.stepsToday, steps_goal: ctx.settings.steps_goal, gym: d.gym,
    }
  }
  if (sees(ctx, 'finance')) {
    out.money_this_month = {
      income: money(d.month.income), expense: money(d.month.expense), savings: money(d.month.savings), budget: money(d.month.budget || null),
      budget_remaining: money(d.month.remaining), spent_today: money(d.spentToday),
    }
  }
  return out
}

/** The report's tables and the module each belongs to. */
const INSIGHT_TABLES = {
  habits: 'habits', habit_logs: 'habits', habit_pauses: 'habits', study_sessions: 'career', focus_sessions: 'career', learning_topics: 'career', goals: 'goals',
  milestones: 'goals', job_applications: 'career', application_history: 'career', interview_events: 'career', workouts: 'health', exercise_logs: 'health',
  health_logs: 'health', transactions: 'finance', tasks: 'goals',
} satisfies { [T in TableName]?: string }
type InsightTables = { [T in keyof typeof INSIGHT_TABLES]?: Row<T>[] }

/** The web app's Insights report for a period, over only the modules this connection may read. */
export async function insightsReport(ctx: ToolContext, kind: 'week' | 'month', anchor: string) {
  const raw: InsightTables = {}
  const load = async (table: keyof InsightTables) => void Object.assign(raw, { [table]: await visible(ctx, INSIGHT_TABLES[table], table) })
  await Promise.all((Object.keys(INSIGHT_TABLES) as (keyof InsightTables)[]).map(load))
  // As in the dashboard: goal progress needs study time even when study figures are not shared (the callers leave those figures out).
  if (sees(ctx, 'goals') && !sees(ctx, 'career')) raw.study_sessions = await ctx.data.rows('study_sessions')
  if (sees(ctx, 'health')) raw.health_logs = healthLogsWithDrinks(raw.health_logs ?? [], await ctx.data.rows('water_logs'))
  return buildInsightsReport(raw, {
    kind, range: periodFor(kind, anchor, ctx.weekStartsOn), today: ctx.today, weekStartsOn: ctx.weekStartsOn, plan: ctx.settings.workout_plan, tz: ctx.tz,
    historyMonths: 1,
  }) as InsightsReport
}

async function periodOverview(ctx: ToolContext, kind: 'week' | 'month', anchor: string) {
  const report = await insightsReport(ctx, kind, anchor)
  const c = report.current
  const out: Record<string, unknown> = {
    period: { ...report.ranges.current, partial: report.ranges.partial },
    currency: ctx.settings.currency,
    not_included: notIncluded(ctx, ['goals', 'habits', 'career', 'health', 'finance']),
  }
  if (c.tasks) out.tasks = { planned: c.tasks.planned, done: c.tasks.done, completion_rate: round(c.tasks.rate, 2), on_time_rate: round(c.tasks.onTimeRate, 2) }
  if (c.learning && sees(ctx, 'career')) out.study = { minutes: c.learning.studyMinutes, sessions: c.learning.sessions, problems_solved: c.learning.problems, active_days: c.learning.activeDays, by_subject: c.learning.topics.slice(0, 8) }
  if (c.habits) out.habits = { done: c.habits.done, expected: c.habits.expected, completion_rate: round(c.habits.rate, 2) }
  if (c.career && sees(ctx, 'goals')) out.goals = { active: c.career.goalsActive, completed_total: c.career.goalsCompleted, average_progress: c.career.goalAvgProgress }
  if (c.career?.available) out.job_search = { applications: c.career.applications, interviews: c.career.interviews, offers: c.career.offers, rejections: c.career.rejections }
  if (c.fitness) out.workouts = { count: c.fitness.workouts, minutes: c.fitness.minutes, skipped: c.fitness.skipped }
  if (c.health) out.sleep_and_health = { nights_logged: c.health.nightsLogged, average_sleep_minutes: c.health.sleepAvgMinutes, average_steps: c.health.stepsAvg, average_water_ml: c.health.waterAvgMl }
  if (c.finance) {
    out.finance = {
      income: money(c.finance.income), expense: money(c.finance.expense), savings: money(c.finance.savings), net: money(c.finance.net),
      top_categories: c.finance.categories.slice(0, 5).map((x) => ({ category: x.category, amount: money(x.paise) })),
    }
  }
  return out
}

const none = z.object({})

export const dashboardTools = [
  defineTool({ name: 'get_dashboard_summary', input: none, run: (_args, ctx) => dashboardSummary(ctx) }),
  defineTool({ name: 'get_today_overview', input: none, run: (_args, ctx) => todayOverview(ctx) }),
  defineTool({
    name: 'get_weekly_overview',
    input: z.object({ week_of: day.optional().describe('Any day in the week. Default: this week.'), weeks_ago: z.number().int().min(0).max(104).optional() }),
    run: (args, ctx) => periodOverview(ctx, 'week', args.week_of ?? addDays(ctx.today, -7 * (args.weeks_ago ?? 0))),
  }),
  defineTool({
    name: 'get_monthly_overview',
    input: z.object({ month: month.optional().describe('Default: this month.') }),
    run: (args, ctx) => periodOverview(ctx, 'month', args.month ? `${args.month}-01` : ctx.today),
  }),
]

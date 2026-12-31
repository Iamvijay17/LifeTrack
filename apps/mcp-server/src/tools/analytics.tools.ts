// Time Audit, trends and comparisons. Days are the person's own calendar days, in their time zone.
import { z } from 'zod'
import { rangeSummary } from '@lifetrack/core/timeAudit'
import { scoresByDay } from '@lifetrack/core/score'
import { countedMinutes } from '@lifetrack/core/learning'
import { healthLogsWithDrinks } from '@lifetrack/core/nutrition'
import type { InsightsReport, TimeRange } from '@lifetrack/types/core'
import { addDays, diffDays, eachDay, zonedToMs } from '@lifetrack/utils'
import { day, month } from '../utils/validation'
import { ToolError } from '../middleware/error-handler'
import { insightsReport, notIncluded } from './dashboard.tools'
import { goalCompletion } from './goals.tools'
import { defineTool, money, period, round, sees, visible, type ToolContext } from './shared'

/** Entries that could touch the days asked for: one day of slack on each side covers time zones and overnight blocks. */
async function timeData(ctx: ToolContext, from: string, to: string) {
  const start = new Date(zonedToMs(addDays(from, -1), '00:00', ctx.tz)).toISOString()
  const end = new Date(zonedToMs(addDays(to, 2), '00:00', ctx.tz)).toISOString()
  const [finished, running, categories] = await Promise.all([
    ctx.data.query('time_entries', (q) => q.lt('start_at', end).gt('end_at', start).order('start_at')),
    ctx.data.query('time_entries', (q) => q.lt('start_at', end).is('end_at', null).order('start_at')),
    ctx.data.rows('time_categories'),
  ])
  const entries = [...finished, ...running]
  return rangeSummary(entries, { from, to }, ctx.tz, categories, { nowMs: ctx.now, today: ctx.today }) as TimeRange
}

const comparison = (ctx: ToolContext, report: InsightsReport) => ({
  current: report.ranges.current,
  previous: { from: report.ranges.previous.from, to: report.ranges.previous.upto },
  note: report.ranges.partial ? 'The current period is not over: it is compared with the same number of days of the previous one.' : null,
  currency: ctx.settings.currency,
  metrics: report.comparison
    // Study time is also loaded to work out goal progress, so its figures are held back unless Career & Learning can be read.
    .filter((m) => (m.cur != null || m.prev != null) && (m.group !== 'Career & Learning' || sees(ctx, 'career')))
    .map((m) => {
      const value = (v: number | null) => (v == null ? null : m.kind === 'money' ? money(v) : m.kind === 'rate' ? round(v, 2) : round(v, 1))
      return { area: m.group, metric: m.label, unit: m.kind, current: value(m.cur), previous: value(m.prev), change: value(m.diff), verdict: m.verdict }
    }),
  not_included: notIncluded(ctx, ['goals', 'habits', 'career', 'health', 'finance']),
})

export const analyticsTools = [
  defineTool({
    name: 'get_time_audit',
    input: z.object({ from: day.optional(), to: day.optional().describe('Default: today. With no dates: the last 7 days.') }),
    run: async (args, ctx) => {
      const range = period(ctx, args, 7)
      if (diffDays(range.to, range.from) > 91) throw new ToolError('Ask for at most 92 days at a time.')
      const s = await timeData(ctx, range.from, range.to)
      return {
        range: s.range,
        timezone: ctx.tz,
        days_with_entries: s.trackedDays,
        total_minutes: s.totals.tracked,
        productive_minutes: s.totals.productive,
        sleep_minutes: s.totals.sleep,
        productive_percent_of_waking_logged_time: s.productivityPct,
        by_category: s.byCategory.map((c) => ({ category: c.label, minutes: c.minutes, productive: c.productive })),
        by_day: s.rows.filter((r) => r.hasData).map((r) => ({ date: r.date, tracked_minutes: r.tracked, productive_minutes: r.productive })),
      }
    },
  }),

  defineTool({
    name: 'get_productivity_trends',
    input: z.object({ days: z.number().int().min(3).max(62).optional().describe('Default 14.') }),
    run: async (args, ctx) => {
      const to = ctx.today
      const from = addDays(to, -((args.days ?? 14) - 1))
      const [tasks, habits, habitLogs, sessions, workouts, rawHealth, applications, interviews] = await Promise.all([
        visible(ctx, 'goals', 'tasks'), visible(ctx, 'habits', 'habits'), visible(ctx, 'habits', 'habit_logs'), visible(ctx, 'career', 'study_sessions'),
        visible(ctx, 'health', 'workouts'), visible(ctx, 'health', 'health_logs'), visible(ctx, 'career', 'job_applications'), visible(ctx, 'career', 'interview_events'),
      ])
      const health = sees(ctx, 'health') ? healthLogsWithDrinks(rawHealth, await ctx.data.rows('water_logs')) : rawHealth
      const audit = await timeData(ctx, from, to)
      const scoreFor = ['goals', 'habits', 'career', 'health'].every((m) => sees(ctx, m))
        ? scoresByDay({ tasks, habits, habitLogs, sessions, workouts, healthLogs: health, applications, interviews, settings: ctx.settings, tz: ctx.tz })
        : null
      return {
        from, to,
        days: eachDay(from, to).map((date) => {
          const audited = audit.rows.find((r) => r.date === date)
          return {
            date,
            score: scoreFor?.(date).score ?? null,
            tasks_done: sees(ctx, 'goals') ? tasks.filter((t) => t.status === 'done' && t.due_date === date).length : null,
            habits_done: sees(ctx, 'habits') ? habitLogs.filter((l) => l.status === 'done' && l.log_date === date).length : null,
            study_minutes: sees(ctx, 'career') ? round(countedMinutes(sessions.filter((s) => s.session_date === date)), 0) : null,
            productive_minutes_logged: audited?.hasData ? audited.productive : null,
          }
        }),
        not_included: notIncluded(ctx, ['goals', 'habits', 'career', 'health']),
      }
    },
  }),

  defineTool({
    name: 'get_weekly_comparison',
    input: z.object({ week_of: day.optional().describe('Any day of the week to compare with the one before it. Default: this week.') }),
    run: async (args, ctx) => comparison(ctx, await insightsReport(ctx, 'week', args.week_of ?? ctx.today)),
  }),

  defineTool({
    name: 'get_monthly_comparison',
    input: z.object({ month: month.optional().describe('Default: this month.') }),
    run: async (args, ctx) => comparison(ctx, await insightsReport(ctx, 'month', args.month ? `${args.month}-01` : ctx.today)),
  }),

  defineTool({ name: 'get_goal_completion_rate', input: z.object({}), run: (_args, ctx) => goalCompletion(ctx) }),
]

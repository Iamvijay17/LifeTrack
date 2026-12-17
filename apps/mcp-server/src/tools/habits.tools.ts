// Habits and the daily routine.
import { z } from 'zod'
import { habitStats, scheduleLabel } from '@lifetrack/core/habits'
import { withPauses } from '@lifetrack/core/streaks'
import { todayAgenda } from '@lifetrack/core/agenda'
import { addDays } from '@lifetrack/utils'
import { day, text } from '../utils/validation'
import { ToolError } from '../middleware/error-handler'
import type { Row } from '../services/data'
import { agendaData, agendaItem } from './dashboard.tools'
import { defineTool, pick, round, type ToolContext } from './shared'

async function habitData(ctx: ToolContext) {
  const [habits, logs, pauses] = await Promise.all([ctx.data.rows('habits'), ctx.data.rows('habit_logs'), ctx.data.rows('habit_pauses')])
  return { habits: withPauses(habits, pauses) as Row[], logs }
}
const active = (habits: Row[]) => habits.filter((h) => !h.archived_at)
const stats = (ctx: ToolContext, habits: Row[], logs: Row[]) => habitStats(habits, logs, ctx.today, ctx.weekStartsOn) as any[]

export async function habitsToday(ctx: ToolContext) {
  const { habits, logs } = await habitData(ctx)
  return {
    date: ctx.today,
    habits: stats(ctx, active(habits), logs).map((s) => ({
      habit_id: s.habit.id, name: s.habit.name, schedule: scheduleLabel(s.habit), status_today: s.today?.status ?? null, due_today: s.due,
      current_streak: s.current, streak_unit: s.unit === 'w' ? 'weeks' : 'days',
    })),
  }
}

export const habitTools = [
  defineTool({ name: 'get_habits', input: z.object({}), run: (_args, ctx) => habitsToday(ctx) }),

  defineTool({
    name: 'get_habit_streaks',
    input: z.object({}),
    run: async (_args, ctx) => {
      const { habits, logs } = await habitData(ctx)
      return {
        habits: stats(ctx, active(habits), logs)
          .map((s) => ({
            habit_id: s.habit.id, name: s.habit.name, current_streak: s.current, longest_streak: s.longest, streak_unit: s.unit === 'w' ? 'weeks' : 'days',
            completion_last_30_days: round(s.rate30, 2), completion_all_time: round(s.rateAll, 2),
          }))
          .sort((a, b) => b.current_streak - a.current_streak),
      }
    },
  }),

  defineTool({
    name: 'get_daily_routine',
    input: z.object({ date: day.optional().describe('Default: today.') }),
    run: async (args, ctx) => {
      const date = args.date ?? ctx.today
      const plan: any = todayAgenda(await agendaData(ctx), { today: date, tz: ctx.tz, weekStartsOn: ctx.weekStartsOn, workoutPlan: ctx.settings.workout_plan })
      return { date, timed: plan.timed.map(agendaItem), anytime: plan.anytime.map(agendaItem), done: plan.done.map(agendaItem) }
    },
  }),

  defineTool({
    name: 'log_habit_completion',
    input: z.object({
      habit: text(120).describe('Habit name or id.'),
      date: day.optional().describe('Default: today.'),
      status: z.enum(['done', 'skipped', 'rest']).optional().describe('Default: done.'),
    }),
    run: async (args, ctx) => {
      const { habits } = await habitData(ctx)
      const habit = pick(active(habits), args.habit, (h) => h.name, 'habit')
      const date = args.date ?? ctx.today
      if (date > ctx.today) throw new ToolError('A habit cannot be logged for a future date.')
      if (date < habit.start_date) throw new ToolError(`"${habit.name}" started on ${habit.start_date}.`)
      const status = args.status ?? 'done'
      await ctx.data.api.setHabitStatus(habit.id, date, status)
      return { saved: true, habit_id: habit.id, name: habit.name, date, status }
    },
  }),

  defineTool({
    name: 'get_habit_history',
    input: z.object({ habit: text(120).optional().describe('Habit name or id. Default: all active habits.'), days: z.number().int().min(1).max(366).optional().describe('Default 30.') }),
    run: async (args, ctx) => {
      const { habits, logs } = await habitData(ctx)
      const chosen = args.habit ? [pick(habits, args.habit, (h) => h.name, 'habit')] : active(habits)
      const from = addDays(ctx.today, -((args.days ?? 30) - 1))
      return {
        from, to: ctx.today,
        note: 'Only days with a record are listed: done, skipped or rest.',
        habits: chosen.map((h) => ({
          habit_id: h.id, name: h.name, schedule: scheduleLabel(h), started: h.start_date,
          log: logs.filter((l) => l.habit_id === h.id && l.log_date >= from && l.log_date <= ctx.today).sort((a, b) => a.log_date.localeCompare(b.log_date)).map((l) => ({ date: l.log_date, status: l.status })),
        })),
      }
    },
  }),
]

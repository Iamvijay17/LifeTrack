// Habits and the daily routine.
import { z } from 'zod'
import { blankHabit, habitFormSchema, habitToForm } from '@lifetrack/schemas'
import { habitStats, scheduleLabel } from '@lifetrack/core/habits'
import { withPauses } from '@lifetrack/core/streaks'
import { todayAgenda } from '@lifetrack/core/agenda'
import type { Row } from '@lifetrack/types'
import type { Agenda, HabitStat } from '@lifetrack/types/core'
import { addDays } from '@lifetrack/utils'
import { day, text } from '../utils/validation'
import { ToolError } from '../middleware/error-handler'
import { agendaData, agendaItems } from './dashboard.tools'
import { defineTool, pick, round, type ToolContext } from './shared'

type Habit = Row<'habits'>
async function habitData(ctx: ToolContext) {
  const [habits, logs, pauses] = await Promise.all([ctx.data.rows('habits'), ctx.data.rows('habit_logs'), ctx.data.rows('habit_pauses')])
  return { habits: withPauses(habits, pauses) as Habit[], logs }
}
const active = (habits: Habit[]) => habits.filter((h) => !h.archived_at)
const stats = (ctx: ToolContext, habits: Habit[], logs: Row<'habit_logs'>[]): HabitStat[] => habitStats(habits, logs, ctx.today, ctx.weekStartsOn)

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

// The web dialog's first colour.
const HABIT_COLOR = '#8B5CF6'
const weekdays = z.array(z.number().int().min(0).max(6)).max(7)
const scheduleFields = {
  description: text(300).optional(),
  frequency: z.enum(['daily', 'weekly', 'custom']).optional(),
  days_of_week: weekdays.optional().describe('For frequency "custom": 0 is Sunday, 6 is Saturday.'),
  weekly_target: z.number().int().min(1).max(7).optional().describe('For frequency "weekly": times a week.'),
}
function habitPayload(form: unknown) {
  const parsed = habitFormSchema.safeParse(form)
  if (!parsed.success) throw new ToolError(parsed.error.issues.map((i) => i.message).join(' '))
  return { ...parsed.data, days_of_week: parsed.data.frequency === 'custom' ? parsed.data.days_of_week : [] }
}
const defined = (o: object) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))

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
      const plan: Agenda = todayAgenda(await agendaData(ctx), { today: date, tz: ctx.tz, weekStartsOn: ctx.weekStartsOn, workoutPlan: ctx.settings.workout_plan })
      return { date, timed: agendaItems(ctx, plan.timed), anytime: agendaItems(ctx, plan.anytime), done: agendaItems(ctx, plan.done) }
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

  defineTool({
    name: 'create_habit',
    input: z.object({ name: text(80).min(1), ...scheduleFields, start_date: day.optional().describe('Default: today.') }),
    run: async (args, ctx) => {
      const same = active(await ctx.data.rows('habits')).find((h) => h.name.toLowerCase() === args.name.toLowerCase())
      if (same) throw new ToolError(`There is already a habit called "${same.name}". Use update_habit to change it.`, 'already_logged')
      const payload = habitPayload({ ...blankHabit(ctx.today, HABIT_COLOR), ...defined(args) })
      const row = await ctx.data.api.saveRow('habits', null, payload)
      return { saved: true, habit_id: row.id, name: row.name, schedule: scheduleLabel(row), starts: row.start_date }
    },
  }),

  defineTool({
    name: 'update_habit',
    input: z.object({ habit: text(120).describe('Habit name or id.'), name: text(80).min(1).optional(), ...scheduleFields }),
    run: async (args, ctx) => {
      const { habit: ref, ...changes } = args
      const habit = pick(active(await ctx.data.rows('habits')), ref, (h) => h.name, 'habit')
      const patch = defined(changes)
      if (!Object.keys(patch).length) throw new ToolError('Say what to change.')
      const payload = habitPayload({ ...habitToForm(habit as never), ...patch })
      await ctx.data.api.saveRow('habits', habit, payload)
      return { saved: true, habit_id: habit.id, name: payload.name, schedule: scheduleLabel({ ...habit, ...payload }), previous_schedule: scheduleLabel(habit) }
    },
  }),
]

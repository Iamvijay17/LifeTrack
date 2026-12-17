// Sleep & Health. Only what the person recorded; nothing here is a diagnosis.
import { z } from 'zod'
import { healthFormSchema, healthToForm } from '@lifetrack/schemas'
import { sleepConsistency, sleepGoalOf } from '@lifetrack/core/sleep'
import { healthLogsWithDrinks } from '@lifetrack/core/nutrition'
import { stepsForDay } from '@lifetrack/core/fitness'
import { eachDay, sleepMinutes } from '@lifetrack/utils'
import { day, hhmm, text } from '../utils/validation'
import { ToolError } from '../middleware/error-handler'
import type { Row } from '../services/data'
import { defineTool, period, round, type ToolContext } from './shared'

const DISCLAIMER = 'Self-recorded data, shown as recorded. Not medical advice or a diagnosis.'
const clock = (t: string | null | undefined) => (t ? t.slice(0, 5) : null)
const night = (l: Row) => ({
  date: l.log_date, bedtime: clock(l.bedtime), wake_time: clock(l.wake_time), sleep_minutes: l.sleep_minutes ?? null, sleep_quality_1_to_5: l.sleep_quality ?? null,
})
const hasSleep = (l: Row) => l.sleep_minutes != null || l.bedtime || l.wake_time || l.sleep_quality != null

const logsBetween = (ctx: ToolContext, from: string, to: string) =>
  ctx.data.query('health_logs', (q) => q.gte('log_date', from).lte('log_date', to).order('log_date'))
const waterBetween = (ctx: ToolContext, from: string, to: string) =>
  ctx.data.query('water_logs', (q) => q.gte('log_date', from).lte('log_date', to).order('log_date'))

export async function sleepSummary(ctx: ToolContext, days = 7) {
  const range = period(ctx, {}, days)
  const logs = await logsBetween(ctx, range.from, range.to)
  const goalMinutes = sleepGoalOf(ctx.settings)
  const c = sleepConsistency(logs, { goalMinutes })
  const slept = logs.filter((l) => l.sleep_minutes != null)
  const quality = logs.filter((l) => l.sleep_quality != null)
  return {
    ...range,
    nights_logged: c.nightsLogged,
    average_sleep_minutes: slept.length ? round(slept.reduce((a, l) => a + l.sleep_minutes, 0) / slept.length, 0) : null,
    sleep_goal_minutes: goalMinutes,
    nights_meeting_goal: c.nightsMetGoal,
    average_bedtime: c.avgBedtime,
    average_wake_time: c.avgWake,
    schedule_regularity: c.label,
    average_quality_1_to_5: quality.length ? round(quality.reduce((a, l) => a + l.sleep_quality, 0) / quality.length, 1) : null,
    disclaimer: DISCLAIMER,
  }
}

export const sleepTools = [
  defineTool({
    name: 'get_sleep_history',
    lock: ['health'],
    input: z.object({ from: day.optional(), to: day.optional() }),
    run: async (args, ctx) => {
      const range = period(ctx, args, 14)
      const [logs, naps] = await Promise.all([
        logsBetween(ctx, range.from, range.to),
        ctx.data.query('sleep_sessions', (q) => q.gte('log_date', range.from).lte('log_date', range.to).order('log_date')),
      ])
      return {
        ...range,
        nights: logs.filter(hasSleep).map(night),
        naps: naps.map((n) => ({ date: n.log_date, start: clock(n.start_time), end: clock(n.end_time), minutes: n.duration_minutes })),
        disclaimer: DISCLAIMER,
      }
    },
  }),

  defineTool({
    name: 'get_sleep_summary',
    lock: ['health'],
    input: z.object({ days: z.number().int().min(1).max(366).optional().describe('Default 7.') }),
    run: (args, ctx) => sleepSummary(ctx, args.days ?? 7),
  }),

  defineTool({
    name: 'get_daily_health_log',
    lock: ['health'],
    input: z.object({ date: day.optional().describe('Default: today. Sleep is filed under the wake-up date.') }),
    run: async (args, ctx) => {
      const date = args.date ?? ctx.today
      const [logs, water, naps] = await Promise.all([
        logsBetween(ctx, date, date), waterBetween(ctx, date, date), ctx.data.query('sleep_sessions', (q) => q.eq('log_date', date).order('start_time')),
      ])
      const log: Row | undefined = healthLogsWithDrinks(logs, water).find((l: Row) => l.log_date === date)
      if (!log) return { date, logged: false, disclaimer: DISCLAIMER }
      return {
        logged: true,
        ...night(log),
        water_ml: log.water_ml ?? null, steps: log.steps ?? null, energy_1_to_5: log.energy_level ?? null,
        weight_kg: log.weight_kg == null ? null : Number(log.weight_kg), mood_1_to_5: log.mood ?? null, stress_1_to_5: log.stress ?? null,
        motivation_1_to_5: log.motivation ?? null, wellbeing_1_to_5: log.wellbeing ?? null, notes: log.notes || null,
        naps: naps.map((n) => ({ start: clock(n.start_time), end: clock(n.end_time), minutes: n.duration_minutes })),
        disclaimer: DISCLAIMER,
      }
    },
  }),

  defineTool({
    name: 'add_sleep_log',
    lock: ['health'],
    input: z.object({
      bedtime: hhmm.describe('When the person went to bed (24-hour).'),
      wake_time: hhmm.describe('When they woke up.'),
      date: day.optional().describe('The wake-up date. Default: today.'),
      quality: z.number().int().min(1).max(5).optional(),
      note: text(500).optional(),
      overwrite: z.boolean().optional().describe('Set only after the person agreed to replace sleep already logged for that date.'),
    }),
    run: async (args, ctx) => {
      const date = args.date ?? ctx.today
      if (date > ctx.today) throw new ToolError('Sleep cannot be logged for a future date.')
      // The same rules as the web form (times, and that they differ).
      const form = healthFormSchema.safeParse({ ...healthToForm(null), bedtime: args.bedtime, wake_time: args.wake_time, sleep_quality: args.quality ? String(args.quality) : '' })
      if (!form.success) throw new ToolError(form.error.issues.map((i) => i.message).join(' '))
      const minutes = sleepMinutes(args.bedtime, args.wake_time)
      const [existing] = await logsBetween(ctx, date, date)
      if (existing && hasSleep(existing) && !args.overwrite) {
        throw new ToolError(
          `Sleep is already logged for ${date} (${clock(existing.bedtime) ?? '?'} to ${clock(existing.wake_time) ?? '?'}, ${existing.sleep_minutes ?? '?'} minutes). Ask the person, then call again with overwrite: true to replace it.`,
          'already_logged',
        )
      }
      // Only the sleep columns are sent, so water, steps and the rest of the day's log stay as they are. A note is added to the day's note, not over it.
      const patch: Row = { bedtime: args.bedtime, wake_time: args.wake_time, sleep_minutes: minutes }
      if (args.quality) patch.sleep_quality = args.quality
      if (args.note) patch.notes = [existing?.notes, args.note].filter(Boolean).join('\n').slice(0, 1000)
      await ctx.data.api.saveHealth(date, patch)
      return { saved: true, date, bedtime: args.bedtime, wake_time: args.wake_time, sleep_minutes: minutes, replaced: !!(existing && hasSleep(existing)) }
    },
  }),

  defineTool({
    name: 'get_activity_summary',
    lock: ['health'],
    input: z.object({ from: day.optional(), to: day.optional() }),
    run: async (args, ctx) => {
      const range = period(ctx, args, 7)
      if (eachDay(range.from, range.to).length > 92) throw new ToolError('Ask for at most 92 days at a time.')
      if (await ctx.data.isLocked('fitness')) ctx.data.lockedSeen.add('Gym & Fitness')
      const [logs, water, workouts] = await Promise.all([
        logsBetween(ctx, range.from, range.to), waterBetween(ctx, range.from, range.to),
        ctx.data.query('workouts', (q) => q.gte('workout_date', range.from).lte('workout_date', range.to).order('workout_date')),
      ])
      const merged: Row[] = healthLogsWithDrinks(logs, water)
      const days = eachDay(range.from, range.to).map((date) => {
        const log = merged.find((l) => l.log_date === date)
        return { date, steps: stepsForDay(log ?? null, workouts, date) || null, water_ml: log?.water_ml || null }
      })
      const done = workouts.filter((w) => w.status === 'completed')
      return {
        ...range,
        steps_goal: ctx.settings.steps_goal,
        water_goal_ml: ctx.settings.water_goal_ml,
        days,
        workouts: workouts.map((w) => ({ date: w.workout_date, name: w.name, kind: w.kind ?? null, status: w.status, minutes: w.duration_minutes ?? w.cardio_minutes ?? null, distance_km: w.cardio_distance_km == null ? null : Number(w.cardio_distance_km) })),
        workouts_completed: done.length,
        disclaimer: DISCLAIMER,
      }
    },
  }),
]

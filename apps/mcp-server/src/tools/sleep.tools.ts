// Sleep & Health. Only what the person recorded; nothing here is a diagnosis.
import { z } from 'zod'
import { healthFormSchema, healthToForm, workoutFormSchema, workoutFormToPayload } from '@lifetrack/schemas'
import { sleepConsistency, sleepGoalOf } from '@lifetrack/core/sleep'
import { healthLogsWithDrinks } from '@lifetrack/core/nutrition'
import { stepsForDay, workoutRows } from '@lifetrack/core/fitness'
import type { Row, Update } from '@lifetrack/types'
import { eachDay, sleepMinutes, timeStrInTz } from '@lifetrack/utils'
import { day, hhmm, id, text } from '../utils/validation'
import { ToolError } from '../middleware/error-handler'
import { defineTool, period, round, type ToolContext } from './shared'

const DISCLAIMER = 'Self-recorded data, shown as recorded. Not medical advice or a diagnosis.'
const clock = (t: string | null | undefined) => (t ? t.slice(0, 5) : null)
type HealthLog = Row<'health_logs'>
const night = (l: HealthLog) => ({
  date: l.log_date, bedtime: clock(l.bedtime), wake_time: clock(l.wake_time), sleep_minutes: l.sleep_minutes ?? null, sleep_quality_1_to_5: l.sleep_quality ?? null,
})
const hasSleep = (l: HealthLog) => l.sleep_minutes != null || l.bedtime || l.wake_time || l.sleep_quality != null

const logsBetween = (ctx: ToolContext, from: string, to: string) =>
  ctx.data.query('health_logs', (q) => q.gte('log_date', from).lte('log_date', to).order('log_date'))
const waterBetween = (ctx: ToolContext, from: string, to: string) =>
  ctx.data.query('water_logs', (q) => q.gte('log_date', from).lte('log_date', to).order('log_date'))

const notFuture = (ctx: ToolContext, date: string, what: string) => {
  if (date > ctx.today) throw new ToolError(`${what} cannot be logged for a future date.`)
}
const scale = z.number().int().min(1).max(5).optional()
/** The day's total as Sleep & Health shows it, after a drink was added or changed. */
const waterTotal = async (ctx: ToolContext, date: string) => (await logsBetween(ctx, date, date))[0]?.water_ml ?? 0
const requireWater = async (ctx: ToolContext) => {
  if (!(await ctx.data.waterOpen())) throw new ToolError('Nutrition is locked in LifeTrack, so an AI client cannot log or change drinks.', 'module_locked', 'denied')
}
/** The web form's rules for a bedtime and wake-up pair. */
const checkNight = (bedtime: string, wake_time: string) => {
  const form = healthFormSchema.safeParse({ ...healthToForm(null), bedtime, wake_time })
  if (!form.success) throw new ToolError(form.error.issues.map((i) => i.message).join(' '))
}

export async function sleepSummary(ctx: ToolContext, days = 7) {
  const range = period(ctx, {}, days)
  const logs = await logsBetween(ctx, range.from, range.to)
  const goalMinutes = sleepGoalOf(ctx.settings)
  const c = sleepConsistency(logs, { goalMinutes })
  const slept = logs.map((l) => l.sleep_minutes).filter((n) => n != null)
  const quality = logs.map((l) => l.sleep_quality).filter((n) => n != null)
  return {
    ...range,
    nights_logged: c.nightsLogged,
    average_sleep_minutes: slept.length ? round(slept.reduce((a, n) => a + n, 0) / slept.length, 0) : null,
    sleep_goal_minutes: goalMinutes,
    nights_meeting_goal: c.nightsMetGoal,
    average_bedtime: c.avgBedtime,
    average_wake_time: c.avgWake,
    schedule_regularity: c.label,
    average_quality_1_to_5: quality.length ? round(quality.reduce<number>((a, n) => a + n, 0) / quality.length, 1) : null,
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
      const log = (healthLogsWithDrinks(logs, water) as HealthLog[]).find((l) => l.log_date === date)
      const drinks = water.map((w) => ({ entry_id: w.id, ml: w.amount_ml, time: clock(w.log_time) }))
      if (!log) return { date, logged: false, disclaimer: DISCLAIMER }
      return {
        logged: true,
        ...night(log),
        water_ml: log.water_ml ?? null, steps: log.steps ?? null, energy_1_to_5: log.energy_level ?? null,
        weight_kg: log.weight_kg == null ? null : Number(log.weight_kg), mood_1_to_5: log.mood ?? null, stress_1_to_5: log.stress ?? null,
        motivation_1_to_5: log.motivation ?? null, wellbeing_1_to_5: log.wellbeing ?? null, notes: log.notes || null,
        naps: naps.map((n) => ({ start: clock(n.start_time), end: clock(n.end_time), minutes: n.duration_minutes })),
        water_entries: drinks,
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
      const patch: Update<'health_logs'> = { bedtime: args.bedtime, wake_time: args.wake_time, sleep_minutes: minutes }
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
      const merged: HealthLog[] = healthLogsWithDrinks(logs, water)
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

  defineTool({
    name: 'update_sleep_log',
    lock: ['health'],
    input: z.object({
      date: day.describe('The wake-up date of the night to change.'),
      bedtime: hhmm.optional(),
      wake_time: hhmm.optional(),
      quality: scale,
      note: text(500).optional().describe('Added to the day\'s note.'),
    }),
    run: async (args, ctx) => {
      if (args.bedtime === undefined && args.wake_time === undefined && args.quality === undefined && !args.note) throw new ToolError('Say what to change.')
      const [existing] = await logsBetween(ctx, args.date, args.date)
      if (!existing || !hasSleep(existing)) throw new ToolError(`No sleep is logged for ${args.date}. Use add_sleep_log to record it.`, 'not_found')
      const before = night(existing)
      const patch: Update<'health_logs'> = {}
      if (args.bedtime !== undefined || args.wake_time !== undefined) {
        const bedtime = args.bedtime ?? before.bedtime
        const wake = args.wake_time ?? before.wake_time
        if (!bedtime || !wake) throw new ToolError('That night has no bedtime or wake-up time yet: give both.')
        checkNight(bedtime, wake)
        Object.assign(patch, { bedtime, wake_time: wake, sleep_minutes: sleepMinutes(bedtime, wake) })
      }
      if (args.quality !== undefined) patch.sleep_quality = args.quality
      if (args.note) patch.notes = [existing.notes, args.note].filter(Boolean).join('\n').slice(0, 1000)
      await ctx.data.api.saveHealth(args.date, patch)
      return { saved: true, ...night({ ...existing, ...patch }), previous: before }
    },
  }),

  defineTool({
    name: 'log_water',
    lock: ['health'],
    input: z.object({
      ml: z.number().int().min(1).max(5000).describe('Millilitres in this drink. It is added to the day, not a new total.'),
      date: day.optional().describe('Default: today.'),
      time: hhmm.optional().describe('Default: now, for today.'),
    }),
    run: async (args, ctx) => {
      await requireWater(ctx)
      const date = args.date ?? ctx.today
      notFuture(ctx, date, 'Water')
      const time = args.time ?? (date === ctx.today ? timeStrInTz(new Date(ctx.now), ctx.tz).slice(0, 5) : null)
      const entry = await ctx.data.api.logWater(date, args.ml, time)
      return { saved: true, entry_id: entry.id, date, ml: args.ml, day_total_ml: await waterTotal(ctx, date), goal_ml: ctx.settings.water_goal_ml }
    },
  }),

  defineTool({
    name: 'update_water_entry',
    lock: ['health'],
    input: z.object({
      entry_id: id.describe('From water_entries in get_daily_health_log.'),
      ml: z.number().int().min(1).max(5000).describe('The new amount for this drink.'),
      time: hhmm.optional(),
    }),
    run: async (args, ctx) => {
      await requireWater(ctx)
      const entry = await ctx.data.one('water_logs', args.entry_id)
      if (!entry) throw new ToolError('That drink was not found.', 'not_found')
      await ctx.data.api.editWaterLog(entry, args.ml, args.time ?? clock(entry.log_time))
      return { saved: true, entry_id: entry.id, date: entry.log_date, ml: args.ml, previous_ml: entry.amount_ml, day_total_ml: await waterTotal(ctx, entry.log_date) }
    },
  }),

  defineTool({
    name: 'update_daily_health',
    lock: ['health'],
    input: z.object({
      date: day.optional().describe('Default: today.'),
      steps: z.number().int().min(0).max(200000).optional().describe('The day\'s total, replacing what is there.'),
      weight_kg: z.number().min(20).max(500).optional(),
      mood: scale.describe('1 (low) to 5 (great).'),
      stress: scale,
      motivation: scale,
      wellbeing: scale,
      energy: scale,
      note: text(500).optional().describe('Added to the day\'s note.'),
    }),
    run: async (args, ctx) => {
      const date = args.date ?? ctx.today
      notFuture(ctx, date, 'Health figures')
      const columns = { steps: args.steps, weight_kg: args.weight_kg, mood: args.mood, stress: args.stress, motivation: args.motivation, wellbeing: args.wellbeing, energy_level: args.energy }
      const patch: Update<'health_logs'> = Object.fromEntries(Object.entries(columns).filter(([, v]) => v !== undefined))
      if (!Object.keys(patch).length && !args.note) throw new ToolError('Say what to record.')
      const [existing] = await logsBetween(ctx, date, date)
      if (args.note) patch.notes = [existing?.notes, args.note].filter(Boolean).join('\n').slice(0, 1000)
      // Only the named columns are sent, so the rest of the day's log stays as it is.
      await ctx.data.api.saveHealth(date, patch)
      const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter((k) => k !== 'notes')
      const previous = Object.fromEntries(changed.map((k) => [k, existing?.[k] ?? null]))
      return { saved: true, date, recorded: patch, previous }
    },
  }),

  defineTool({
    name: 'log_workout',
    lock: ['fitness'],
    input: z.object({
      name: text(80).min(1).describe('For example "Push day" or "Evening run".'),
      date: day.optional().describe('Default: today.'),
      kind: z.enum(['strength', 'cardio', 'mixed', 'other']).optional(),
      duration_minutes: z.number().int().min(0).max(1440).optional(),
      cardio_minutes: z.number().int().min(0).max(1440).optional(),
      cardio_distance_km: z.number().min(0).max(1000).optional(),
      exercises: z.array(z.object({
        name: text(80).min(1),
        sets: z.array(z.object({ reps: z.number().int().min(0).max(1000), weight_kg: z.number().min(0).max(1000).optional() })).min(1).max(20),
      })).max(30).optional(),
      notes: text(2000).optional(),
      add_another: z.boolean().optional().describe('Set only after the person agreed to log a second workout with the same name that day.'),
    }),
    run: async (args, ctx) => {
      const date = args.date ?? ctx.today
      notFuture(ctx, date, 'A workout')
      const form = workoutFormSchema.safeParse({
        workout_date: date, routine_id: '', name: args.name, kind: args.kind ?? (args.exercises?.length ? 'strength' : args.cardio_minutes || args.cardio_distance_km ? 'cardio' : 'other'),
        duration_minutes: args.duration_minutes ?? '', cardio_minutes: args.cardio_minutes ?? '', cardio_distance_km: args.cardio_distance_km ?? '', notes: args.notes ?? '',
        exercises: (args.exercises ?? []).map((e) => ({ name: e.name, sets: e.sets.map((s) => ({ reps: s.reps, weight: s.weight_kg ?? 0 })) })),
      })
      if (!form.success) throw new ToolError(form.error.issues.map((i) => i.message).join(' '))
      const same = await ctx.data.query('workouts', (q) => q.eq('workout_date', date).eq('status', 'completed'))
      if (!args.add_another && same.some((w) => String(w.name).toLowerCase() === args.name.toLowerCase())) {
        throw new ToolError(`A workout called "${args.name}" is already logged on ${date}. Ask the person, then call again with add_another: true to log a second one.`, 'already_logged')
      }
      const rows = workoutRows(form.data.exercises, await ctx.data.rows('exercises'))
      const saved = await ctx.data.api.saveWorkout(workoutFormToPayload(form.data), rows, null)
      return { saved: true, workout_id: saved.id, date, name: args.name, sets_logged: rows.length }
    },
  }),
]

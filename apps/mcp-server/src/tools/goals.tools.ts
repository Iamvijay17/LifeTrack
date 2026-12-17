// Goals and tasks.
import { z } from 'zod'
import { blankTask, goalFormSchema, goalToPayload, PRIORITY_VALUES, TASK_CATEGORIES, TASK_RECURRENCES, taskFormSchema, taskFormToPayload } from '@lifetrack/schemas'
import { daysLeft, GOAL_CATEGORIES, goalPercent, isOverdue, orderedMilestones } from '@lifetrack/core/goals'
import { byPriority, isOpen } from '@lifetrack/core/tasks'
import { day, hhmm, id, text } from '../utils/validation'
import { ToolError } from '../middleware/error-handler'
import type { Row } from '../services/data'
import { defineTool, round, type ToolContext } from './shared'

const goalData = (ctx: ToolContext) =>
  Promise.all([ctx.data.rows('goals'), ctx.data.rows('milestones'), ctx.data.rows('study_sessions')])

export async function goalList(ctx: ToolContext, status: 'active' | 'completed' | 'archived' | 'all') {
  const [goals, milestones, sessions] = await goalData(ctx)
  return {
    today: ctx.today,
    goals: goals
      .filter((g) => status === 'all' || g.status === status)
      .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'))
      .map((g) => {
        const p = goalPercent(g, milestones, sessions)
        return {
          goal_id: g.id, title: g.title, category: g.category, period: g.period, status: g.status, percent: p.percent, progress_measured_by: p.source,
          due_date: g.due_date ?? null, days_left: daysLeft(g, ctx.today), overdue: isOverdue(g, ctx.today),
          milestones: orderedMilestones(g.id, milestones).map((m: Row) => ({ title: m.title, done: m.done })),
        }
      }),
  }
}

const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const toClock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
/** A time of day for a task, as the planner requires it: a date, and an end after the start. A missing end keeps the old length (or 30 minutes). */
function timeBlock(due: string | null | undefined, start: string, end?: string, current?: Row) {
  if (!due) throw new ToolError('A task needs a due date before it can have a time.')
  const length = current?.start_time && current?.end_time ? toMinutes(current.end_time) - toMinutes(current.start_time) : 30
  const finish = end ?? toClock(Math.min(23 * 60 + 59, toMinutes(start) + length))
  if (finish <= start) throw new ToolError('The end time must be after the start time.')
  return { start_time: start, end_time: finish }
}

const taskView = (t: Row, today: string) => ({
  ...(t.start_time ? { start_time: t.start_time.slice(0, 5), end_time: t.end_time?.slice(0, 5) ?? null } : {}),
  task_id: t.id, title: t.title, status: t.status, priority: t.priority, category: t.category, due_date: t.due_date ?? null,
  overdue: !!t.due_date && t.due_date < today, repeats: t.recurrence && t.recurrence !== 'none' ? t.recurrence : null,
})

export const goalTools = [
  defineTool({
    name: 'get_goals',
    input: z.object({ status: z.enum(['active', 'completed', 'archived', 'all']).optional().describe('Default: active.') }),
    run: (args, ctx) => goalList(ctx, args.status ?? 'active'),
  }),

  defineTool({
    name: 'create_goal',
    input: z.object({
      title: text(120).min(1),
      category: z.enum(GOAL_CATEGORIES as [string, ...string[]]).optional().describe('Default: Personal.'),
      period: z.enum(['daily', 'weekly', 'monthly', 'yearly']).optional().describe('Default: monthly.'),
      due_date: day.optional(),
      start_date: day.optional().describe('Default: today.'),
      target_hours: z.number().min(0).max(5000).optional().describe('For a goal measured by study time.'),
      notes: text(2000).optional(),
    }),
    run: async (args, ctx) => {
      const form = goalFormSchema.safeParse({
        title: args.title, notes: args.notes ?? '', category: args.category ?? 'Personal', period: args.period ?? 'monthly', start_date: args.start_date ?? ctx.today,
        due_date: args.due_date ?? '', target_hours: args.target_hours ?? 0, manual_progress: 0,
      })
      if (!form.success) throw new ToolError(form.error.issues.map((i) => i.message).join(' '))
      const row = (await ctx.data.api.saveRow('goals', null, goalToPayload(form.data))) as Row
      return { saved: true, goal_id: row.id, title: row.title, category: row.category, due_date: row.due_date ?? null }
    },
  }),

  defineTool({
    name: 'update_goal_progress',
    input: z.object({
      goal_id: id,
      progress: z.number().int().min(0).max(100).optional().describe('Percent, for goals whose progress is set by hand.'),
      status: z.enum(['active', 'completed']).optional(),
    }),
    run: async (args, ctx) => {
      if (args.progress === undefined && args.status === undefined) throw new ToolError('Give progress or status.')
      const [goals, milestones, sessions] = await goalData(ctx)
      const goal = goals.find((g) => g.id === args.goal_id)
      if (!goal) throw new ToolError('That goal was not found.', 'not_found')
      if (goal.status === 'archived') throw new ToolError('That goal is archived. Restore it in LifeTrack first.', 'rejected')
      const before = goalPercent(goal, milestones, sessions)
      if (args.progress !== undefined) {
        const source = goalPercent({ ...goal, status: 'active' }, milestones, sessions).source
        if (source !== 'manual') throw new ToolError(`This goal's progress comes from its ${source === 'study' ? 'study time' : 'milestones'}, so it cannot be set by hand.`, 'rejected')
        await ctx.data.api.saveRow('goals', goal, { manual_progress: args.progress })
      }
      if (args.status !== undefined && args.status !== goal.status) await ctx.data.api.setGoalStatus(goal, args.status)
      const after = { ...goal, status: args.status ?? goal.status, manual_progress: args.progress ?? goal.manual_progress }
      return { saved: true, goal_id: goal.id, title: goal.title, status: after.status, percent: goalPercent(after, milestones, sessions).percent, previous_percent: before.percent }
    },
  }),

  defineTool({
    name: 'get_pending_tasks',
    input: z.object({ due: z.enum(['all', 'today', 'overdue', 'upcoming']).optional(), limit: z.number().int().min(1).max(100).optional() }),
    run: async (args, ctx) => {
      const open = (await ctx.data.rows('tasks')).filter(isOpen)
      const due = args.due ?? 'all'
      const chosen = open
        .filter((t) => due === 'all' || (due === 'today' ? t.due_date === ctx.today : due === 'overdue' ? t.due_date && t.due_date < ctx.today : t.due_date > ctx.today))
        .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || byPriority(a, b))
      const limit = args.limit ?? 50
      return { today: ctx.today, matching: chosen.length, more_available: chosen.length > limit, tasks: chosen.slice(0, limit).map((t) => taskView(t, ctx.today)) }
    },
  }),

  defineTool({
    name: 'create_task',
    input: z.object({
      title: text(200).min(1),
      due_date: day.optional(),
      priority: z.enum(PRIORITY_VALUES).optional(),
      category: z.enum(TASK_CATEGORIES).optional(),
      notes: text(2000).optional(),
      recurrence: z.enum(TASK_RECURRENCES).optional(),
      recurrence_until: day.optional(),
      start_time: hhmm.optional().describe('Time of day, to place it in the daily routine. Needs a due date.'),
      end_time: hhmm.optional(),
    }),
    run: async (args, ctx) => {
      const { start_time, end_time, ...fields } = args
      const form = taskFormSchema.safeParse({ ...blankTask(), ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) })
      if (!form.success) throw new ToolError(form.error.issues.map((i) => i.message).join(' '))
      if (end_time && !start_time) throw new ToolError('Give a start time as well as an end time.')
      const time = start_time ? timeBlock(args.due_date, start_time, end_time) : {}
      const row = (await ctx.data.api.createTask({ ...taskFormToPayload(form.data), ...time })) as Row
      return { saved: true, ...taskView(row, ctx.today) }
    },
  }),

  defineTool({
    name: 'complete_task',
    input: z.object({ task_id: id }),
    run: async (args, ctx) => {
      const task = await ctx.data.one('tasks', args.task_id)
      if (!task) throw new ToolError('That task was not found.', 'not_found')
      if (task.status === 'done') return { saved: false, already_done: true, ...taskView(task, ctx.today) }
      if (!isOpen(task)) throw new ToolError(`That task is ${task.status}. Reopen it in LifeTrack first.`, 'rejected')
      // A repeating task creates its next occurrence: the shared operation looks at the series it already knows.
      if (task.series_id) ctx.data.preload('tasks', await ctx.data.query('tasks', (q) => q.eq('series_id', task.series_id)))
      const updated = (await ctx.data.api.setTaskStatus(task, 'done', ctx.today)) as Row
      return { saved: true, ...taskView(updated, ctx.today) }
    },
  }),

  defineTool({
    name: 'update_task',
    input: z.object({
      task_id: id,
      title: text(200).min(1).optional(),
      due_date: day.optional(),
      start_time: hhmm.optional(),
      end_time: hhmm.optional(),
      remove_time: z.boolean().optional().describe('Take the time of day away.'),
      priority: z.enum(PRIORITY_VALUES).optional(),
      category: z.enum(TASK_CATEGORIES).optional(),
      notes: text(2000).optional().describe('Replaces the notes.'),
    }),
    run: async (args, ctx) => {
      const { task_id, start_time, end_time, remove_time, ...fields } = args
      const task = await ctx.data.one('tasks', task_id)
      if (!task) throw new ToolError('That task was not found.', 'not_found')
      if (!isOpen(task)) throw new ToolError(`That task is ${task.status}. Reopen it in LifeTrack first.`, 'rejected')
      const patch: Row = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
      if (remove_time) Object.assign(patch, { start_time: null, end_time: null })
      else if (start_time || end_time) {
        const start = start_time ?? task.start_time?.slice(0, 5)
        if (!start) throw new ToolError('Give a start time as well as an end time.')
        Object.assign(patch, timeBlock(patch.due_date ?? task.due_date, start, end_time, task))
      }
      if (!Object.keys(patch).length) throw new ToolError('Say what to change.')
      await ctx.data.api.saveRow('tasks', task, patch)
      return { saved: true, ...taskView({ ...task, ...patch }, ctx.today), previous: taskView(task, ctx.today) }
    },
  }),
]

export const goalCompletion = async (ctx: ToolContext) => {
  const [goals, milestones, sessions] = await goalData(ctx)
  const counted = goals.filter((g) => g.status !== 'archived')
  const done = counted.filter((g) => g.status === 'completed')
  const active = counted.filter((g) => g.status === 'active')
  const byCategory = [...new Set(counted.map((g) => g.category))].map((category) => {
    const inIt = counted.filter((g) => g.category === category)
    return { category, total: inIt.length, completed: inIt.filter((g) => g.status === 'completed').length }
  })
  return {
    today: ctx.today,
    goals_total: counted.length,
    completed: done.length,
    active: active.length,
    completion_rate: counted.length ? round(done.length / counted.length, 2) : null,
    average_progress_of_active: active.length ? round(active.reduce((a, g) => a + goalPercent(g, milestones, sessions).percent, 0) / active.length, 0) : null,
    overdue: active.filter((g) => isOverdue(g, ctx.today)).map((g) => ({ goal_id: g.id, title: g.title, due_date: g.due_date })),
    by_category: byCategory,
    note: 'Archived goals are not counted.',
  }
}

// Career & Learning and Job Switch: study sessions, learning goals, DSA, revision and applications.
import { z } from 'zod'
import { applicationFormSchema, applicationToPayload, blankApplication, sessionFormSchema, sessionFormToPayload } from '@lifetrack/schemas'
import { countedMinutes, isStudyGoal, topicTotals } from '@lifetrack/core/learning'
import { goalPercent } from '@lifetrack/core/goals'
import { funnel, JOB_STATUSES } from '@lifetrack/core/jobs'
import type { Row } from '@lifetrack/types'
import type { TopicTotal } from '@lifetrack/types/core'
import { addDays, dateStrInTz, timeStrInTz } from '@lifetrack/utils'
import { day, id, text } from '../utils/validation'
import { ToolError } from '../middleware/error-handler'
import { defineTool, period, pick, round, type ToolContext } from './shared'

const findTopic = (topics: Row<'learning_topics'>[], subject: string, category?: string) => {
  const live = topics.filter((t) => !t.archived && (!category || t.group_name.toLowerCase() === category.toLowerCase()))
  return pick(live, subject, (t) => t.name, category ? `subject in the ${category} category` : 'subject')
}

export async function learningGoals(ctx: ToolContext) {
  const [goals, milestones, sessions, topics] = await Promise.all([
    ctx.data.rows('goals'), ctx.data.rows('milestones'), ctx.data.rows('study_sessions'), ctx.data.rows('learning_topics'),
  ])
  return goals.filter((g) => isStudyGoal(g) && g.status !== 'archived').map((g) => {
    const p = goalPercent(g, milestones, sessions)
    return {
      goal_id: g.id, title: g.title, status: g.status, percent: p.percent, progress_measured_by: p.source, due_date: g.due_date ?? null,
      subject: topics.find((t) => t.id === g.topic_id)?.name ?? null, target_minutes: g.target_minutes || null,
    }
  })
}

export async function careerProgress(ctx: ToolContext) {
  const jobsLocked = await ctx.data.isLocked('jobs')
  if (jobsLocked) ctx.data.lockedSeen.add('Job Switch')
  const [apps, history, events, sessions] = await Promise.all([
    ctx.data.rows('job_applications'), ctx.data.rows('application_history'), ctx.data.rows('interview_events'), ctx.data.rows('study_sessions'),
  ])
  const since = (days: number) => sessions.filter((s) => s.session_date >= addDays(ctx.today, -(days - 1)) && s.session_date <= ctx.today)
  const byStatus = Object.fromEntries(JOB_STATUSES.map((s: string) => [s, apps.filter((a) => a.status === s).length]).filter(([, n]) => (n as number) > 0))
  const all = funnel(apps, history, events, '1970-01-01', ctx.today)
  return {
    job_search: jobsLocked ? null : {
      total_applications: apps.length,
      by_status: byStatus,
      funnel_all_time: all,
      upcoming_interviews: events
        .filter((e) => e.status !== 'cancelled' && e.status !== 'completed' && e.scheduled_at && Date.parse(e.scheduled_at) >= ctx.now)
        .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))
        .slice(0, 5)
        .map((e) => ({
          company: apps.find((a) => a.id === e.application_id)?.company ?? null, round: e.round_name ?? null,
          date: dateStrInTz(e.scheduled_at, ctx.tz), time: timeStrInTz(new Date(e.scheduled_at), ctx.tz).slice(0, 5),
        })),
      follow_ups_due: apps
        .filter((a) => a.followup_date && a.followup_date <= ctx.today && !['selected', 'offer', 'rejected', 'withdrawn'].includes(a.status))
        .slice(0, 10)
        .map((a) => ({ company: a.company, job_title: a.job_title, follow_up_date: a.followup_date })),
    },
    study: {
      minutes_last_7_days: round(countedMinutes(since(7)), 0),
      minutes_last_30_days: round(countedMinutes(since(30)), 0),
      daily_target_minutes: ctx.settings.daily_study_target_minutes,
    },
  }
}

export const careerTools = [
  defineTool({ name: 'get_career_progress', input: z.object({}), run: (_args, ctx) => careerProgress(ctx) }),

  defineTool({
    name: 'get_study_history',
    input: z.object({ from: day.optional(), to: day.optional(), subject: text(120).optional(), limit: z.number().int().min(1).max(200).optional() }),
    run: async (args, ctx) => {
      const range = period(ctx, args, 30)
      const [topics, goals] = await Promise.all([ctx.data.rows('learning_topics'), ctx.data.rows('goals')])
      const topic = args.subject ? pick(topics, args.subject, (t) => t.name, 'subject') : null
      const limit = args.limit ?? 50
      const found = await ctx.data.query('study_sessions', (q) => {
        let out = q.eq('status', 'completed').gte('session_date', range.from).lte('session_date', range.to)
        if (topic) out = out.eq('topic_id', topic.id)
        return out.order('session_date', { ascending: false }).order('id').limit(limit + 1)
      })
      const sessions = found.slice(0, limit)
      return {
        ...range,
        total_minutes: round(countedMinutes(sessions), 0),
        more_available: found.length > limit,
        sessions: sessions.map((s) => {
          const t = topics.find((x) => x.id === s.topic_id)
          return {
            session_id: s.id, date: s.session_date, minutes: round((s.duration_seconds ?? 0) / 60, 0), subject: t?.name ?? null, category: t?.group_name ?? null,
            goal: goals.find((g) => g.id === s.goal_id)?.title ?? null, problems_solved: s.problems_solved, notes: s.notes || null,
          }
        }),
      }
    },
  }),

  defineTool({
    name: 'add_study_session',
    input: z.object({
      minutes: z.number().min(0).max(1440).describe('Minutes studied.'),
      date: day.optional().describe('Default: today. Not in the future.'),
      subject: text(120).optional().describe('A LifeTrack topic, by name or id (for example "React" or "Trees").'),
      category: text(60).optional().describe('Learning category (topic group, for example "DSA"). Narrows the subject.'),
      goal: text(120).optional().describe('A learning goal to count this towards, by title or id.'),
      notes: text(1000).optional(),
      problems_solved: z.number().int().min(0).max(1000).optional(),
    }),
    run: async (args, ctx) => {
      const form = sessionFormSchema(ctx.today).safeParse({
        target: '', session_date: args.date ?? ctx.today, minutes: args.minutes, problems_solved: args.problems_solved ?? 0, notes: args.notes ?? '',
      })
      if (!form.success) throw new ToolError(form.error.issues.map((i) => i.message).join(' '))
      const topics = await ctx.data.rows('learning_topics')
      let topic: Row<'learning_topics'> | null = null
      if (args.subject) topic = findTopic(topics, args.subject, args.category)
      else if (args.category) {
        const inGroup = topics.filter((t) => !t.archived && t.group_name.toLowerCase() === args.category!.toLowerCase())
        throw new ToolError(`A category needs a subject: ${inGroup.map((t) => t.name).join(', ') || 'there are no subjects in that category yet'}.`)
      }
      const goal = args.goal ? pick((await ctx.data.rows('goals')).filter((g) => g.status === 'active' && isStudyGoal(g)), args.goal, (g) => g.title, 'active learning goal') : null
      const payload = sessionFormToPayload(form.data, { goal_id: goal?.id ?? null, topic_id: topic?.id ?? goal?.topic_id ?? null }, false, new Date(ctx.now).toISOString())
      const row = await ctx.data.api.saveRow('study_sessions', null, payload)
      return { saved: true, session_id: row.id, date: row.session_date, minutes: round((row.duration_seconds ?? 0) / 60, 0), subject: topic?.name ?? null, goal: goal?.title ?? null }
    },
  }),

  defineTool({ name: 'get_learning_goals', input: z.object({}), run: async (_args, ctx) => ({ goals: await learningGoals(ctx) }) }),

  defineTool({
    name: 'update_learning_goal_progress',
    input: z.object({ goal_id: id, progress: z.number().int().min(0).max(100) }),
    run: async (args, ctx) => {
      const goal = (await learningGoals(ctx)).find((g) => g.goal_id === args.goal_id)
      if (!goal) throw new ToolError('That learning goal was not found.', 'not_found')
      if (goal.progress_measured_by === 'study') throw new ToolError('This goal is measured by study time. Log a study session instead (add_study_session).', 'rejected')
      if (goal.progress_measured_by === 'milestones') throw new ToolError('This goal is measured by its milestones: tick them off in LifeTrack.', 'rejected')
      if (goal.progress_measured_by === 'completed') throw new ToolError('This goal is already completed.', 'rejected')
      await ctx.data.api.saveRow('goals', { id: args.goal_id }, { manual_progress: args.progress })
      return { saved: true, goal_id: args.goal_id, title: goal.title, percent: args.progress, previous_percent: goal.percent }
    },
  }),

  defineTool({
    name: 'get_dsa_progress',
    input: z.object({}),
    run: async (_args, ctx) => {
      const [topics, sessions] = await Promise.all([ctx.data.rows('learning_topics'), ctx.data.rows('study_sessions')])
      const dsa = topics.filter((t) => !t.archived && /^(dsa|data structures( (and|&) algorithms)?|algorithms)$/i.test(t.group_name.trim()))
      const totals: TopicTotal[] = topicTotals(dsa, sessions)
      const week = sessions.filter((s) => s.session_date >= addDays(ctx.today, -6) && dsa.some((t) => t.id === s.topic_id))
      return {
        has_dsa_topics: dsa.length > 0,
        problems_solved_total: totals.reduce((a, t) => a + t.problems, 0),
        minutes_total: round(totals.reduce((a, t) => a + t.minutes, 0), 0),
        minutes_last_7_days: round(countedMinutes(week), 0),
        topics: totals.map((t) => ({ subject: t.topic.name, problems_solved: t.problems, minutes: round(t.minutes, 0), sessions: t.sessions })),
      }
    },
  }),

  defineTool({
    name: 'get_revision_topics',
    input: z.object({ days: z.number().int().min(1).max(90).optional().describe('How far ahead to look. Default 7.') }),
    run: async (args, ctx) => {
      const until = addDays(ctx.today, (args.days ?? 7) - 1)
      const topics = (await ctx.data.rows('learning_topics')).filter((t) => !t.archived)
      const scheduled = topics.flatMap((t) => (t.revision_dates ?? []).filter((d: string) => d >= ctx.today && d <= until).map((d: string) => ({ date: d, subject: t.name, category: t.group_name })))
      scheduled.sort((a, b) => a.date.localeCompare(b.date))
      return { today: ctx.today, until, due_today: scheduled.filter((s) => s.date === ctx.today), upcoming: scheduled.filter((s) => s.date > ctx.today) }
    },
  }),

  defineTool({
    name: 'add_job_application',
    lock: ['jobs'],
    input: z.object({
      company: text(120).min(1),
      job_title: text(120).min(1),
      status: z.enum(JOB_STATUSES as [string, ...string[]]).optional().describe('Default: interested.'),
      jd_url: text(2000).optional(),
      location: text(120).optional(),
      salary_lpa: z.number().min(0).max(100000).optional().describe('Lakhs per year.'),
      applied_date: day.optional(),
      followup_date: day.optional(),
      source: text(60).optional(),
      contact_person: text(120).optional(),
      resume_version: text(80).optional(),
      notes: text(4000).optional(),
      add_another: z.boolean().optional().describe('Set only after the person agreed to add the same company and role again.'),
    }),
    run: async (args, ctx) => {
      const { add_another, salary_lpa, ...fields } = args
      const given = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
      const form = applicationFormSchema.safeParse({ ...blankApplication(), ...given, salary_lpa: salary_lpa === undefined ? '' : String(salary_lpa) })
      if (!form.success) throw new ToolError(form.error.issues.map((i) => i.message).join(' '))
      const same = (await ctx.data.rows('job_applications')).find(
        (a) => a.company.toLowerCase() === args.company.toLowerCase() && a.job_title.toLowerCase() === args.job_title.toLowerCase(),
      )
      if (same && !add_another) {
        throw new ToolError(`${same.company} (${same.job_title}) is already on the job board as "${same.status}". Ask the person, then call again with add_another: true to add a second one.`, 'already_logged')
      }
      const payload = applicationToPayload(form.data)
      // The web form's rule: an application that is "applied" with no date was applied today.
      if (payload.status === 'applied' && !payload.applied_date) payload.applied_date = ctx.today
      const row = await ctx.data.api.saveRow('job_applications', null, payload)
      return { saved: true, application_id: row.id, company: row.company, job_title: row.job_title, status: row.status, applied_date: row.applied_date ?? null }
    },
  }),
]

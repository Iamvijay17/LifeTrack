// One rule for every average: a planned thing counts once it is done, or once its day is over (countsBy in src/streaks).
import { describe, expect, it } from 'vitest'
import { analyticsRange } from '../src/analytics'
import { buildAnalytics } from '../src/web/analytics'
import { buildReport } from '../src/report'
import { countsBy } from '../src/streaks'

const TODAY = '2026-11-10' // Tuesday
const FROM = '2026-11-09'
const plan = { 1: 'r1', 2: 'r1' } // Monday and Tuesday
const settings = { timezone: 'Asia/Kolkata', workout_plan: plan, week_starts_on: 1 }
const trained = (date) => ({ id: date, workout_date: date, status: 'completed', duration_minutes: 30 })
const goal = (id, extra) => ({ id, title: id, status: 'active', category: 'Personal', target_minutes: 0, topic_id: null, manual_progress: 10, ...extra })
const raw = (workouts, goals = []) => ({
  tasks: [], habits: [], habit_logs: [], study_sessions: [], focus_sessions: [], workouts, health_logs: [], transactions: [], goals, milestones: [],
  job_applications: [], application_history: [], interview_events: [], learning_topics: [], exercise_logs: [], habit_pauses: [],
})
const web = (workouts, goals) => buildAnalytics(raw(workouts, goals), { from: FROM, to: TODAY, today: TODAY, weekStartsOn: 1, plan, tz: settings.timezone })
const phone = (workouts, goals = []) =>
  analyticsRange(
    { studySessions: [], goals, applications: [], history: [], interviews: [], workouts, healthLogs: [], transactions: [], habits: [], habitLogs: [] },
    { from: FROM, to: TODAY, upto: TODAY, today: TODAY, weekStartsOn: 1, workoutPlan: plan },
  )
const report = (workouts) => buildReport(raw(workouts), FROM, TODAY, { today: TODAY, settings, weekStartsOn: 1 })

describe('what is open today is not a miss', () => {
  it('countsBy', () => {
    expect(countsBy('2026-11-09', TODAY, false)).toBe(true)
    expect(countsBy(TODAY, TODAY, false)).toBe(false)
    expect(countsBy(TODAY, TODAY, true)).toBe(true)
  })
  it("Reports and Analytics (web and phone) leave out today's planned workout until it is done", () => {
    const monday = [trained(FROM)]
    expect(report(monday).summary.fitnessConsistency).toBe(1)
    expect(web(monday).fitness.consistency).toBe(1)
    expect(phone(monday).planConsistency).toBe(1)
  })
  it('a planned workout missed on a finished day still counts', () => {
    const tuesday = [trained(TODAY)]
    expect(report(tuesday).summary.fitnessConsistency).toBe(0.5)
    expect(web(tuesday).fitness.consistency).toBe(0.5)
    expect(phone(tuesday).planConsistency).toBe(0.5)
  })
})

describe('Analytics learning goals', () => {
  it('lists only goals about learning', () => {
    const goals = [goal('Run a 10K'), goal('Emergency fund', { category: 'Finance' }), goal('System design', { category: 'Learning' }), goal('DSA hours', { target_minutes: 600 })]
    expect(web([], goals).learning.goals.map((x) => x.goal.id)).toEqual(['System design', 'DSA hours'])
    expect(phone([], goals).goalRows.map((x) => x.g.id).sort()).toEqual(['DSA hours', 'System design'])
  })
})

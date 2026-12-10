import { describe, expect, it } from 'vitest'
import { goalPace, goalsDashboard, notesDashboard, plannerDashboard } from '../src/moduleDashboards'

const today = '2026-12-10' // a Thursday
const tz = 'Asia/Kolkata'
const opts = { today, tz, weekStartsOn: 1, days: 7 }
let n = 0
const task = (o) => ({ id: `t${n++}`, status: 'pending', priority: 'medium', category: 'Personal', due_date: null, completed_at: null, ...o })
const done = (due_date, completed_at, o) => task({ status: 'done', due_date, completed_at, ...o })

describe('plannerDashboard', () => {
  it('has no rates, rather than zero, when there is nothing to measure', () => {
    const d = plannerDashboard([], opts)
    expect(d).toMatchObject({ completed: 0, completionRate: null, onTimeRate: null, open: 0, overdue: 0, byCategory: [] })
    expect(d.trend).toHaveLength(7)
    expect(d.upcoming.map((u) => u.label)).toEqual(['Today', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed'])
  })
  it('rates settled tasks only: today’s open, skipped and cancelled ones do not count against you', () => {
    const d = plannerDashboard(
      [
        done('2026-12-08', '2026-12-08T10:00:00Z'),
        task({ due_date: '2026-12-09' }),
        task({ due_date: today }),
        task({ due_date: '2026-12-08', status: 'skipped' }),
        task({ due_date: '2026-12-08', status: 'cancelled' }),
      ],
      opts,
    )
    expect(d).toMatchObject({ completionRate: 50, settled: 2, skipped: 1, open: 2, overdue: 1 })
  })
  it('places a finished task on the local day, and counts late ones as not on time', () => {
    // 20:00 UTC on the 8th is already the 9th in Kolkata
    const d = plannerDashboard([done('2026-12-08', '2026-12-08T20:00:00Z'), done('2026-12-09', '2026-12-09T05:00:00Z')], opts)
    expect(d.trend.find((b) => b.label.startsWith('9')).done).toBe(2)
    expect(d.trend.find((b) => b.label.startsWith('8')).done).toBe(0)
    expect(d.onTimeRate).toBe(50)
  })
  it('splits work by category and priority, and loads the next seven days', () => {
    const d = plannerDashboard(
      [
        done(null, '2026-12-10T05:00:00Z', { category: 'Gym' }),
        task({ category: 'Gym', due_date: today, priority: 'urgent' }),
        task({ category: 'Finance', due_date: '2026-12-16' }),
        task({ category: 'Finance', due_date: '2026-12-17' }),
        task({ category: 'Finance' }),
      ],
      opts,
    )
    expect(d.byCategory).toEqual([
      { name: 'Finance', done: 0, open: 3 },
      { name: 'Gym', done: 1, open: 1 },
    ])
    expect(d.byPriority.map((p) => p.open)).toEqual([1, 0, 3, 0])
    expect(d.upcoming.map((u) => u.open)).toEqual([1, 0, 0, 0, 0, 0, 1])
  })
  it('groups a long range by week without losing or repeating a day', () => {
    const tasks = Array.from({ length: 90 }, (_, i) => {
      const day = new Date(Date.UTC(2026, 11, 10 - i, 6)).toISOString()
      return done(day.slice(0, 10), day)
    })
    const d = plannerDashboard(tasks, { ...opts, days: 90 })
    expect(d.trend.length).toBeLessThanOrEqual(14)
    expect(d.trend.reduce((a, b) => a + b.done, 0)).toBe(90)
    expect(d.completed).toBe(90)
  })
})

describe('goalPace', () => {
  const goal = { status: 'active', start_date: '2026-12-01', due_date: '2026-12-21', created_at: '2026-11-01T00:00:00Z' }
  it('compares progress with an even pace, with some slack', () => {
    expect(goalPace(goal, 30, today, tz)).toMatchObject({ status: 'on_track', expected: 45 })
    expect(goalPace(goal, 29, today, tz).status).toBe('behind')
  })
  it('handles overdue, undated, single-day and not-yet-started goals', () => {
    expect(goalPace({ ...goal, due_date: '2026-12-09' }, 80, today, tz).status).toBe('overdue')
    expect(goalPace({ ...goal, due_date: null }, 0, today, tz)).toMatchObject({ status: 'undated', expected: null })
    expect(goalPace({ ...goal, start_date: today, due_date: today }, 0, today, tz).status).toBe('on_track')
    expect(goalPace({ ...goal, start_date: '2026-12-15' }, 0, today, tz)).toMatchObject({ status: 'on_track', expected: 0 })
  })
})

describe('goalsDashboard', () => {
  const g = (o) => ({ id: 'a', title: 'A', status: 'active', category: 'Career', manual_progress: 0, created_at: '2026-12-01T00:00:00Z', ...o })
  it('puts the goals needing attention first and averages categories', () => {
    const d = goalsDashboard(
      [
        g({ id: 'a', title: 'Undated', manual_progress: 40 }),
        g({ id: 'b', title: 'Late', due_date: '2026-12-05', manual_progress: 20 }),
        g({ id: 'c', title: 'Old', status: 'completed', completed_at: '2026-12-09T05:00:00Z' }),
        g({ id: 'd', title: 'Archived', status: 'archived' }),
      ],
      [
        { id: 'm1', goal_id: 'x', done: true, completed_at: '2026-12-09T05:00:00Z' },
        { id: 'm2', goal_id: 'd', done: false, due_date: '2026-12-11', title: 'Of an archived goal' },
      ],
      [],
      opts,
    )
    expect(d.active.map((r) => r.goal.title)).toEqual(['Late', 'Undated'])
    expect(d).toMatchObject({ overdue: 1, behind: 0, onTrack: 0, dated: 1, goalsCompleted: 1, milestonesDone: 1, nextMilestones: [] })
    expect(d.byCategory).toEqual([{ name: 'Career', count: 2, percent: 30 }])
  })
  it('lists the next milestones by date and flags late ones', () => {
    const ms = (id, due_date) => ({ id, goal_id: 'a', title: id, done: false, due_date })
    const d = goalsDashboard([g()], [ms('later', '2026-12-20'), ms('late', '2026-12-01'), ms('undated', null)], [], opts)
    expect(d.nextMilestones.map((m) => [m.title, m.goal, m.overdue])).toEqual([
      ['late', 'A', true],
      ['later', 'A', false],
    ])
  })
})

describe('notesDashboard', () => {
  const entry = (entry_date, mood = null) => ({ entry_date, mood, content: 'x' })
  it('keeps unrated days out of the mood average', () => {
    const d = notesDashboard([], [entry('2026-12-08', 4), entry('2026-12-09'), entry(today, 3), entry('2026-11-01', 1)], opts)
    expect(d).toMatchObject({ journalDays: 3, avgMood: 3.5, streak: 3 })
    expect(d.trend.map((b) => b.mood)).toEqual([null, null, null, null, 4, null, 3])
    expect(d.moods.map((m) => m.count)).toEqual([0, 0, 1, 1, 0])
    expect(notesDashboard([], [], opts)).toMatchObject({ avgMood: null, streak: 0, total: 0 })
  })
  it('keeps the streak alive until today is over, and ends it after a missed day', () => {
    expect(notesDashboard([], [entry('2026-12-09'), entry('2026-12-08')], opts).streak).toBe(2)
    expect(notesDashboard([], [entry('2026-12-08')], opts).streak).toBe(0)
  })
  it('counts notes by category and tag', () => {
    const note = (o) => ({ category: 'General', tags: [], pinned: false, created_at: '2026-12-09T05:00:00Z', ...o })
    const d = notesDashboard([note({ tags: ['react', 'css'] }), note({ tags: ['react'], pinned: true }), note({ category: 'Ideas', tags: null, created_at: '2026-01-01T00:00:00Z' })], [], opts)
    expect(d).toMatchObject({ total: 3, pinned: 1, created: 2 })
    expect(d.byCategory).toEqual([{ name: 'General', count: 2 }, { name: 'Ideas', count: 1 }])
    expect(d.topTags).toEqual([{ name: 'react', count: 2 }, { name: 'css', count: 1 }])
  })
})

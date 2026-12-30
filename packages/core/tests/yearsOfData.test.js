// LifeTrack is used every day for years, and Home, the widget and the reports read all of it each time something is ticked. These hold that the work stays small
// however long the history gets, and that the quick way gives the same answers as the plain one.
import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { addDays, eachDay } from '@lifetrack/utils'
import { dashboardData, recentActivity } from '../src/dashboard'
import { habitsToday, habitStats } from '../src/habits'
import { dailyScore, scoresByDay } from '../src/score'

const TODAY = '2026-11-02' // a Monday
const TZ = 'Asia/Kolkata'
const settings = { timezone: TZ, currency: 'INR', week_starts_on: 1, daily_study_target_minutes: 60, water_goal_ml: 2000, steps_goal: 8000, workout_plan: { 1: 'r1', 3: 'r1', 5: 'rest' } }

/** Everything somebody logs in `days` days. */
function history(days) {
  const all = eachDay(addDays(TODAY, -(days - 1)), TODAY)
  const id = (kind, i) => `${kind}-${i}`
  const at = (d, hour) => new Date(Date.parse(`${d}T00:00:00Z`) + hour * 3_600_000).toISOString()
  const some = (n, f) => all.flatMap((d, i) => (i % n === 0 ? [f(d, i)] : []))
  const habits = Array.from({ length: 6 }, (_, i) => ({ id: id('h', i), name: `Habit ${i}`, start_date: all[0], archived_at: null, rest_days: i === 1 ? [0] : [], ...(i === 5 ? { frequency: 'weekly', weekly_target: 3 } : i === 4 ? { frequency: 'custom', days_of_week: [1, 4] } : { frequency: 'daily' }) }))
  const applications = some(5, (d, i) => ({ id: id('a', i), company: `Company ${i}`, status: 'applied', applied_date: d, followup_date: null, created_at: at(d, 5) }))
  return {
    tasks: all.flatMap((d, i) => [0, 1, 2].map((n) => ({ id: id('t', i * 3 + n), title: `Task ${i}.${n}`, priority: 'medium', category: ['Personal', 'Learning', 'Gym'][n], due_date: d, status: (i + n) % 4 ? 'done' : 'pending', completed_at: (i + n) % 4 ? at(d, 6 + n) : null, created_at: at(d, 3) }))),
    studySessions: some(3, (d, i) => ({ id: id('s', i), session_date: d, status: 'completed', duration_seconds: 2400, problems_solved: 1, ended_at: at(d, 15), created_at: at(d, 14) })),
    workouts: some(2, (d, i) => ({ id: id('w', i), workout_date: d, status: 'completed', name: 'Push', cardio_minutes: i % 4 ? 0 : 20, created_at: at(d, 12) })),
    healthLogs: all.map((d, i) => ({ id: id('y', i), log_date: d, sleep_minutes: i % 3 ? 430 : null, water_ml: 1500, steps: 6000, created_at: at(d, 2) })),
    transactions: all.flatMap((d, i) => [0, 1].map((n) => ({ id: id('x', i * 2 + n), type: 'expense', amount_paise: 12345, category: 'Food', txn_date: d, created_at: at(d, 7 + n) }))),
    applications,
    history: applications.map((a, i) => ({ id: id('b', i), application_id: a.id, from_status: null, to_status: 'applied', changed_at: a.created_at })),
    interviews: some(9, (d, i) => ({ id: id('i', i), application_id: applications[0].id, status: i % 2 ? 'completed' : 'scheduled', scheduled_at: at(d, 19) })), // 00:30 of the next day in Kolkata
    goals: [], milestones: [], habits,
    habitLogs: all.flatMap((d, i) => habits.filter((_, n) => (i + n) % 5).map((h, n) => ({ id: id('l', i * 10 + n), habit_id: h.id, log_date: d, status: (i + n) % 11 ? 'done' : 'skipped', created_at: at(d, 16), updated_at: at(d, 16) }))),
  }
}

/** Counts the questions put to the platform's own library. On Android each one leaves JavaScript, and localeCompare builds a new comparer every time. */
function countAsks() {
  let n = 0
  const undo = []
  const wrap = (proto, name, get) => {
    const was = Object.getOwnPropertyDescriptor(proto, name)
    Object.defineProperty(proto, name, get ? { configurable: true, get() { const f = was.get.call(this); return (x) => { n++; return f(x) } } } : { configurable: true, writable: true, value(...a) { n++; return was.value.apply(this, a) } })
    undo.push(() => Object.defineProperty(proto, name, was))
  }
  wrap(String.prototype, 'localeCompare')
  wrap(Number.prototype, 'toLocaleString')
  wrap(Intl.DateTimeFormat.prototype, 'formatToParts')
  wrap(Intl.DateTimeFormat.prototype, 'format', true)
  wrap(Intl.NumberFormat.prototype, 'format', true)
  return { take: () => { const was = n; n = 0; return was }, stop: () => undo.reverse().forEach((f) => f()) }
}

describe('years of data', () => {
  let asks
  afterEach(() => asks?.stop())

  it('Home asks the platform a handful of questions after a change, whether there are three months of data or three years', () => {
    const [short, long] = [history(90), history(3 * 365)]
    asks = countAsks()
    const home = (d) => { dashboardData(d, { settings, today: TODAY, nowMs: Date.parse('2026-11-02T06:30:00Z') }); return asks.take() }
    home(short)
    expect(home(long)).toBeLessThan(3 * 53 + 40) // the first time: one question for every week of history, and the figures on the screen
    const ticked = (d) => ({ ...d, tasks: d.tasks.map((t) => (t.due_date === TODAY ? { ...t, status: 'done', completed_at: '2026-11-02T06:29:00.000Z' } : t)) })
    expect(home(ticked(short))).toBeLessThan(15)
    expect(home(ticked(long))).toBeLessThan(15)
  })

  it('compares dates and ids as plain text everywhere, and names with one comparer', () => {
    const files = ['core', 'data', 'utils'].flatMap((p) => {
      const dir = new URL(`../../${p}/src/`, import.meta.url)
      return readdirSync(dir).filter((f) => /\.[jt]s$/.test(f)).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')])
    })
    expect(files.length).toBeGreaterThan(90)
    expect(files.filter(([, code]) => /\.localeCompare\??\.?\(/.test(code)).map(([f]) => f), 'use compareText (dates, times, ids) or compareNames from @lifetrack/utils').toEqual([])
  })
})

describe('scoresByDay', () => {
  it('gives every day the score dailyScore() gives it from all the rows', () => {
    const d = history(70)
    const rows = { tasks: d.tasks, habits: d.habits, habitLogs: d.habitLogs, sessions: d.studySessions, workouts: d.workouts, applications: d.applications, interviews: d.interviews, settings, tz: TZ }
    const scoreFor = scoresByDay({ ...rows, healthLogs: d.healthLogs })
    const days = eachDay(addDays(TODAY, -80), addDays(TODAY, 3)) // before the first row and after the last
    for (const date of days) expect(scoreFor(date)).toEqual(dailyScore({ ...rows, date, health: d.healthLogs.find((h) => h.log_date === date) ?? null }))
    expect(days.filter((x) => scoreFor(x).score != null).length).toBeGreaterThan(60)
  })
  it('counts the study target on a day without study for two weeks after the last session, and not longer', () => {
    const scoreFor = scoresByDay({ sessions: [{ session_date: '2026-10-01', status: 'completed', duration_seconds: 3600 }], settings: { daily_study_target_minutes: 60 } })
    expect(scoreFor('2026-10-01').score).toBe(100)
    expect(scoreFor('2026-10-15').score).toBe(0)
    expect(scoreFor('2026-10-16').score).toBeNull()
  })
  it('works a day out once, and answers for no rows at all', () => {
    const scoreFor = scoresByDay({ tasks: [{ due_date: TODAY, status: 'done', category: 'Personal' }] })
    expect(scoreFor(TODAY)).toBe(scoreFor(TODAY))
    expect(scoreFor(TODAY).score).toBe(100)
    expect(scoresByDay()(TODAY).score).toBeNull()
  })
})

describe('habitsToday', () => {
  it('says about today what habitStats says, without the streaks', () => {
    const d = history(40)
    for (const day of eachDay(addDays(TODAY, -8), TODAY)) {
      const stats = habitStats(d.habits, d.habitLogs, day, 1)
      const today = habitsToday(d.habits, d.habitLogs, day, 1)
      expect(today).toEqual(stats.map(({ habit, logs, today, due }) => ({ habit, logs, today, due })))
      expect(stats.every((s) => 'current' in s && 'rate30' in s)).toBe(true)
    }
  })
})

describe('recentActivity over a long history', () => {
  const feed = (d, limit) => recentActivity({ ...d, sessions: d.studySessions, currency: 'INR' }, limit)
  it('is the newest few of everything, newest first', () => {
    const d = history(30)
    const all = feed(d, Infinity)
    expect(all.length).toBeGreaterThan(250)
    for (let i = 1; i < all.length; i++) expect(all[i - 1].at >= all[i].at).toBe(true)
    for (const n of [0, 1, 8, 40]) expect(feed(d, n)).toEqual(all.slice(0, n))
  })
  it('keeps things that happened at the same moment in the order they were given', () => {
    const at = '2026-11-02T05:00:00.000Z'
    const task = (title) => ({ title, status: 'done', completed_at: at })
    const d = { ...history(1), tasks: ['one', 'two', 'three'].map(task), studySessions: [], workouts: [], healthLogs: [], transactions: [], history: [], habitLogs: [{ habit_id: 'h-0', status: 'done', created_at: at }] }
    expect(feed(d, 3).map((x) => x.text)).toEqual(['Completed “one”', 'Completed “two”', 'Completed “three”'])
    expect(feed(d, 8).map((x) => x.kind)).toEqual(['task', 'task', 'task', 'habit'])
  })
})

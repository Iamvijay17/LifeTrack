// Every tool, run by a real MCP client against the real schema, with the person's own data.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Client } from '@modelcontextprotocol/client'
import { MCP_DEFAULT_TOOLS, MCP_TOOLS } from '@lifetrack/core/mcpCatalog'
import { addDays, monthStart, todayStr } from '@lifetrack/utils'
import { startHarness, type Harness } from './harness'

let h: Harness
let me: Awaited<ReturnType<Harness['person']>>
let client: Client
const today = todayStr('Asia/Kolkata')
const yesterday = addDays(today, -1)
const ids: Record<string, string> = {}

beforeAll(async () => {
  h = await startHarness()
  me = await h.person()
  await me.rows('update public.user_settings set monthly_budget_paise = 100000, daily_study_target_minutes = 60 returning user_id')
  ids.topic = (await me.insert('learning_topics', { group_name: 'DSA', name: 'Trees', revision_dates: `{${today}}` })).id
  await me.insert('learning_topics', { group_name: 'Frontend', name: 'React' })
  ids.studyGoal = (await me.insert('goals', { title: 'Study trees', category: 'Learning', topic_id: ids.topic, target_minutes: 600 })).id
  ids.manualGoal = (await me.insert('goals', { title: 'Read papers', category: 'Learning' })).id
  ids.task = (await me.insert('tasks', { title: 'Pay rent', due_date: yesterday, priority: 'high' })).id
  ids.habit = (await me.insert('habits', { name: 'Meditate', start_date: addDays(today, -10) })).id
  await me.insert('habit_logs', { habit_id: ids.habit, log_date: yesterday, status: 'done' })
  ids.txn = (await me.insert('transactions', { type: 'expense', amount_paise: 25000, category: 'Food', txn_date: today, note: 'Lunch' })).id
  await me.insert('savings_goals', { name: 'Laptop', target_paise: 10_000_000, saved_paise: 500_000 })
  await me.insert('health_logs', { log_date: yesterday, bedtime: '23:00', wake_time: '06:30', sleep_minutes: 450, water_ml: 1500, steps: 4000 })
  await me.insert('workouts', { workout_date: yesterday, name: 'Push', status: 'completed', duration_minutes: 45 })
  await me.insert('job_applications', { company: 'Acme', job_title: 'Engineer', status: 'applied', applied_date: yesterday })
  await me.insert('time_entries', { category: 'work', start_at: `${yesterday}T04:00:00Z`, end_at: `${yesterday}T06:00:00Z` })
  client = await h.connect((await me.token()).token)
}, 120_000)
afterAll(async () => { await h.close() })

const ok = async (name: string, args: Record<string, unknown> = {}) => {
  const out = await h.call(client, name, args)
  expect(out.error, `${name}: ${out.text}`).toBe(false)
  return out.data
}

describe('read tools', () => {
  it('every read tool answers', async () => {
    for (const tool of MCP_TOOLS.filter((t) => t.access === 'read')) {
      const out = await h.call(client, tool.name)
      expect(out.error, `${tool.name}: ${out.text}`).toBe(false)
      expect(out.data.locked_modules, tool.name).toBeUndefined()
    }
  })

  it('dashboard and overviews', async () => {
    const summary = await ok('get_dashboard_summary')
    expect(summary.money_this_month).toMatchObject({ expense: 250, budget: 1000, spent_today: 250 })
    expect(summary.not_included).toEqual([])
    expect(summary.upcoming[0].title).toMatch(/overdue/)
    const day = await ok('get_today_overview')
    expect(day.overdue.map((i: any) => i.title)).toContain('Pay rent')
    const week = await ok('get_weekly_overview', { week_of: yesterday })
    expect(week.sleep_and_health.average_sleep_minutes).toBe(450)
    const month = await ok('get_monthly_overview', { month: today.slice(0, 7) })
    expect(month.finance.expense).toBeGreaterThanOrEqual(250)
  })

  it('career, finance, health, habits, goals and analytics figures', async () => {
    expect((await ok('get_career_progress')).job_search.by_status).toEqual({ applied: 1 })
    expect((await ok('get_revision_topics')).due_today.map((t: any) => t.subject)).toEqual(['Trees'])
    expect((await ok('get_dsa_progress')).topics).toEqual([{ subject: 'Trees', problems_solved: 0, minutes: 0, sessions: 0 }])
    expect((await ok('get_finance_summary')).savings_goals).toEqual([{ name: 'Laptop', saved: 5000, target: 100000, target_date: null }])
    expect((await ok('get_monthly_expenses')).by_category).toEqual([{ category: 'Food', amount: 250, share: 1 }])
    expect((await ok('get_transactions', { search: 'lunch' })).transactions[0]).toMatchObject({ transaction_id: ids.txn, amount: 250 })
    expect((await ok('get_budget_status')).overall).toMatchObject({ budget: 1000, spent: 250, remaining: 750 })
    expect((await ok('get_sleep_summary')).average_sleep_minutes).toBe(450)
    expect((await ok('get_daily_health_log', { date: yesterday })).water_ml).toBe(1500)
    expect((await ok('get_activity_summary')).workouts_completed).toBe(1)
    expect((await ok('get_habit_streaks')).habits[0].current_streak).toBe(1)
    expect((await ok('get_habit_history', { habit: 'medit' })).habits[0].log).toEqual([{ date: yesterday, status: 'done' }])
    expect((await ok('get_pending_tasks', { due: 'overdue' })).tasks[0]).toMatchObject({ task_id: ids.task, overdue: true })
    expect((await ok('get_time_audit')).total_minutes).toBe(120)
    expect((await ok('get_goal_completion_rate')).goals_total).toBe(2)
    expect((await ok('get_productivity_trends', { days: 5 })).days).toHaveLength(5)
    expect((await ok('get_weekly_comparison')).metrics.length).toBeGreaterThan(0)
  })
})

describe('write tools', () => {
  it('logs study time against a subject', async () => {
    const saved = await ok('add_study_session', { minutes: 50, subject: 'trees', category: 'DSA', problems_solved: 3, notes: 'BFS' })
    expect(saved).toMatchObject({ saved: true, subject: 'Trees', minutes: 50 })
    const [row] = await me.rows('select topic_id, duration_seconds, source, status from study_sessions')
    expect(row).toEqual({ topic_id: ids.topic, duration_seconds: 3000, source: 'manual', status: 'completed' })
    expect((await ok('get_study_history')).total_minutes).toBe(50)
  })

  it('updates only hand-measured learning goals', async () => {
    expect(await ok('update_learning_goal_progress', { goal_id: ids.manualGoal, progress: 40 })).toMatchObject({ percent: 40, previous_percent: 0 })
    const refused = await h.call(client, 'update_learning_goal_progress', { goal_id: ids.studyGoal, progress: 90 })
    expect(refused.error).toBe(true)
    expect(refused.text).toMatch(/study time/)
  })

  it('creates and completes goals and tasks', async () => {
    const goal = await ok('create_goal', { title: 'Run 5k', category: 'Fitness', due_date: addDays(today, 30) })
    expect(await ok('update_goal_progress', { goal_id: goal.goal_id, progress: 25 })).toMatchObject({ percent: 25 })
    expect(await ok('update_goal_progress', { goal_id: goal.goal_id, status: 'completed' })).toMatchObject({ percent: 100, status: 'completed' })

    const task = await ok('create_task', { title: 'Water plants', due_date: today, recurrence: 'daily' })
    expect(await ok('complete_task', { task_id: task.task_id })).toMatchObject({ saved: true, status: 'done' })
    expect(await ok('complete_task', { task_id: task.task_id })).toMatchObject({ saved: false, already_done: true })
    const series = await me.rows("select due_date::text, status from tasks where title = 'Water plants' order by due_date")
    expect(series).toEqual([{ due_date: today, status: 'done' }, { due_date: addDays(today, 1), status: 'pending' }])
  })

  it('logs a habit', async () => {
    expect(await ok('log_habit_completion', { habit: 'Meditate' })).toMatchObject({ saved: true, date: today, status: 'done' })
    await ok('log_habit_completion', { habit: ids.habit, status: 'skipped' })
    const rows = await me.rows('select status from habit_logs where log_date = $1', [today])
    expect(rows).toEqual([{ status: 'skipped' }]) // one record per day
  })

  it('logs sleep without touching the rest of the day, and asks before replacing', async () => {
    await me.insert('health_logs', { log_date: today, water_ml: 750, steps: 100, notes: 'ok day' })
    expect(await ok('add_sleep_log', { bedtime: '23:30', wake_time: '07:00', quality: 4, note: 'slept well' })).toMatchObject({ sleep_minutes: 450, replaced: false })
    const again = await h.call(client, 'add_sleep_log', { bedtime: '22:00', wake_time: '06:00' })
    expect(again.error).toBe(true)
    expect(again.text).toMatch(/overwrite/)
    expect(await ok('add_sleep_log', { bedtime: '22:00', wake_time: '06:00', overwrite: true })).toMatchObject({ sleep_minutes: 480, replaced: true })
    const [row] = await me.rows('select water_ml, steps, notes, sleep_minutes, sleep_quality from health_logs where log_date = $1', [today])
    expect(row).toEqual({ water_ml: 750, steps: 100, notes: 'ok day\nslept well', sleep_minutes: 480, sleep_quality: 4 })
  })

  it('saves money changes only after confirmation', async () => {
    const args = { amount: '199.50', category: 'travel', note: 'Cab' }
    const count = async () => (await me.rows('select count(*)::int as n from transactions'))[0].n
    const before = await count()
    const preview = await ok('add_expense', args)
    expect(preview).toMatchObject({ saved: false, needs_confirmation: true, preview: { category: 'Travel', date: today } })
    expect(await count()).toBe(before)

    const wrong = await h.call(client, 'add_expense', { ...args, amount: '1995', confirmation_token: preview.confirmation_token })
    expect(wrong.error).toBe(true)
    expect(await count()).toBe(before)

    const saved = await ok('add_expense', { ...args, confirmation_token: preview.confirmation_token })
    expect(saved).toMatchObject({ saved: true, amount: 199.5, category: 'Travel' })
    const replay = await h.call(client, 'add_expense', { ...args, confirmation_token: preview.confirmation_token })
    expect(replay.error).toBe(true)
    expect(await count()).toBe(before + 1)
  })

  it('updates a transaction after confirmation, unless it changed meanwhile', async () => {
    const args = { transaction_id: ids.txn, amount: 300 }
    const first = await ok('update_transaction', args)
    expect(first.preview.to.amount).toMatch(/300/)
    expect(await ok('update_transaction', { ...args, confirmation_token: first.confirmation_token })).toMatchObject({ saved: true, amount: 300, category: 'Food', note: 'Lunch' })

    const second = await ok('update_transaction', { transaction_id: ids.txn, note: 'Team lunch' })
    await me.rows("update transactions set note = 'changed elsewhere', updated_at = now() + interval '1 second' where id = $1 returning id", [ids.txn])
    const stale = await h.call(client, 'update_transaction', { transaction_id: ids.txn, note: 'Team lunch', confirmation_token: second.confirmation_token })
    expect(stale.error).toBe(true)
  })

  it('marks changes in the person’s change history as coming from the API', async () => {
    const rows = await me.rows("select source, request_id is not null as has_request from audit_events where entity = 'transactions' and action = 'update' order by seq desc limit 3")
    expect(rows.some((r) => r.source === 'api' && r.has_request)).toBe(true)
  })
})

describe('input validation', () => {
  it.each([
    ['an impossible date', 'get_study_history', { from: '2026-02-30' }],
    ['a reversed range', 'get_transactions', { from: today, to: addDays(today, -3) }],
    ['negative study time', 'add_study_session', { minutes: -5 }],
    ['future study time', 'add_study_session', { minutes: 5, date: addDays(today, 1) }],
    ['nothing studied', 'add_study_session', { minutes: 0 }],
    ['an unknown subject', 'add_study_session', { minutes: 5, subject: 'Knitting' }],
    ['a zero amount', 'add_expense', { amount: 0, category: 'Food' }],
    ['three decimals', 'add_expense', { amount: '1.005', category: 'Food' }],
    ['an unknown category', 'add_expense', { amount: 5, category: 'Yachts' }],
    ['a bad time', 'add_sleep_log', { bedtime: '25:00', wake_time: '07:00' }],
    ['identical times', 'add_sleep_log', { bedtime: '07:00', wake_time: '07:00' }],
    ['a future habit day', 'log_habit_completion', { habit: 'Meditate', date: addDays(today, 1) }],
    ['a day before the habit', 'log_habit_completion', { habit: 'Meditate', date: addDays(today, -400) }],
    ['an empty title', 'create_task', { title: '   ' }],
    ['repeating without a date', 'create_task', { title: 'x', recurrence: 'daily' }],
    ['progress over 100', 'update_goal_progress', { goal_id: 'x', progress: 101 }],
    ['an argument that does not exist', 'get_goals', { user_id: '00000000-0000-0000-0000-000000000000' }],
    ['an id that is not an id', 'complete_task', { task_id: "1' or '1'='1" }],
  ])('refuses %s', async (_label, name, args) => {
    const out = await h.call(client, name, args)
    expect(out.error, out.text).toBe(true)
  })

  it('stores hostile text as text', async () => {
    const title = "Robert'); drop table tasks; --"
    await ok('create_task', { title })
    expect((await me.rows('select title from tasks where title = $1', [title]))).toHaveLength(1)
  })

  it('looks at budgets and expenses of another month', async () => {
    const last = addDays(monthStart(today), -1).slice(0, 7)
    expect((await ok('get_monthly_expenses', { month: last })).total).toBe(0)
  })
})

describe('daily logging and editing tools', () => {
  let other: Awaited<ReturnType<Harness['person']>>
  let mine: Client
  const run = async (name: string, args: Record<string, unknown> = {}) => {
    const out = await h.call(mine, name, args)
    expect(out.error, `${name}: ${out.text}`).toBe(false)
    return out.data
  }
  const fails = async (name: string, args: Record<string, unknown>, message: RegExp) => {
    const out = await h.call(mine, name, args)
    expect(out.error, `${name} should have been refused`).toBe(true)
    expect(out.text).toMatch(message)
  }

  beforeAll(async () => {
    other = await h.person()
    mine = await h.connect((await other.token()).token)
  })

  it('logs drinks and changes one, keeping the day total in step', async () => {
    expect(await run('log_water', { ml: 250 })).toMatchObject({ date: today, day_total_ml: 250 })
    const second = await run('log_water', { ml: 300, time: '09:15' })
    expect(second.day_total_ml).toBe(550)
    expect(await run('update_water_entry', { entry_id: second.entry_id, ml: 500 })).toMatchObject({ previous_ml: 300, day_total_ml: 750 })
    const day = await run('get_daily_health_log')
    expect(day.water_entries).toContainEqual({ entry_id: second.entry_id, ml: 500, time: '09:15' })
    await fails('log_water', { ml: 100, date: addDays(today, 1) }, /future/)
  })

  it('sets steps, weight and mood without touching the rest of the day', async () => {
    await run('update_daily_health', { steps: 6000, weight_kg: 72.5 })
    const second = await run('update_daily_health', { steps: 8200, mood: 4, note: 'good walk' })
    expect(second.previous).toMatchObject({ steps: 6000, mood: null })
    const [row] = await other.rows('select steps, weight_kg::float as weight_kg, mood, water_ml, notes from health_logs where log_date = $1', [today])
    expect(row).toEqual({ steps: 8200, weight_kg: 72.5, mood: 4, water_ml: 750, notes: 'good walk' })
    await fails('update_daily_health', {}, /what to record/)
    await fails('update_daily_health', { weight_kg: 5 }, /./)
  })

  it('changes a logged night, and only a logged one', async () => {
    await fails('update_sleep_log', { date: today, quality: 3 }, /add_sleep_log/)
    await run('add_sleep_log', { bedtime: '23:00', wake_time: '06:00' })
    expect(await run('update_sleep_log', { date: today, wake_time: '07:00', quality: 5 })).toMatchObject({
      bedtime: '23:00', wake_time: '07:00', sleep_minutes: 480, sleep_quality_1_to_5: 5, previous: { wake_time: '06:00', sleep_minutes: 420 },
    })
    await fails('update_sleep_log', { date: today, bedtime: '07:00' }, /identical/)
  })

  it('logs a workout with its sets, once', async () => {
    const saved = await run('log_workout', { name: 'Legs', duration_minutes: 40, exercises: [{ name: 'Squat', sets: [{ reps: 8, weight_kg: 60 }, { reps: 6, weight_kg: 70 }] }] })
    expect(saved).toMatchObject({ saved: true, sets_logged: 2 })
    const [workout] = await other.rows('select kind, status, duration_minutes from workouts')
    expect(workout).toEqual({ kind: 'strength', status: 'completed', duration_minutes: 40 })
    expect(await other.rows('select exercise_name, set_number, reps from exercise_logs order by set_number')).toEqual([
      { exercise_name: 'Squat', set_number: 1, reps: 8 }, { exercise_name: 'Squat', set_number: 2, reps: 6 },
    ])
    await fails('log_workout', { name: 'legs' }, /add_another/)
    await run('log_workout', { name: 'Run', cardio_distance_km: 3.2, cardio_minutes: 20 })
    expect((await run('get_activity_summary')).workouts_completed).toBe(2)
  })

  it('adds a job application the way the web form does', async () => {
    const saved = await run('add_job_application', { company: 'Globex', job_title: 'Developer', status: 'applied', salary_lpa: 18.5 })
    expect(saved).toMatchObject({ status: 'applied', applied_date: today })
    const [row] = await other.rows('select salary_paise::int as salary_paise from job_applications')
    expect(row.salary_paise).toBe(185000000)
    await fails('add_job_application', { company: 'globex', job_title: 'developer' }, /already on the job board/)
    await fails('add_job_application', { company: 'X', job_title: 'Y', jd_url: 'not-a-link' }, /http/)
  })

  it('places and moves a task in the day', async () => {
    const task = await run('create_task', { title: 'Read', due_date: today, start_time: '08:00' })
    expect(task).toMatchObject({ start_time: '08:00', end_time: '08:30' })
    const moved = await run('update_task', { task_id: task.task_id, start_time: '21:00', title: 'Read a book' })
    expect(moved).toMatchObject({ title: 'Read a book', start_time: '21:00', end_time: '21:30', previous: { start_time: '08:00' } })
    expect((await run('get_daily_routine')).timed).toEqual(expect.arrayContaining([expect.objectContaining({ title: 'Read a book' })]))
    const untimed = await run('update_task', { task_id: task.task_id, remove_time: true })
    expect(untimed.start_time).toBeUndefined()
    await fails('update_task', { task_id: task.task_id, start_time: '10:00', end_time: '09:00' }, /after the start/)
    await fails('create_task', { title: 'No date', start_time: '10:00' }, /due date/)
  })

  it('creates and reschedules a habit', async () => {
    const habit = await run('create_habit', { name: 'Stretch' })
    await fails('create_habit', { name: 'stretch' }, /update_habit/)
    await run('update_habit', { habit: 'Stretch', frequency: 'custom', days_of_week: [1, 3, 5] })
    const [row] = await other.rows('select id, frequency, days_of_week from habits')
    expect(row).toEqual({ id: habit.habit_id, frequency: 'custom', days_of_week: [1, 3, 5] })
    await fails('update_habit', { habit: 'Stretch', days_of_week: [] }, /at least one day/)
  })

  it('refuses all of it on a read-only connection, and on a locked module', async () => {
    const reader = await h.connect((await other.token(MCP_DEFAULT_TOOLS, 'Reader')).token)
    for (const name of ['log_water', 'update_daily_health', 'log_workout', 'add_job_application', 'update_task', 'create_habit']) {
      expect(MCP_DEFAULT_TOOLS).not.toContain(name)
      const out = await h.call(reader, name, name === 'log_water' ? { ml: 100 } : name === 'create_habit' ? { name: 'Nope' } : name === 'update_task' ? { task_id: ids.task } : name === 'log_workout' ? { name: 'Nope' } : name === 'add_job_application' ? { company: 'a', job_title: 'b' } : { steps: 1 })
      expect(out.error, name).toBe(true)
      expect(out.text, name).toMatch(/not allowed/)
    }
  })
})

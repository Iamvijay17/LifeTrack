// Every tool, run by a real MCP client against the real schema, with the person's own data.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Client } from '@modelcontextprotocol/client'
import { MCP_TOOLS } from '@lifetrack/core/mcpCatalog'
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

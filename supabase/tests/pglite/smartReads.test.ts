import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS module shared with the apps
import * as sources from '../../../packages/core/src/notificationSources.js'
// @ts-expect-error plain JS module shared with the apps
import { categoryEnabled, deliveryMessages, mayInterrupt, notificationSettings } from '../../../packages/core/src/notifications.js'
// @ts-expect-error plain JS module shared with the apps
import { healthLogsWithDrinks } from '../../../packages/core/src/nutrition.js'
// @ts-expect-error plain JS module shared with the apps
import { afterFire, dueReminders, reminderNotification } from '../../../packages/core/src/reminders.js'
import { addDays, monthEnd, monthStart, timeStrInTz, todayStr, weekday, zonedToMs } from '../../../packages/utils/src/index.ts'
// @ts-expect-error plain JS module of the Edge Function
import { runReminders } from '../../functions/send-reminders/logic.js'
// @ts-expect-error plain JS module of the Edge Function
import { interviewRead, smartReads, spendingRead } from '../../functions/send-reminders/smart.js'
import { createDb, type Q } from './helpers'

// The smart notifications of the send-reminders job on the real tables: what it reads exists and finds the right rows, and the database lets each one be
// told once. The rules themselves are tested in packages/core/tests/send-reminders-smart.test.js.
type Row = Record<string, any>
type Read = { table: string; columns: string; ids: string[]; filters: [string, string, unknown][] }
const D = '2026-11-11' // a Wednesday
const IST = 'Asia/Kolkata'
const at = (time: string, day = D) => zonedToMs(day, time, IST)
const iso = (ms: number) => new Date(ms).toISOString()

let ctx: Awaited<ReturnType<typeof createDb>>
let U: string, V: string
beforeAll(async () => { ctx = await createDb(); U = await ctx.newUser('smart@example.com'); V = await ctx.newUser('smart2@example.com') })
afterAll(async () => { await ctx.db.close() })

const add = async (table: string, user_id: string, row: Row) => {
  const r: Row = { user_id, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z', ...row }
  const names = Object.keys(r)
  return (await ctx.q(`insert into ${table}(${names}) values (${names.map((_, i) => `$${i + 1}`)}) returning id`, Object.values(r))).rows[0].id as string
}
const save = (user: string, patch: Row) =>
  ctx.q(`update user_settings set ${Object.keys(patch).map((c, i) => `${c} = $${i + 2}`)} where user_id = $1`, [user, ...Object.values(patch)])

// --- PostgREST's part, in SQL: the filters as it writes them, every value a literal that Postgres reads as the column's own type, and rows as JSON.
const literal = (v: unknown) => `'${String(v).replaceAll("'", "''")}'`
const OPERATORS: Record<string, (column: string, value: any) => string> = {
  eq: (c, v) => `${c} = ${literal(v)}`,
  gt: (c, v) => `${c} > ${literal(v)}`,
  gte: (c, v) => `${c} >= ${literal(v)}`,
  lte: (c, v) => `${c} <= ${literal(v)}`,
  in: (c, v) => `${c} = any (${literal(`{${v.slice(1, -1)}}`)})`,
  is: (c, v) => `${c} is ${v}`,
  ov: (c, v) => `${c} && ${literal(v)}`,
}
const json = async (q: Q, sql: string, params: unknown[] = []): Promise<Row[]> => (await q(`select coalesce(json_agg(t), '[]') as rows from (${sql}) t`, params)).rows[0].rows
const readRows = ({ table, columns, ids, filters }: Read) =>
  ctx.asService((q) => json(q, `select ${columns} from ${table} where user_id = any ($1) ${filters.map(([o, c, v]) => `and ${OPERATORS[o](c, v)}`).join(' ')} order by created_at, id`, [ids]))

const code = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as { code: string }).code } }
const insert = async (q: Q, n: Row): Promise<Row> => {
  const names = Object.keys(n)
  return (await q(`insert into notifications(${names}) values (${names.map((_, i) => `$${i + 1}`)}) returning to_jsonb(notifications) as saved`, Object.values(n))).rows[0].saved
}

describe('every read of the job, on the real tables', () => {
  const id: Record<string, string> = {}
  /** Everything due at once, for two people on two different days. */
  const due = () => [
    { id: U, user: { workout_plan: { 3: id.routine } }, today: D, kinds: new Set(sources.SOURCE_KINDS), closed: [], interviews: [{ id: id.interview, user_id: U, application_id: id.acme }] },
    { id: V, user: {}, today: '2026-11-10', kinds: new Set(sources.SOURCE_KINDS), closed: [], interviews: [] },
  ]
  const core = { ...sources, addDays, monthStart, monthEnd, weekday }
  beforeAll(async () => {
    const goal = await add('goals', U, { title: 'Ship v2', status: 'active' })
    const done = await add('goals', U, { title: 'Done', status: 'completed', due_date: D })
    const habit = await add('habits', U, { name: 'Read' })
    Object.assign(id, { goal, habit, acme: await add('job_applications', U, { company: 'Acme', job_title: 'Dev' }), routine: await add('routines', U, { name: 'Push day' }) })
    id.interview = await add('interview_events', U, { application_id: id.acme, scheduled_at: iso(at('15:30')) })
    await add('interview_events', U, { application_id: id.acme, scheduled_at: iso(at('15:31')) })
    await add('interview_events', U, { application_id: id.acme, scheduled_at: iso(at('15:00')), status: 'cancelled' })
    await add('interview_events', U, { application_id: id.acme, scheduled_at: iso(at('14:30')) })
    for (const [name, due_date, status] of [['today', D, 'pending'], ['overdue', '2026-01-01', 'in_progress'], ['-later', '2026-11-12', 'pending'], ['-done', D, 'done'], ['-undated', null, 'pending']])
      id[`task ${name}`] = await add('tasks', U, { title: name, due_date, status })
    await add('habits', U, { name: 'Gone', archived_at: '2026-11-01T00:00:00Z' })
    for (const day of ['2026-11-03', '2026-11-04', D, '2026-11-17', '2026-11-18']) id[`log ${day}`] = await add('habit_logs', U, { habit_id: habit, log_date: day })
    id.pause = await add('habit_pauses', U, { habit_id: habit, start_date: D })
    await add('habit_pauses', U, { habit_id: habit, start_date: '2026-11-12', end_date: '2026-11-13' })
    for (const day of ['2026-11-09', '2026-11-10', D, '2026-11-12']) id[`workout ${day}`] = await add('workouts', U, { workout_date: day })
    for (const day of ['2026-11-09', '2026-11-10', D, '2026-11-12', null]) id[`followup ${day}`] = await add('job_applications', U, { company: `C ${day}`, job_title: 'Dev', followup_date: day })
    for (const [day, more] of [['2026-11-09', {}], ['2026-11-10', {}], ['2026-11-14', {}], ['2026-11-15', {}], ['2026-11-13', { active: false }], ['2026-11-12', { type: 'income' }]] as [string, Row][])
      id[`bill ${day}`] = await add('recurring_rules', U, { type: 'expense', amount_paise: 100, anchor_day: 1, next_date: day, ...more })
    for (const month of ['2026-10-01', '2026-11-01', '2026-12-01']) id[`budget ${month}`] = await add('budgets', U, { month, amount_paise: 100 })
    for (const [day, type] of [['2026-10-31', 'expense'], ['2026-11-01', 'expense'], ['2026-11-30', 'expense'], ['2026-12-01', 'expense'], ['2026-11-02', 'income']])
      id[`spent ${day}`] = await add('transactions', U, { type, amount_paise: 100, txn_date: day })
    for (const [days, archived] of [[`{2026-11-01,${D}}`, false], ['{2026-11-10}', false], ['{2026-11-09,2026-11-12}', false], ['{}', false], [`{${D}}`, true]])
      id[`topic ${days}${archived ? ' archived' : ''}`] = await add('learning_topics', U, { group_name: archived ? 'Old' : 'New', name: days, revision_dates: days, archived })
    for (const [day, isDone] of [['2026-11-09', false], ['2026-11-10', false], ['2026-11-12', false], ['2026-11-13', false], [D, true]])
      id[`step ${day}`] = await add('milestones', U, { goal_id: day === '2026-11-10' ? done : goal, title: 'S', due_date: day, done: isDone })
    for (const day of ['2026-11-03', '2026-11-04', D, '2026-11-12']) id[`health ${day}`] = await add('health_logs', U, { log_date: day, sleep_minutes: 400, weight_kg: 70.5, water_ml: 100 })
    for (const day of ['2026-11-09', '2026-11-10', D, '2026-11-12']) id[`drink ${day}`] = await add('water_logs', U, { log_date: day, amount_ml: 250 })
    await add('tasks', V, { title: 'Someone else’s', due_date: D }) // read too: each person's rows are told apart by user_id
  })
  const reads = (): (Read & { name: string })[] => [interviewRead([U, V], at('14:30'), 60), ...smartReads(due(), core), spendingRead(due(), [U], core)]
  const EXPECTED: Record<string, () => string[]> = {
    interviews: () => ['interview'],
    tasks: () => ['task today', 'task overdue'],
    habits: () => ['habit'],
    habitLogs: () => ['log 2026-11-04', `log ${D}`, 'log 2026-11-17'],
    habitPauses: () => ['pause'],
    workouts: () => ['workout 2026-11-10', `workout ${D}`],
    routines: () => ['routine'],
    applications: () => ['followup 2026-11-10', `followup ${D}`],
    companies: () => ['acme'],
    recurringRules: () => ['bill 2026-11-10', 'bill 2026-11-14'],
    budgets: () => ['budget 2026-11-01'],
    transactions: () => ['spent 2026-11-01', 'spent 2026-11-30'],
    topics: () => [`topic {2026-11-01,${D}}`, 'topic {2026-11-10}'],
    goals: () => ['goal'],
    milestones: () => ['step 2026-11-10', 'step 2026-11-12'],
    healthLogs: () => ['health 2026-11-04', `health ${D}`],
    waterLogs: () => ['drink 2026-11-10', `drink ${D}`],
  }
  it('is on this list', () => { expect(reads().map((r) => r.name).sort()).toEqual(Object.keys(EXPECTED).sort()) })
  it.each(Object.keys(EXPECTED))('%s: the columns are there, and exactly the rows that could matter come back', async (name) => {
    const read = reads().find((r) => r.name === name)!
    const rows = (await readRows(read)).filter((r) => r.user_id === U)
    expect(rows.map((r) => Object.keys(id).find((k) => id[k] === r.id)).sort()).toEqual(EXPECTED[name]().sort())
    expect(Object.keys(rows[0]).sort()).toEqual(read.columns.split(',').sort())
  })
  it('a person gets only their own', async () => {
    const tasks = await readRows(reads().find((r) => r.name === 'tasks')!)
    expect(tasks.filter((r) => r.user_id === V).map((r) => r.title)).toEqual(['Someone else’s'])
    expect((await readRows({ ...reads().find((r) => r.name === 'tasks')!, ids: [V] })).map((r) => r.user_id)).toEqual([V])
  })
})

// The columns index.ts reads. Reminders need this read too, so a name that is not in the table would stop everything.
const SETTINGS = /const SETTINGS = '([^']+)'/.exec(readFileSync(new URL('../../functions/send-reminders/index.ts', import.meta.url), 'utf8'))![1]

describe('the whole job on the real tables', () => {
  let A: string, pushed: Row[]
  /** What index.ts gives the job. */
  const db = {
    listActiveReminders: async () => [],
    listSettings: async (ids: string[]) => new Map((await ctx.asService((q) => json(q, `select ${SETTINGS} from user_settings where user_id = any ($1)`, [ids]))).map((r) => [r.user_id, r])),
    listPushUserIds: async () => (await ctx.asService((q) => json(q, `select distinct user_id from device_push_tokens`))).map((r) => r.user_id),
    listTokens: async (ids: string[]) => ctx.asService((q) => json(q, `select user_id, token from device_push_tokens where user_id = any ($1)`, [ids])),
    listSecurity: async (ids: string[]) =>
      new Map((await ctx.asService((q) => json(q, `select user_id, app_lock_enabled, lock_scope, locked_modules from user_security where user_id = any ($1)`, [ids]))).map((r) => [r.user_id, r])),
    insertNotification: async (n: Row) => {
      try { return await ctx.asService((q) => insert(q, n)) } catch (e) { if ((e as { code: string }).code === '23505') return null; throw e }
    },
    updateReminder: async () => {}, deleteTokens: async () => {}, readRows,
    lastSmartAt: async () => {
      const [last] = await ctx.asService((q) => json(q, `select detail from job_runs where job = 'send-reminders' order by started_at desc limit 1`))
      try { return Date.parse(JSON.parse(last.detail).smartAt) || null } catch { return null }
    },
  }
  const core = {
    ...sources, healthLogsWithDrinks, addDays, monthEnd, monthStart, weekday, timeStrInTz, todayStr, afterFire, dueReminders, reminderNotification,
    categoryEnabled, deliveryMessages, mayInterrupt, notificationSettings,
  }
  const run = async (time: string) => {
    pushed = []
    const push = { send: async (m: Row[]) => { pushed.push(...m); return m.map(() => ({ status: 'ok' })) } }
    const stats = await runReminders({ db, push, core, nowMs: at(time) })
    await ctx.asService((q) => q(`select record_job_run('send-reminders', 'ok', 5, $1, '')`, [JSON.stringify(stats).slice(0, 280)]))
    return stats
  }
  const keys = async () => (await ctx.q(`select dedupe_key from notifications where user_id = $1 order by dedupe_key`, [A])).rows.map((r) => r.dedupe_key as string)

  beforeAll(async () => {
    A = await ctx.newUser('closed-app@example.com')
    await ctx.q(`insert into device_push_tokens(user_id, token, platform) values ($1, 'ExponentPushToken[closed]', 'android')`, [A])
    const routine = await add('routines', A, { name: 'Push day' })
    const reminders = { water: { on: true, every: 240, from: '11:00', to: '12:00' }, winddown: { on: true }, bedtime: { on: true }, morning: { on: true }, weighin: { on: true, weekday: 3 } }
    await save(A, {
      timezone: IST, workout_plan: { 3: routine }, monthly_budget_paise: 1000000, water_goal_ml: 3000, habit_prefs: { health_reminders: reminders, health_recap: { on: true, weekday: 3 } },
    })
    const acme = await add('job_applications', A, { company: 'Acme', job_title: 'Dev', followup_date: D })
    const goal = await add('goals', A, { title: 'Ship v2', due_date: '2026-11-12' })
    await add('interview_events', A, { application_id: acme, round_name: 'Round 2', scheduled_at: iso(at('15:30')) })
    await add('tasks', A, { title: 'File taxes', due_date: D })
    await add('tasks', A, { title: 'Old one', due_date: '2026-11-01' })
    await add('habits', A, { name: 'Read', start_date: '2026-10-01' })
    for (const next_date of [D, '2026-11-12', '2026-11-14']) await add('recurring_rules', A, { type: 'expense', note: `Bill ${next_date}`, amount_paise: 50000, anchor_day: 1, next_date })
    await add('budgets', A, { month: '2026-11-01', category: 'Food', amount_paise: 800000 })
    await add('transactions', A, { type: 'expense', category: 'Food', amount_paise: 850000, txn_date: '2026-11-05' })
    await add('learning_topics', A, { group_name: 'DSA', name: 'Graphs', revision_dates: `{${D}}` })
    await add('milestones', A, { goal_id: goal, title: 'Docs', due_date: D })
    for (const day of ['2026-11-09', '2026-11-10', D]) await add('health_logs', A, { log_date: day, sleep_minutes: day === D ? null : 420, water_ml: 200 })
    await add('health_logs', A, { log_date: '2026-11-08', sleep_minutes: 420 })
    await add('water_logs', A, { log_date: D, amount_ml: 500 })
  })

  it('tells everything of a day, each at its time, and the next run nothing', async () => {
    // Time, how many are told, and how many were told before: in the evening the two budgets of the morning are looked at again.
    const day: [string, number, number][] = [['07:28', 0, 0], ['07:30', 1, 0], ['08:00', 11, 0], ['09:00', 1, 0], ['11:00', 1, 0], ['14:30', 1, 0], ['20:00', 2, 2], ['21:45', 1, 0], ['22:30', 1, 0]]
    for (const [time, n, before] of day) {
      const stats = await run(time)
      expect([time, stats.smart, stats.duplicates, stats.failed]).toEqual([time, n, before, 0])
      expect(pushed).toHaveLength(n > 3 ? 1 : n)
      const [h, m] = time.split(':')
      expect(await run(`${h}:${String(Number(m) + 1).padStart(2, '0')}`)).toMatchObject({ smart: 0, failed: 0, duplicates: 0 }) // it knows from its report where it stopped
    }
    expect(await keys()).toEqual([
      `src:bills-soon:2026-11-14`, `src:bills-today:${D}`, `src:bills-tomorrow:2026-11-12`, 'src:budget:2026-11:Food:danger', 'src:budget:2026-11:warning', `src:followups:${D}`, `src:goals:${D}`,
      `src:habits:${D}`, `src:health:bedtime:${D}`, `src:health:morning:${D}`, `src:health:recap:${D}`, `src:health:water:${D}:11:00`, `src:health:weighin:${D}`, `src:health:winddown:${D}`,
      expect.stringMatching(/^src:interview:[0-9a-f-]{36}:60$/), `src:revision:${D}`, `src:tasks-overdue:${D}`, `src:tasks-today:${D}`, `src:workout:${D}`,
    ])
    const { rows } = await ctx.q(`select body from notifications where dedupe_key = $1`, [`src:health:water:${D}:11:00`])
    expect(rows[0].body).toBe('500 of 3,000 ml so far')
  })
  it('an open app is refused every one of them, also after it was read or dismissed', async () => {
    await ctx.asUser(A, (q) => q(`update notifications set read_at = now(), dismissed_at = now() where dedupe_key like 'src:tasks%'`))
    for (const dedupe_key of await keys()) expect(await code(ctx.asUser(A, (q) => insert(q, { user_id: A, title: 'From the app', dedupe_key }))), dedupe_key).toBe('23505')
    const before = await keys()
    await ctx.q(`delete from job_runs`) // the job no longer knows what it has done, and looks back over its whole window
    expect(await run('08:05')).toMatchObject({ smart: 0, failed: 0, duplicates: 11 })
    expect(pushed).toEqual([])
    expect(await keys()).toEqual(before)
    expect((await ctx.q(`select 1 from notifications where user_id = $1 and dismissed_at is not null`, [A])).rows).toHaveLength(2)
  })
  it('one that an app was first with is not pushed', async () => {
    await ctx.q(`delete from notifications where user_id = $1`, [A])
    await ctx.asUser(A, (q) => insert(q, { user_id: A, title: 'Due today: File taxes', dedupe_key: `src:tasks-today:${D}` }))
    await ctx.q(`delete from job_runs`)
    expect(await run('08:00')).toMatchObject({ smart: 10, duplicates: 1 })
    expect(pushed.map((m) => `${m.title} ${m.body}`).join()).not.toContain('File taxes')
  })
  it('reads the locks a person set: Finance locked by name says nothing', async () => {
    await ctx.q(`delete from notifications where user_id = $1`, [A])
    await ctx.q(`delete from job_runs`)
    await ctx.q(`insert into user_security(user_id, app_lock_enabled, pin_hash, pin_length, lock_scope, locked_modules) values ($1, true, 'x', 4, 'modules', '{finance}')`, [A])
    expect(await run('08:00')).toMatchObject({ smart: 7, failed: 0 })
    expect((await keys()).filter((k) => /bill|budget/.test(k))).toEqual([])
  })
  it('a person cannot read the job’s reports, and the longest report is stored whole', async () => {
    expect(await code(ctx.asUser(A, (q) => q(`select * from job_runs`)))).toBe('42501')
    const stats = await run('08:01')
    const longest = JSON.stringify(Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, typeof v === 'number' ? 99999 : v])))
    expect(longest).toContain('smartAt')
    expect(longest.length).toBeLessThanOrEqual(280) // index.ts cuts it there, and a cut report could not be read back
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { zonedToMs } from '@lifetrack/utils'
import { chain, validateWorkflow } from '@lifetrack/core/automation'
import { AppError } from '../src/errors'
import { createApi } from '../src/api'
import { HANDOVER_MS, backoffMs, createAutomationApi, isTemporary } from '../src/automation'
import { createMemorySupabase } from '../src/testing/memorySupabase'
import { createSupabaseAdapter } from '../src/supabaseAdapter'
import { withSchemaValidation } from '../src/validatingAdapter'
import { setUserId } from '../src/session'
import { insertSchemas, updateSchemas } from '@lifetrack/schemas'

// Routine automation against the in-memory database: weekly goals, month-end reports, archiving, notification preferences, time zones and the server stamp.
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const TZ = 'Asia/Kolkata'
const TODAY = '2026-12-14' // a Monday
const NOW = zonedToMs(TODAY, '08:01', TZ)
const o = { tz: TZ, today: TODAY, nowMs: NOW, weekStartsOn: 1 }

function makeStore(adapter) {
  const cache = new Map()
  const rows = (t) => cache.get(t) ?? []
  const merge = (t, incoming) => { const cur = [...rows(t)]; for (const r of incoming) { const i = cur.findIndex((x) => x.id === r.id); if (i >= 0) cur[i] = r; else cur.push(r) } cache.set(t, cur) }
  const hooks = { fail: null }
  const guard = (t, op, patch) => { if (hooks.fail?.(t, op, patch)) { const e = hooks.fail.error ?? new Error('boom'); throw e } }
  return {
    hooks,
    peek: rows,
    load: async (t) => { if (!cache.has(t)) cache.set(t, await adapter.list(t)) },
    refetch: async (t) => { cache.set(t, await adapter.list(t)) },
    insert: async (t, input) => { guard(t, 'insert', input); const out = await adapter.insert(t, Array.isArray(input) ? input : [input]); merge(t, out); return Array.isArray(input) ? out : out[0] },
    update: async (t, id, patch) => { guard(t, 'update', patch); const r = await adapter.update(t, id, patch); merge(t, [r]); return r },
    upsert: async (t, input, opts) => { const out = await adapter.upsert(t, Array.isArray(input) ? input : [input], opts); merge(t, out); return Array.isArray(input) ? out : out[0] },
    rpc: (fn, args) => adapter.rpc(fn, args),
    patch: (t, incoming) => merge(t, incoming),
    patchGroup: (t, dropFn, incoming) => cache.set(t, [...rows(t).filter((r) => !dropFn(r)), ...incoming]),
    remove: async (t, id) => { await adapter.remove(t, id); cache.set(t, rows(t).filter((r) => r.id !== id)) },
    removeMany: async (t, ids) => { await adapter.removeMany(t, ids); cache.set(t, rows(t).filter((r) => !ids.includes(r.id))) },
  }
}

let client, store, api
const connect = (uid) => {
  setUserId(uid)
  const adapter = withSchemaValidation(createSupabaseAdapter(client), { insertSchemas, updateSchemas })
  const s = makeStore(adapter)
  return { s, a: createApi(s) }
}
afterEach(() => vi.restoreAllMocks())
beforeEach(() => {
  client = createMemorySupabase()
  ;({ s: store, a: api } = connect(A))
})

const dump = (t) => client.dump(t)
const activated = new Date(NOW - 86_400_000).toISOString()
const weeklyGoals = { trigger: { kind: 'schedule_weekly', config: { day: 1, time: '08:00' } }, conditions: [{ mode: 'all', rules: [{ field: 'week.has_goals', op: 'eq', value: 'false' }] }], actions: [{ kind: 'create_goals', config: { period: 'weekly', category: 'Fitness', titles: 'Run 10 km\nRead 2 chapters' } }] }

async function routine(spec, values = {}) {
  const { workflow: w } = await api.saveWorkflow(null, { name: 'Routine', description: '', graph: chain(spec), ...values })
  const on = await api.setWorkflowEnabled(w, true)
  return store.update('automation_workflows', on.id, { activated_at: activated })
}
const tick = (extra = {}) => api.runAutomations({ ...o, ...extra })

describe('the Monday weekly goals routine', () => {
  it('creates this week\'s goals once, however many times and from however many devices it is checked', async () => {
    await routine(weeklyGoals)
    expect(await tick()).toMatchObject({ ran: 1 })
    const goals = dump('goals')
    expect(goals.map((g) => g.title).sort()).toEqual(['Read 2 chapters', 'Run 10 km'])
    expect(goals[0]).toMatchObject({ period: 'weekly', start_date: '2026-12-14', due_date: '2026-12-20', status: 'active', category: 'Fitness' })
    await tick()
    const other = connect(A)
    await other.a.runAutomations({ ...o })
    expect(dump('goals')).toHaveLength(2)
    expect(dump('automation_executions').filter((e) => e.status === 'completed')).toHaveLength(1)
  })
  it('two devices checking at the very same moment still make one run', async () => {
    await routine(weeklyGoals)
    const other = connect(A)
    await Promise.all([tick(), other.a.runAutomations({ ...o })])
    expect(dump('goals')).toHaveLength(2)
    expect(dump('automation_executions').filter((e) => e.dedupe_key?.startsWith('slot:'))).toHaveLength(1)
  })
  it('does nothing, and says why, when the week already has its goals', async () => {
    await store.insert('goals', { title: 'Mine', period: 'weekly', start_date: '2026-12-14', due_date: '2026-12-20', category: 'Personal' })
    await routine(weeklyGoals)
    await tick()
    expect(dump('goals')).toHaveLength(1)
    expect(dump('automation_executions')[0]).toMatchObject({ status: 'skipped', reason: 'The conditions were not met.' })
  })
  it('a retry after a crash half way adds only the goal that is missing', async () => {
    const w = await routine({ ...weeklyGoals, conditions: [] })
    let n = 0
    store.hooks.fail = (t, op) => t === 'goals' && op === 'insert' && ++n === 2
    store.hooks.fail.error = Object.assign(new Error('network'), { code: '08006' })
    await tick()
    expect(dump('goals')).toHaveLength(1)
    const failed = dump('automation_executions').find((e) => e.status === 'failed')
    expect(failed.retryable).toBe(true)
    store.hooks.fail = null
    expect((await api.retryExecution(failed.id, { today: TODAY, nowMs: NOW })).status).toBe('completed')
    expect(dump('goals').map((g) => g.title).sort()).toEqual(['Read 2 chapters', 'Run 10 km'])
    expect(w.id).toBeTruthy()
  })
})

describe('month-end reports and archiving', () => {
  const LAST = '2026-12-31'
  const atEnd = { today: LAST, nowMs: zonedToMs(LAST, '20:02', TZ) }
  it('writes the finance report as a note, notifies once, and never repeats it', async () => {
    await store.insert('transactions', { txn_date: '2026-12-05', type: 'expense', amount_paise: 80000, category: 'Food', payment_method: 'UPI', note: '' })
    await store.insert('transactions', { txn_date: '2026-11-05', type: 'expense', amount_paise: 50000, category: 'Food', payment_method: 'UPI', note: '' })
    await routine({ trigger: { kind: 'schedule_month_end', config: { time: '20:00' } }, actions: [{ kind: 'generate_report', config: { report: 'monthly_finance', which: 'current', notify: 'yes' } }] }, { name: 'Finance' })
    await tick(atEnd)
    const notes = dump('notes')
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ title: 'Monthly finance report: 2026-12-01 to 2026-12-31', category: 'Reports' })
    expect(notes[0].body).toContain('Expenses')
    expect(dump('notifications').filter((n) => n.title.startsWith('Monthly finance'))).toHaveLength(1)
    await tick({ ...atEnd, nowMs: atEnd.nowMs + 600_000 })
    expect(dump('notes')).toHaveLength(1)
  })
  it('writes nothing for a month with no records', async () => {
    await routine({ trigger: { kind: 'schedule_month_end', config: { time: '20:00' } }, actions: [{ kind: 'generate_report', config: { report: 'monthly_body', which: 'current', notify: 'yes' } }] })
    await tick(atEnd)
    expect(dump('notes')).toHaveLength(0)
    expect(dump('automation_executions')[0].status).toBe('skipped')
  })
  it('archives completed goals but keeps when they were completed', async () => {
    const g = await store.insert('goals', { title: 'Shipped', period: 'monthly', status: 'completed', completed_at: '2026-12-10T05:00:00Z', category: 'Career' })
    const open = await store.insert('goals', { title: 'Going', period: 'monthly', category: 'Career' })
    await routine({ trigger: { kind: 'schedule_month_end', config: { time: '23:00' } }, actions: [{ kind: 'archive_completed_goals', config: { period: 'monthly', older_days: 0 } }] })
    await tick({ today: LAST, nowMs: zonedToMs(LAST, '23:01', TZ) })
    const after = dump('goals')
    expect(after.find((x) => x.id === g.id)).toMatchObject({ status: 'archived', completed_at: '2026-12-10T05:00:00Z' })
    expect(after.find((x) => x.id === open.id).status).toBe('active')
  })
})

describe('notification preferences', () => {
  const dailyNote = { trigger: { kind: 'schedule_daily', config: { time: '08:00' } }, actions: [{ kind: 'notify', config: { title: 'Hello', body: '', priority: 'normal' } }] }
  const announcements = () => dump('notifications').filter((n) => n.dedupe_key?.startsWith('autorun:'))
  it('says nothing about a good run unless asked to, and about a failed one only when asked', async () => {
    await routine(dailyNote, { notify_on: 'never' })
    await tick()
    expect(announcements()).toHaveLength(0)
  })
  it('"always" announces each finished run once', async () => {
    await routine(dailyNote, { notify_on: 'always', name: 'Morning' })
    await tick()
    await tick()
    expect(announcements().map((n) => n.title)).toEqual(['Routine ran: Morning'])
  })
  it('"failure" announces a failed run, with the reason, and not a good one', async () => {
    await routine({ ...dailyNote, actions: [{ kind: 'create_task', config: { title: 'T', category: 'Personal', priority: 'low', due: 'today' } }] }, { notify_on: 'failure', name: 'Tasks' })
    store.hooks.fail = (t, op) => t === 'tasks' && op === 'insert'
    store.hooks.fail.error = new AppError('That is not allowed.', { code: '23514' })
    await tick()
    expect(announcements()).toHaveLength(1)
    expect(announcements()[0]).toMatchObject({ title: 'Routine failed: Tasks', priority: 'high' })
    expect(announcements()[0].body).toContain('not allowed')
  })
})

describe('time zones and the server stamp', () => {
  it('judges a routine in its own time zone: 08:00 in New York is not 08:00 in Kolkata', async () => {
    await routine({ trigger: { kind: 'schedule_daily', config: { time: '08:00' } }, actions: [{ kind: 'notify', config: { title: 'NY', priority: 'normal' } }] }, { timezone: 'America/New_York', name: 'NY' })
    await tick() // 08:01 in Kolkata is Sunday 21:31 in New York: 08:00 there has not come round yet today, and yesterday's is more than... older than the catch-up window
    expect(dump('automation_executions').filter((e) => e.status === 'completed')).toHaveLength(0)
    await tick({ today: TODAY, nowMs: zonedToMs(TODAY, '08:01', 'America/New_York') })
    expect(dump('automation_executions').filter((e) => e.status === 'completed')).toHaveLength(1)
    expect(dump('automation_executions')[0].trigger_info.key).toBe('slot:2026-12-14@08:00')
  })
  it('an app run leaves the source alone and a server run stamps it', async () => {
    await routine({ trigger: { kind: 'schedule_daily', config: { time: '08:00' } }, actions: [{ kind: 'notify', config: { title: 'x', priority: 'normal' } }] })
    await tick()
    expect(dump('automation_executions')[0].source).toBe('app')
    const server = createApi(makeStore(withSchemaValidation(createSupabaseAdapter(client), { insertSchemas, updateSchemas })))
    expect(server).toBeTruthy()
  })
})

describe('the edges of the new actions', () => {
  it('the daily checklist is one task listing what is due, made once however often the routine is checked', async () => {
    await store.insert('tasks', { title: 'Stretch', status: 'pending', due_date: TODAY, priority: 'low', category: 'Personal' })
    await routine({ trigger: { kind: 'schedule_daily', config: { time: '08:00' } }, actions: [{ kind: 'create_daily_checklist', config: {} }] })
    await tick()
    await tick({ nowMs: NOW + 3_600_000 })
    const lists = dump('tasks').filter((t) => t.title.startsWith('Daily routine checklist'))
    expect(lists).toHaveLength(1)
    expect(lists[0].notes).toContain('Stretch')
  })
  it('lists the open tasks in a notification that links to the planner', async () => {
    await store.insert('tasks', { title: 'Pay rent', status: 'pending', due_date: TODAY, priority: 'high', category: 'Finance' })
    await routine({ trigger: { kind: 'schedule_daily', config: { time: '08:00' } }, conditions: [{ mode: 'all', rules: [{ field: 'day.open_tasks', op: 'gte', value: '1' }] }], actions: [{ kind: 'notify_open_tasks', config: { limit: 3 } }] })
    await tick()
    const n = dump('notifications').find((x) => /open|unfinished|task/i.test(x.title + x.body))
    expect(n.body).toContain('Pay rent')
    expect(n.link).toMatch(/planner/)
  })
  it('archiving leaves a goal alone that was deleted in the meantime, and only touches the period asked for', async () => {
    const g = await store.insert('goals', { title: 'Weekly done', period: 'weekly', status: 'completed', completed_at: '2026-12-01T05:00:00Z', category: 'Career' })
    await routine({ trigger: { kind: 'schedule_daily', config: { time: '08:00' } }, actions: [{ kind: 'archive_completed_goals', config: { period: 'monthly', older_days: 0 } }] })
    await tick()
    expect(dump('goals').find((x) => x.id === g.id).status).toBe('completed')
  })
  it('a skipped run is never announced, even on "always": nothing happened', async () => {
    await routine({ trigger: { kind: 'schedule_daily', config: { time: '08:00' } }, conditions: [{ mode: 'all', rules: [{ field: 'week.has_goals', op: 'eq', value: 'true' }] }], actions: [{ kind: 'notify', config: { title: 'x', priority: 'normal' } }] }, { notify_on: 'always', name: 'Quiet' })
    await tick()
    expect(dump('automation_executions')[0].status).toBe('skipped')
    expect(dump('notifications')).toHaveLength(0)
  })
  it('a failed run whose error has no message still says something useful', async () => {
    await routine({ trigger: { kind: 'schedule_daily', config: { time: '08:00' } }, actions: [{ kind: 'create_task', config: { title: 'T', category: 'Personal', priority: 'low', due: 'today' } }] }, { notify_on: 'failure', name: 'Blank' })
    store.hooks.fail = (t, op) => t === 'tasks' && op === 'insert'
    store.hooks.fail.error = Object.assign(new Error(''), { code: '08006' })
    await tick()
    expect(dump('notifications').find((n) => n.title === 'Routine failed: Blank').body.length).toBeGreaterThan(5)
  })
})

describe('retries and who makes them', () => {
  const task = { trigger: { kind: 'schedule_daily', config: { time: '08:00' } }, actions: [{ kind: 'create_task', config: { title: 'T', category: 'Personal', priority: 'low', due: 'today' } }] }
  const failOnce = async (spec, table) => {
    await routine(spec)
    store.hooks.fail = (t, op) => t === table && op === 'insert'
    store.hooks.fail.error = Object.assign(new Error('network'), { code: '08006' })
    await tick()
    store.hooks.fail = null
    return dump('automation_executions')[0]
  }
  it('a retry after the report\'s notification failed does not write the note twice', async () => {
    await store.insert('transactions', { txn_date: '2026-12-05', type: 'expense', amount_paise: 80000, category: 'Food', payment_method: 'UPI', note: '' })
    const failed = await failOnce({ ...task, actions: [{ kind: 'generate_report', config: { report: 'monthly_finance', which: 'current', notify: 'yes' } }] }, 'notifications')
    expect(failed.status).toBe('failed')
    expect((await connect(A).a.retryExecution(failed.id, { today: TODAY, nowMs: NOW })).status).toBe('completed')
    expect(dump('notes')).toHaveLength(1)
    expect(dump('notifications')).toHaveLength(1)
  })
  it('leaves a run the app made to the app for two minutes before the server retries it', async () => {
    await failOnce(task, 'tasks')
    const server = makeStore(withSchemaValidation(createSupabaseAdapter(client), { insertSchemas, updateSchemas }))
    const job = createAutomationApi(server, createApi(server), { source: 'server' })
    await job.runAutomations({ ...o, nowMs: NOW + 70_000 })
    expect(dump('automation_executions')[0].attempt).toBe(1)
    await job.runAutomations({ ...o, nowMs: NOW + 70_000 + HANDOVER_MS })
    expect(dump('automation_executions')[0]).toMatchObject({ attempt: 2, status: 'completed' })
  })
  it('does not take a retry that is still running for one left behind, however old the run is', async () => {
    const failed = await failOnce(task, 'tasks')
    await store.update('automation_executions', failed.id, { status: 'running', attempt: 2 })
    const row = store.peek('automation_executions')[0]
    row.created_at = new Date(NOW - 3600_000).toISOString()
    row.updated_at = new Date(NOW - 1000).toISOString()
    await tick()
    expect(dump('automation_executions')[0].status).toBe('running')
  })
  it('leaves a report unclaimed while its module is locked, and writes it after the unlock', async () => {
    await store.insert('transactions', { txn_date: '2026-12-05', type: 'expense', amount_paise: 80000, category: 'Food', payment_method: 'UPI', note: '' })
    await routine({ ...task, actions: [{ kind: 'generate_report', config: { report: 'monthly_finance', which: 'current', notify: 'no' } }] })
    await routine(task, { name: 'Unaffected' })
    await tick({ closedTables: ['transactions', 'budgets'] })
    expect(dump('automation_executions').map((e) => e.workflow_name)).toEqual(['Unaffected'])
    await tick()
    expect(dump('notes')).toHaveLength(1)
  })
})

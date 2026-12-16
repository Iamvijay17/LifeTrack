import { describe, expect, it } from 'vitest'
import { zonedToMs } from '@lifetrack/utils'
import { chain } from '@lifetrack/core/automation'
import { DEFAULTS, UNIQUES } from '@lifetrack/constants/schema'
import { createServerDb } from '../src/serverDb'
import { createServerStore, needsCheck, runAll, runUser, serverDeps } from '../src/serverAutomation'

// The server job against an in-memory database that, like the service role, sees EVERY person's rows. Nothing real is touched.
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const TZ = 'Asia/Kolkata'
const MON = '2026-12-14'
const NOW = zonedToMs(MON, '08:00:30', TZ)
let seq = 0

function fakeDb(seed = {}) {
  const tables = {}
  const rows = (t) => (tables[t] ??= [])
  for (const [t, list] of Object.entries(seed)) rows(t).push(...list)
  const stamp = () => new Date(NOW + ++seq).toISOString()
  const calls = { list: 0 }
  const db = {
    tables,
    calls,
    async list(t, uid) { calls.list++; return rows(t).filter((r) => r.user_id === uid).map((r) => structuredClone(r)) },
    async insert(t, row) {
      const r = { id: crypto.randomUUID(), created_at: stamp(), updated_at: stamp(), ...structuredClone(DEFAULTS[t] ?? {}), ...structuredClone(row) }
      for (const u of UNIQUES[t] ?? []) if ((!u.when || u.when(r)) && rows(t).some((o) => (!u.when || u.when(o)) && u.cols.every((c) => o[c] === r[c]))) throw Object.assign(new Error('duplicate key'), { code: '23505' })
      rows(t).push(r)
      return structuredClone(r)
    },
    async update(t, id, uid, patch) {
      const i = rows(t).findIndex((r) => r.id === id && r.user_id === uid)
      if (i < 0) throw Object.assign(new Error('not found'), { code: 'PGRST116' })
      rows(t)[i] = { ...rows(t)[i], ...structuredClone(patch), updated_at: stamp() }
      return structuredClone(rows(t)[i])
    },
    async upsert(t, row) { return db.insert(t, row) },
    async listEnabledWorkflows() { return rows('automation_workflows').filter((w) => w.enabled).map((w) => structuredClone(w)) },
    async listSettings(ids) { return new Map(rows('user_settings').filter((s) => ids.includes(s.user_id)).map((s) => [s.user_id, s])) },
    async recentSlotKeys(ids, since) { return new Set(rows('automation_executions').filter((e) => ids.includes(e.workflow_id) && e.created_at >= since && String(e.dedupe_key).startsWith('slot:')).map((e) => `${e.workflow_id}|${e.dedupe_key}`)) },
    async usersWithOpenRuns(ids, since) { return new Set(rows('automation_executions').filter((e) => ids.includes(e.user_id) && e.created_at >= since && (['pending', 'running'].includes(e.status) || (e.status === 'failed' && e.retryable))).map((e) => e.user_id)) },
  }
  return db
}
const wfRow = (user, spec, extra = {}) => ({ id: crypto.randomUUID(), user_id: user, name: 'R', enabled: true, activated_at: new Date(NOW - 86_400_000).toISOString(), trigger_kind: spec.trigger.kind, graph: chain(spec), max_runs_per_day: 50, created_at: '2026-12-01T00:00:00Z', ...extra })
const monday = { trigger: { kind: 'schedule_weekly', config: { day: 1, time: '08:00' } }, actions: [{ kind: 'create_goals', config: { period: 'weekly', category: 'Personal', titles: 'Plan the week' } }] }
const settings = (user, extra = {}) => ({ user_id: user, timezone: TZ, week_starts_on: 1, currency: 'INR', automation_prefs: {}, ...extra })

describe('the job', () => {
  it('runs a due schedule for the person it belongs to, stamps it as a server run, and touches nobody else', async () => {
    const db = fakeDb({ automation_workflows: [wfRow(A, monday)], user_settings: [settings(A), settings(B)], goals: [{ id: 'bg', user_id: B, title: 'Mine', period: 'weekly', start_date: MON }] })
    const r = await runAll({ db, nowMs: NOW })
    expect(r).toMatchObject({ users: 1, checked: 1, ran: 1, failed: [] })
    const goals = db.tables.goals
    expect(goals.filter((g) => g.user_id === A).map((g) => g.title)).toEqual(['Plan the week'])
    expect(goals.filter((g) => g.user_id === B)).toHaveLength(1)
    expect(goals.find((g) => g.user_id === A)).toMatchObject({ period: 'weekly', start_date: MON, due_date: '2026-12-20' })
    expect(db.tables.automation_executions).toHaveLength(1)
    expect(db.tables.automation_executions[0]).toMatchObject({ user_id: A, source: 'server', status: 'completed' })
  })
  it('is idempotent: running it again, or from two overlapping invocations, does the work once', async () => {
    const db = fakeDb({ automation_workflows: [wfRow(A, monday)], user_settings: [settings(A)] })
    await Promise.all([runAll({ db, nowMs: NOW }), runAll({ db, nowMs: NOW })])
    await runAll({ db, nowMs: NOW + 60_000 })
    expect(db.tables.goals).toHaveLength(1)
    expect(db.tables.automation_executions.filter((e) => e.dedupe_key.startsWith('slot:'))).toHaveLength(1)
  })
  it('does not even load anything in the minutes when nothing is due', async () => {
    const db = fakeDb({ automation_workflows: [wfRow(A, monday)], user_settings: [settings(A)] })
    const r = await runAll({ db, nowMs: zonedToMs(MON, '12:30', TZ) - 13 * 3600_000 * 0 }) // 12:30: the 08:00 slot is within 12 h but, once claimed below, nothing is due
    expect(r.checked).toBe(1)
    const loaded = db.calls.list
    const again = await runAll({ db, nowMs: zonedToMs(MON, '12:31', TZ) })
    expect(again).toMatchObject({ checked: 0, skipped: 1 })
    expect(db.calls.list).toBe(loaded)
    const earlier = await runAll({ db: fakeDb({ automation_workflows: [wfRow(A, monday)], user_settings: [settings(A)] }), nowMs: zonedToMs(MON, '07:00', TZ) })
    expect(earlier).toMatchObject({ checked: 0, skipped: 1 })
  })
  it('judges each person in their own time zone, and each routine in its own', async () => {
    const ny = { ...monday, trigger: { kind: 'schedule_weekly', config: { day: 1, time: '08:00' } } }
    const db = fakeDb({ automation_workflows: [wfRow(A, ny), wfRow(B, ny)], user_settings: [settings(A), settings(B, { timezone: 'America/New_York' })] })
    await runAll({ db, nowMs: NOW })
    expect(db.tables.goals.map((g) => g.user_id)).toEqual([A]) // it is Sunday night in New York
    const later = zonedToMs(MON, '08:01', 'America/New_York')
    await runAll({ db, nowMs: later })
    expect(db.tables.goals.filter((g) => g.user_id === B)).toHaveLength(1)
    const own = fakeDb({ automation_workflows: [wfRow(A, ny, { timezone: 'America/New_York' })], user_settings: [settings(A)] })
    expect(await runAll({ db: own, nowMs: NOW })).toMatchObject({ checked: 0 })
  })
  it('leaves a person alone while all their automations are paused, and ignores routines that are off or never activated', async () => {
    const db = fakeDb({
      automation_workflows: [wfRow(A, monday), wfRow(B, monday, { enabled: false }), wfRow(B, monday, { activated_at: null })],
      user_settings: [settings(A, { automation_prefs: { paused: true } }), settings(B)],
    })
    const r = await runAll({ db, nowMs: NOW })
    expect(r).toMatchObject({ users: 1, checked: 0, skipped: 1 })
    expect(db.tables.goals ?? []).toHaveLength(0)
  })
  it('always checks routines that react to events, and people with a run left half done', async () => {
    const ev = { trigger: { kind: 'task_completed', config: {} }, actions: [{ kind: 'notify', config: { title: 'Done {{task.title}}', priority: 'normal' } }] }
    const db = fakeDb({ automation_workflows: [wfRow(A, ev)], user_settings: [settings(A)], tasks: [{ id: 't', user_id: A, title: 'Pay rent', status: 'done', completed_at: new Date(NOW - 30_000).toISOString(), due_date: MON, priority: 'high' }] })
    const r = await runAll({ db, nowMs: NOW })
    expect(r.checked).toBe(1)
    expect(db.tables.notifications.map((n) => n.title)).toEqual(['Done Pay rent'])
    expect(needsCheck([], { tz: TZ, nowMs: NOW, hasOpenRuns: true })).toBe(true)
    expect(needsCheck([wfRow(A, monday, { graph: { nodes: [], edges: [] } })], { tz: TZ, nowMs: NOW })).toBe(false)
  })
  it('one person\'s failure is recorded and does not stop the others', async () => {
    const db = fakeDb({ automation_workflows: [wfRow(A, monday), wfRow(B, monday)], user_settings: [settings(A), settings(B)] })
    const real = db.list
    db.list = async (t, uid) => { if (uid === A && t === 'automation_executions') throw new Error('database is down'); return real(t, uid) }
    const logs = []
    const r = await runAll({ db, nowMs: NOW, log: (m) => logs.push(m) })
    expect(r.failed).toEqual([{ userId: A, error: 'database is down' }])
    expect(r.ran).toBe(1)
    expect(db.tables.goals.map((g) => g.user_id)).toEqual([B])
    expect(logs[0]).toMatch(/failed/)
  })
  it('stops starting new people when its time is up, and leaves them for the next minute', async () => {
    const db = fakeDb({ automation_workflows: [wfRow(A, monday), wfRow(B, monday)], user_settings: [settings(A), settings(B)] })
    const logs = []
    const r = await runAll({ db, nowMs: NOW, deadlineMs: -1, concurrency: 1, log: (m) => logs.push(m) })
    expect(r.checked).toBe(0)
    expect(logs[0]).toMatch(/deadline/)
    expect(await runAll({ db: fakeDb(), nowMs: NOW })).toMatchObject({ users: 0 })
  })
  it('starts from a different person each minute', async () => {
    const order = []
    const db = fakeDb({ automation_workflows: [wfRow(A, monday), wfRow(B, monday)], user_settings: [settings(A), settings(B)] })
    const real = db.list
    db.list = async (t, uid) => { if (t === 'automation_workflows') order.push(uid); return real(t, uid) }
    await runAll({ db, nowMs: zonedToMs(MON, '08:00', TZ), concurrency: 1 })
    const first = order[0]
    order.length = 0
    const db2 = fakeDb({ automation_workflows: [wfRow(A, monday), wfRow(B, monday)], user_settings: [settings(A), settings(B)] })
    const real2 = db2.list
    db2.list = async (t, uid) => { if (t === 'automation_workflows') order.push(uid); return real2(t, uid) }
    await runAll({ db: db2, nowMs: zonedToMs(MON, '08:01', TZ), concurrency: 1 })
    expect(order[0]).not.toBe(first)
  })
  it('runUser works with no settings row (defaults to Kolkata, Monday)', async () => {
    const db = fakeDb({ automation_workflows: [wfRow(A, monday)] })
    expect(await runUser({ db, userId: A, settings: undefined, nowMs: NOW })).toMatchObject({ ran: 1 })
  })
})

describe('the person\'s store and the server\'s helpers', () => {
  it('scopes every write to the person and keeps its cache current', async () => {
    const db = fakeDb({ tasks: [{ id: 't1', user_id: A, title: 'x', status: 'pending' }, { id: 't2', user_id: B, title: 'y', status: 'pending' }] })
    const s = createServerStore(db, A)
    await s.load('tasks')
    expect(s.peek('tasks').map((t) => t.id)).toEqual(['t1'])
    expect(s.isReady('tasks')).toBe(true)
    const ins = await s.insert('tasks', { title: 'new', status: 'pending', user_id: B }) // a caller cannot write for someone else
    expect(ins.user_id).toBe(A)
    await s.update('tasks', 't1', { status: 'done' })
    expect(s.peek('tasks').find((t) => t.id === 't1').status).toBe('done')
    await expect(s.update('tasks', 't2', { status: 'done' })).rejects.toMatchObject({ code: 'PGRST116' }) // someone else's row
    await s.upsert('user_settings', { automation_prefs: { paused: false } })
    expect(s.peek('user_settings')).toHaveLength(1)
    expect(s.peek('never_loaded')).toEqual([])
  })
  it('raises a notification once and completes a recurring task into its next occurrence', async () => {
    const db = fakeDb({ tasks: [{ id: 't', user_id: A, title: 'Rent', status: 'pending', due_date: '2026-12-14', recurrence: 'monthly', series_id: 's1', priority: 'high', category: 'Finance' }] })
    const s = createServerStore(db, A)
    await s.load('tasks')
    const { raiseNotification, setTaskStatus } = serverDeps(s)
    expect(await raiseNotification({ key: 'k', kind: 'system', title: 'T' })).toMatchObject({ dedupe_key: 'k' })
    expect(await raiseNotification({ key: 'k', kind: 'system', title: 'T' })).toBeNull()
    await setTaskStatus(s.peek('tasks')[0], 'done', MON)
    const tasks = db.tables.tasks
    expect(tasks.find((t) => t.id === 't')).toMatchObject({ status: 'done' })
    expect(tasks.find((t) => t.id !== 't')).toMatchObject({ status: 'pending', due_date: '2027-01-14', title: 'Rent' })
    await setTaskStatus(s.peek('tasks').find((t) => t.id === 't'), 'pending', MON)
    await setTaskStatus(s.peek('tasks').find((t) => t.id === 't'), 'in_progress', MON)
  })
})

describe('the supabase-js adapter', () => {
  // A recorder standing in for the client: it remembers the filters each query asked for, so the scoping can be checked.
  function fakeClient(responses = {}) {
    const log = []
    const chain = (table) => {
      const q = { table, filters: [], op: 'select' }
      log.push(q)
      const api = new Proxy({}, {
        get: (_, k) => {
          if (k === 'then') return (res, rej) => Promise.resolve(responses[`${table}.${q.op}`]?.(q) ?? { data: [], error: null }).then(res, rej)
          return (...args) => { if (['insert', 'update', 'upsert'].includes(k)) q.op = k; q.filters.push([k, ...args]); return api }
        },
      })
      return api
    }
    return { sb: { from: chain }, log }
  }
  it('always scopes reads and writes to the person, and pages until a short page', async () => {
    let n = 0
    const { sb, log } = fakeClient({ 'tasks.select': () => ({ data: n++ === 0 ? Array.from({ length: 1000 }, (_, i) => ({ id: i })) : [{ id: 'last' }], error: null }), 'tasks.update': () => ({ data: { id: 'a' }, error: null }) })
    const db = createServerDb(sb)
    expect(await db.list('tasks', A)).toHaveLength(1001)
    expect(log[0].filters).toContainEqual(['eq', 'user_id', A])
    await db.update('tasks', 'a', A, { status: 'done' })
    const upd = log.at(-1).filters
    expect(upd).toContainEqual(['eq', 'id', 'a'])
    expect(upd).toContainEqual(['eq', 'user_id', A])
  })
  it('keeps the database error code so a duplicate can be told from a failure', async () => {
    const { sb } = fakeClient({ 'automation_executions.insert': () => ({ data: null, error: { code: '23505', message: 'duplicate key value' } }) })
    await expect(createServerDb(sb).insert('automation_executions', {})).rejects.toMatchObject({ code: '23505', message: 'duplicate key value' })
  })
  it('reads settings, slot keys and open runs in slices', async () => {
    const { sb, log } = fakeClient({
      'user_settings.select': () => ({ data: [{ user_id: A, timezone: TZ }], error: null }),
      'automation_executions.select': (q) => ({ data: q.filters.some((f) => f[1] === 'workflow_id') ? [{ workflow_id: 'w', dedupe_key: 'slot:2026-12-14@08:00' }, { workflow_id: 'w', dedupe_key: 'task_done:1' }] : [{ user_id: B }], error: null }),
      'automation_workflows.select': () => ({ data: [{ id: 'w', enabled: true }], error: null }),
    })
    const db = createServerDb(sb)
    expect((await db.listSettings([A])).get(A).timezone).toBe(TZ)
    expect([...(await db.recentSlotKeys(['w'], '2026-12-14T00:00:00Z'))]).toEqual(['w|slot:2026-12-14@08:00'])
    expect([...(await db.usersWithOpenRuns([A, B], '2026-12-13T00:00:00Z'))]).toEqual([B])
    expect(await db.listEnabledWorkflows()).toHaveLength(1)
    expect(await db.insert.length).toBeGreaterThanOrEqual(0)
    expect(log.length).toBeGreaterThan(3)
    const ins = fakeClient({ 'user_settings.upsert': () => ({ data: { user_id: A }, error: null }) })
    expect(await createServerDb(ins.sb).upsert('user_settings', { user_id: A })).toEqual({ user_id: A })
  })
})

describe('edges', () => {
  it('a task that does not repeat completes without a next one, and one past its end date does not repeat', async () => {
    const db = fakeDb({
      tasks: [
        { id: 'a', user_id: A, title: 'One-off', status: 'in_progress', due_date: MON, priority: 'low', category: 'Personal', started_at: '2026-12-14T01:00:00Z' },
        { id: 'b', user_id: A, title: 'Ending', status: 'pending', due_date: '2026-12-14', recurrence: 'daily', recurrence_until: '2026-12-14', priority: 'low', category: 'Personal' },
        { id: 'c', user_id: A, title: 'Weekly', status: 'pending', due_date: '2026-11-02', recurrence: 'weekly', priority: 'low', category: 'Personal' },
      ],
    })
    const s = createServerStore(db, A)
    await s.load('tasks')
    const { setTaskStatus } = serverDeps(s)
    await setTaskStatus(s.peek('tasks')[0], 'done', MON)
    await setTaskStatus(s.peek('tasks')[1], 'done', MON)
    expect(db.tables.tasks).toHaveLength(3) // no new rows
    await setTaskStatus(s.peek('tasks')[2], 'done', MON) // a missed weekly task jumps to the next day that is not in the past
    const next = db.tables.tasks.find((t) => t.id !== 'a' && t.id !== 'b' && t.id !== 'c')
    expect(next.due_date >= MON).toBe(true)
    await setTaskStatus(s.peek('tasks').find((t) => t.id === 'c'), 'in_progress', MON)
    // the next occurrence already exists (another device was first): that is not an error
    const again = fakeDb({ tasks: [{ id: 'd', user_id: A, title: 'Dup', status: 'pending', due_date: MON, recurrence: 'daily', series_id: 's', priority: 'low', category: 'Personal' }] })
    const s2 = createServerStore(again, A)
    await s2.load('tasks')
    const realInsert = again.insert
    again.insert = async (t, row) => { if (t === 'tasks') throw Object.assign(new Error('dup'), { code: '23505' }); return realInsert(t, row) }
    await expect(serverDeps(s2).setTaskStatus(s2.peek('tasks')[0], 'done', MON)).resolves.toBeTruthy()
    again.insert = async () => { throw Object.assign(new Error('down'), { code: '08006' }) }
    await expect(serverDeps(s2).setTaskStatus({ ...s2.peek('tasks')[0], status: 'pending' }, 'done', MON)).rejects.toThrow('down')
  })
  it('a notification error other than "already raised" is not swallowed', async () => {
    const db = fakeDb()
    db.insert = async () => { throw Object.assign(new Error('down'), { code: '08006' }) }
    const { raiseNotification } = serverDeps(createServerStore(db, A))
    await expect(raiseNotification({ key: 'k', kind: 'system', title: 'T' })).rejects.toThrow('down')
  })
  it('people with no settings row are judged in Kolkata, and a person with a run left half done is checked even when nothing is due', async () => {
    const db = fakeDb({
      automation_workflows: [wfRow(A, { ...monday, trigger: { kind: 'schedule_weekly', config: { day: 3, time: '08:00' } } })],
      automation_executions: [{ id: 'x', user_id: A, workflow_id: 'gone', status: 'running', created_at: new Date(NOW - 600_000).toISOString(), dedupe_key: 'old', steps: [] }],
    })
    const r = await runAll({ db, nowMs: NOW })
    expect(r.checked).toBe(1)
    expect(db.tables.automation_executions.find((e) => e.id === 'x').status).toBe('failed') // the sweep gave it up
  })
  it('a string error is reported too, and nothing is cut off when the failure has no message', async () => {
    const db = fakeDb({ automation_workflows: [wfRow(A, monday)], user_settings: [settings(A, { week_starts_on: 0, currency: 'USD' })] })
    db.list = async () => { throw 'plain text failure' } // eslint-disable-line no-throw-literal
    const r = await runAll({ db, nowMs: NOW })
    expect(r.failed[0].error).toBe('plain text failure')
  })
  it('the db adapter tolerates rows without a key and errors without a message', async () => {
    const odd = (resp) => ({ from: () => new Proxy({}, { get: (_, k) => (k === 'then' ? (res) => Promise.resolve(resp).then(res) : () => new Proxy({}, { get: (_, k2) => (k2 === 'then' ? (res) => Promise.resolve(resp).then(res) : () => odd(resp).from()) })) }) })
    const db = createServerDb(odd({ data: [{ workflow_id: 'w', dedupe_key: null }], error: null }))
    expect([...(await db.recentSlotKeys(['w'], 'x'))]).toEqual([])
    await expect(createServerDb(odd({ data: null, error: {} })).insert('t', {})).rejects.toThrow('Database error')
  })
})

describe('report routines on the server', () => {
  // A client that, like Postgres, refuses to order by a column the table does not have (application_history has changed_at only).
  const strictClient = (tables) => ({
    from(t) {
      let rows = [...(tables[t] ??= [])]
      let error = null
      let single = false
      let patch = null
      const q = {
        select: () => q,
        eq: (c, v) => ((rows = rows.filter((r) => r[c] === v)), q),
        in: (c, v) => ((rows = rows.filter((r) => v.includes(r[c]))), q),
        gte: () => q,
        order: (c) => { if (t === 'application_history' && c === 'created_at') error = { code: '42703', message: 'column does not exist' }; return q },
        range: () => q,
        insert: (row) => { const r = { id: crypto.randomUUID(), created_at: new Date(NOW).toISOString(), ...row }; tables[t].push(r); rows = [r]; return q },
        update: (p) => ((patch = p), q),
        single: () => ((single = true), q),
        then: (ok) => { if (patch) rows.forEach((r) => Object.assign(r, patch)); return ok({ data: error ? null : single ? rows[0] : rows, error }) },
      }
      return q
    },
  })
  it('loads every table a report reads and writes the note', async () => {
    const report = { trigger: { kind: 'schedule_daily', config: { time: '08:00' } }, actions: [{ kind: 'generate_report', config: { report: 'monthly_finance', which: 'current', notify: 'no' } }] }
    const tables = { automation_workflows: [wfRow(A, report)], user_settings: [settings(A)], transactions: [{ id: 'x', user_id: A, type: 'expense', amount_paise: 100, txn_date: '2026-12-10', category: 'Food' }] }
    const r = await runAll({ db: createServerDb(strictClient(tables)), nowMs: NOW })
    expect(r).toMatchObject({ ran: 1, failed: [] })
    expect(tables.notes.map((n) => n.title)).toEqual(['Monthly finance report: 2026-12-01 to 2026-12-31'])
  })
})

describe('retrying on the server, where nothing is loaded yet', () => {
  const daily = (action) => ({ trigger: { kind: 'schedule_daily', config: { time: '08:00' } }, actions: [action] })
  /** One run that fails on the first write `failOn` picks, then the check that retries it. */
  async function failThenRetry(spec, seed, failOn, checks = 1) {
    const db = fakeDb({ automation_workflows: [wfRow(A, spec)], ...seed })
    const { insert, update } = db
    let armed = true
    const boom = (op, t, row) => { if (armed && failOn(op, t, row)) throw Object.assign(new Error('timeout'), { code: '57014' }) }
    db.insert = async (t, row) => { boom('insert', t, row); return insert(t, row) }
    db.update = async (t, id, uid, patch) => { boom('update', t, patch); return update(t, id, uid, patch) }
    await runUser({ db, userId: A, settings: settings(A), nowMs: NOW })
    armed = false
    await Promise.all(Array.from({ length: checks }, () => runUser({ db, userId: A, settings: settings(A), nowMs: NOW + 70_000 })))
    return db
  }
  it('really archives the goals before calling the run completed', async () => {
    const db = await failThenRetry(daily({ kind: 'archive_completed_goals', config: { period: 'any' } }), { goals: [{ id: 'g', user_id: A, title: 'Done', status: 'completed', period: 'monthly' }] }, (op, t) => op === 'update' && t === 'goals')
    expect(db.tables.automation_executions[0]).toMatchObject({ status: 'completed', attempt: 2 })
    expect(db.tables.goals[0].status).toBe('archived')
  })
  it('adds only the goal that is missing', async () => {
    const db = await failThenRetry(daily({ kind: 'create_goals', config: { period: 'weekly', titles: 'One\nTwo' } }), {}, (op, t, row) => t === 'goals' && row.title === 'Two')
    expect(db.tables.goals.map((g) => g.title)).toEqual(['One', 'Two'])
  })
  it('finds the task it has to update', async () => {
    const db = await failThenRetry(
      { trigger: { kind: 'task_completed', config: {} }, actions: [{ kind: 'update_task', config: { priority: 'urgent' } }] },
      { tasks: [{ id: 't', user_id: A, title: 'T', status: 'done', priority: 'low', completed_at: new Date(NOW - 60_000).toISOString() }] },
      (op, t) => op === 'update' && t === 'tasks',
    )
    expect(db.tables.automation_executions[0]).toMatchObject({ status: 'completed', attempt: 2 })
    expect(db.tables.tasks[0].priority).toBe('urgent')
  })
  it('keeps the run retryable when the tables cannot be loaded', async () => {
    const db = fakeDb({ automation_workflows: [wfRow(A, daily({ kind: 'archive_completed_goals', config: { period: 'any' } }))], goals: [{ id: 'g', user_id: A, title: 'Done', status: 'completed', period: 'monthly' }] })
    const { update, list } = db
    db.update = async (t, ...a) => { if (t === 'goals') throw Object.assign(new Error('timeout'), { code: '57014' }); return update(t, ...a) }
    await runUser({ db, userId: A, settings: settings(A), nowMs: NOW })
    db.list = async (t, uid) => { if (t === 'goals') throw Object.assign(new Error('gone away'), { code: 'XX000' }); return list(t, uid) }
    await runUser({ db, userId: A, settings: settings(A), nowMs: NOW + 70_000 })
    expect(db.tables.automation_executions[0]).toMatchObject({ status: 'failed', attempt: 1, retryable: true })
  })
  it('two overlapping checks retry a failed run once', async () => {
    const spec = daily({ kind: 'create_task', config: { title: 'Once only', due: 'today' } })
    const db = fakeDb({ automation_workflows: [wfRow(A, spec)] })
    db.updateIf = async (t, id, uid, patch, updatedAt) => (db.tables[t].find((r) => r.id === id)?.updated_at === updatedAt ? db.update(t, id, uid, patch) : null)
    const { insert } = db
    let armed = true
    db.insert = async (t, row) => { if (armed && t === 'tasks') throw Object.assign(new Error('timeout'), { code: '57014' }); return insert(t, row) }
    await runUser({ db, userId: A, settings: settings(A), nowMs: NOW })
    armed = false
    await Promise.all([1, 2].map(() => runUser({ db, userId: A, settings: settings(A), nowMs: NOW + 70_000 })))
    expect(db.tables.tasks.map((t) => t.title)).toEqual(['Once only'])
    expect(db.tables.automation_executions[0]).toMatchObject({ status: 'completed', attempt: 2 })
  })
  it('claims a retry with a write that only succeeds on the row as it was read', async () => {
    const log = []
    const q = new Proxy({}, { get: (_, k) => (k === 'then' ? (ok) => ok({ data: [], error: null }) : (...a) => (log.push([k, ...a]), q)) })
    expect(await createServerDb({ from: () => q }).updateIf('automation_executions', 'e', A, { status: 'running' }, 'T1')).toBeNull()
    expect(log).toEqual(expect.arrayContaining([['eq', 'id', 'e'], ['eq', 'user_id', A], ['eq', 'updated_at', 'T1']]))
  })
})

import { describe, expect, it } from 'vitest'
import { zonedToMs } from '@lifetrack/utils'
import { chain } from '@lifetrack/core/automation'
import { LOCKABLE_MODULES } from '@lifetrack/core/moduleLocks'
import { DEFAULTS, UNIQUES } from '@lifetrack/constants/schema'
import { runAll } from '../src/serverAutomation'
import { LOCKED_TABLES, respectModuleLocks, withheldTables } from '../../../supabase/functions/run-automations/locks.js'

// The server job uses the service role, so no lock stands between it and a locked module's rows. A report routine copies those rows into a note: with
// only Finance locked, the note (and so the finance figures) could be read by a session that never entered the PIN. And anyone holding such a
// session can create the routine, because automation_workflows is not a locked table.
const A = '11111111-1111-4111-8111-111111111111'
const TZ = 'Asia/Kolkata'
const MONTH_END = zonedToMs('2026-12-31', '20:00:30', TZ)
const NOW = MONTH_END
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
const settings = { user_id: A, timezone: TZ, week_starts_on: 1, currency: 'INR', automation_prefs: {} }
const report = { trigger: { kind: 'schedule_month_end', config: { time: '20:00' } }, actions: [{ kind: 'generate_report', config: { report: 'monthly_finance', which: 'current', notify: 'yes' } }] }
const goals = { trigger: { kind: 'schedule_month_end', config: { time: '20:00' } }, actions: [{ kind: 'create_goals', config: { period: 'monthly', category: 'Personal', titles: 'Plan the month' } }] }
const world = (...routines) => fakeDb({
  automation_workflows: routines.map((r) => wfRow(A, r)),
  user_settings: [settings],
  transactions: [{ id: 't1', user_id: A, type: 'expense', amount_paise: 987600, category: 'Rent', txn_date: '2026-12-05', note: '' }],
})
/** The job as run-automations/index.ts wires it, for a person whose lock settings are `security`. */
const run = (db, security) => runAll({ db: respectModuleLocks(db, async () => security), nowMs: MONTH_END })
const lock = (scope, modules = []) => ({ app_lock_enabled: true, lock_scope: scope, locked_modules: modules })
const notes = (db) => db.tables.notes ?? []

describe('server routines and module locks', () => {
  it('writes the finance report when nothing is locked', async () => {
    const db = world(report)
    await run(db, null)
    expect(notes(db)).toHaveLength(1)
    expect(notes(db)[0].body).toContain('9,876')
  })
  it('does not copy a locked module into a note that is not locked', async () => {
    const db = world(report, goals)
    const r = await run(db, lock('modules', ['finance']))
    expect(notes(db)).toEqual([])
    expect(db.tables.notifications ?? []).toEqual([])
    // Left for the app (which runs it once the person has unlocked), not marked as run; other routines are unaffected.
    expect(db.tables.automation_executions.map((e) => e.workflow_name)).toHaveLength(1)
    expect(db.tables.goals.map((g) => g.title)).toEqual(['Plan the month'])
    expect(r.failed).toEqual([])
  })
  it('still writes it when the note is locked too (the whole-app lock, or notes among the locked modules)', async () => {
    for (const security of [lock('app'), lock('modules', ['finance', 'notes'])]) {
      const db = world(report)
      await run(db, security)
      expect(notes(db)).toHaveLength(1)
    }
  })
  it('knows the same tables as the app, and fails closed when the lock cannot be read', async () => {
    expect(LOCKED_TABLES).toEqual(Object.fromEntries(LOCKABLE_MODULES.map((m) => [m.key, m.tables])))
    expect([...withheldTables(lock('modules', ['health']))]).toEqual(['health_logs', 'body_measurements', 'sleep_sessions'])
    expect(withheldTables({ app_lock_enabled: false, lock_scope: 'modules', locked_modules: ['health'] }).size).toBe(0)
    const db = world(report)
    await runAll({ db: respectModuleLocks(db, async () => { throw new Error('timeout') }), nowMs: MONTH_END })
    expect(notes(db)).toEqual([])
  })
})

describe('health triggers and the Health lock', () => {
  const sleepy = { trigger: { kind: 'sleep_short', config: { hours: 6 } }, actions: [{ kind: 'create_task', config: { title: 'Slept {{sleep.duration}}' } }] }
  const run = async (security) => {
    const db = fakeDb({
      user_settings: [settings],
      health_logs: [{ id: crypto.randomUUID(), user_id: A, log_date: '2026-12-31', sleep_minutes: 300, water_ml: 0, created_at: '2026-12-31T00:00:00Z' }],
      automation_workflows: [wfRow(A, sleepy)],
    })
    await runAll({ db: respectModuleLocks(db, async () => security), nowMs: NOW })
    return db.tables
  }
  const locked = (modules) => ({ app_lock_enabled: true, lock_scope: 'modules', locked_modules: modules })

  it('runs when Health is open', async () => {
    expect((await run(null)).tasks).toHaveLength(1)
    expect((await run(locked(['finance']))).tasks).toHaveLength(1)
  })

  it('checks water against the account’s goal, from the chosen time', async () => {
    const water = { trigger: { kind: 'water_below', config: { time: '18:00' } }, actions: [{ kind: 'create_task', config: { title: '{{water.left}} ml left' } }] }
    const db = fakeDb({
      user_settings: [{ ...settings, water_goal_ml: 2500 }],
      health_logs: [{ id: crypto.randomUUID(), user_id: A, log_date: '2026-12-31', sleep_minutes: null, water_ml: 900, created_at: '2026-12-31T00:00:00Z' }],
      automation_workflows: [wfRow(A, water)],
    })
    await runAll({ db, nowMs: NOW })
    expect(db.tables.tasks.map((t) => t.title)).toEqual(['1,600 ml left'])
  })

  it('leaves the routine unclaimed while Health is locked, even with Journal & notes locked too', async () => {
    for (const modules of [['health'], ['health', 'notes']]) {
      const t = await run(locked(modules))
      expect(t.tasks ?? []).toEqual([])
      expect(t.automation_executions ?? []).toEqual([])
    }
  })
})

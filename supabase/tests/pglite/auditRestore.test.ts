import { readdirSync, readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FIXTURES } from './fixtures'
import { createDb } from './helpers'

// 0044: a record that was deleted before a later migration added columns to its table can still be restored from the audit history (0027).
// Two of the tests go through EVERY audited table, so a migration that adds a column which an old event cannot fill fails here.
const MIGRATIONS = new URL('../../migrations/', import.meta.url)
interface Deleted { table: string; id: string; row: Record<string, unknown>; event: string }

let ctx: Awaited<ReturnType<typeof createDb>>
let user: string
/** One deleted record of every kind, from right after 0027. The fixtures have to work on the tables as they were then. */
const old: Record<string, Deleted> = {}
/** A health log with values in the columns of 0033 and 0034, deleted right before 0042. */
let recent: Deleted

const migrate = async (from: string, until = '~') => {
  for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql') && x >= from && x < until).sort()) await ctx.db.exec(readFileSync(new URL(f, MIGRATIONS), 'utf8'))
}
/** The audited tables, without the settings: those cannot be restored. */
const audited = async () => (await ctx.q('select unnest(_audit_tables()) as t')).rows.map((r) => r.t as string).filter((t) => t !== 'user_settings')
/** One valid row of `table`, with the parents it needs. */
const make = async (owner: string, table: string): Promise<string> => {
  const refs: Record<string, string> = {}
  for (const [column, parent] of Object.entries(FIXTURES[table].parents ?? {})) refs[column] = await make(owner, parent)
  return ctx.asUser(owner, (q) => FIXTURES[table].insert!(q, owner, refs))
}
const stored = async (table: string, id: string) => (await ctx.q(`select to_jsonb(t) as row from ${table} t where id = $1`, [id])).rows[0]?.row
/** Deletes a row as its owner. Returns what it held and the event that can bring it back. */
const remove = async (owner: string, table: string, id: string): Promise<Deleted> => {
  const row = await stored(table, id)
  await ctx.asUser(owner, (q) => q(`delete from ${table} where id = $1`, [id]))
  const event = (await ctx.q(`select id from audit_events where entity = $1 and record_id = $2 and operation = 'delete'`, [table, id])).rows[0].id
  return { table, id, row, event }
}
/** The row as it is now, in the columns its event recorded. */
const recorded = async ({ table, id, row }: Deleted) => {
  const now = await stored(table, id)
  return Object.fromEntries(Object.keys(row).map((column) => [column, now[column]]))
}
const restore = async (owner: string, event: string, session?: string) => (await ctx.asUser(owner, (q) => q('select audit_restore($1, true) as r', [event]), session)).rows[0].r
/** Changes what an event recorded. Only the test can: the history is append-only. */
const rewrite = (event: string, values: object) =>
  ctx.db.exec(`set lifetrack.audit_maintenance = 'on'; update audit_events set old_values = old_values || '${JSON.stringify(values)}' where id = '${event}'; set lifetrack.audit_maintenance = 'off';`)

beforeAll(async () => {
  ctx = await createDb('0028')
  user = await ctx.newUser('restore@example.com')
  for (const table of await audited()) old[table] = await remove(user, table, await make(user, table))
  await migrate('0028', '0042')
  const log = await ctx.asUser(user, (q) => q(`insert into health_logs (log_date, steps, mood, mood_tags, sleep_environment) values ('2026-12-20', 8000, 4, '{calm}', 'dark') returning id`))
  recent = await remove(user, 'health_logs', log.rows[0].id)
  await migrate('0042')
})
afterAll(async () => { await ctx.db.close() })

describe('restoring a deleted record', () => {
  it('works for every kind of record deleted before later migrations: it has the values it had, and defaults in the newer columns', async () => {
    const refused: Record<string, string> = {}
    for (const deleted of Object.values(old)) {
      const r = await restore(user, deleted.event)
      if (r.applied) expect(await recorded(deleted), deleted.table).toEqual(deleted.row)
      else refused[deleted.table] = r.message
    }
    expect(refused).toEqual({})
    expect(await stored('health_logs', old.health_logs.id)).toMatchObject({ mood: null, mood_tags: [], sleep_disturbances: [], sleep_environment: '', imported: {} })
    expect(await stored('automation_workflows', old.automation_workflows.id)).toMatchObject({ timezone: null, notify_on: 'never' })
  })
  it('works for every kind of record as the tables are now: it comes back exactly as it was', async () => {
    const other = await ctx.newUser('restore-now@example.com')
    for (const table of await audited()) {
      const { id, row, event } = await remove(other, table, await make(other, table))
      expect(await restore(other, event), table).toMatchObject({ applied: true, mode: 'recreate' })
      expect(await stored(table, id), table).toEqual(row)
    }
  })
  it('keeps what the event recorded: only the column that is newer than the event gets its default', async () => {
    expect(await restore(user, recent.event)).toMatchObject({ applied: true, mode: 'recreate' })
    expect(await recorded(recent)).toEqual(recent.row)
    expect(recent.row).toMatchObject({ steps: 8000, mood_tags: ['calm'], sleep_environment: 'dark' })
    expect(recent.row).not.toHaveProperty('imported')
    expect((await stored('health_logs', recent.id)).imported).toEqual({})
  })
})

describe('the rules a restore had before 0044', () => {
  const deletedTask = async (owner = user) => remove(owner, 'tasks', await make(owner, 'tasks'))

  it('the record belongs to the person who restores it, whatever the event says', async () => {
    const task = await deletedTask()
    await rewrite(task.event, { user_id: await ctx.newUser('someone-else@example.com') })
    expect((await restore(user, task.event)).applied).toBe(true)
    expect((await stored('tasks', task.id)).user_id).toBe(user)
  })
  it('a value the event recorded is not replaced: one that breaks a rule is refused, and nothing is written', async () => {
    const task = await deletedTask()
    for (const values of [{ priority: 'someday' }, { priority: null }]) {
      await rewrite(task.event, values)
      expect(await restore(user, task.event)).toMatchObject({ applied: false, restorable: false, reason: 'invalid', message: 'The old values no longer pass the current rules.' })
      expect(await stored('tasks', task.id)).toBeUndefined()
    }
  })
  it('it runs as the signed-in person: a locked session restores nothing and does not find the events of a locked module', async () => {
    const owner = await ctx.newUser('restore-locked@example.com')
    const task = await deletedTask(owner)
    const log = await remove(owner, 'health_logs', await make(owner, 'health_logs'))
    const [open, locked] = [await ctx.newSession(owner, 60), await ctx.newSession(owner, 60)]
    await ctx.asUser(owner, (q) => q(`select set_pin('4827')`), open)
    await ctx.asUser(owner, (q) => q(`select set_lock_modules('modules', array['health'])`), open)
    expect(await ctx.fails(restore(owner, task.event, locked))).toMatch(/LifeTrack is locked/)
    expect(await restore(owner, log.event, locked)).toMatchObject({ restorable: false, reason: 'not_found' })
    expect(await restore(owner, log.event, open)).toMatchObject({ applied: true })
  })
  it('it cannot be called with only the anon key', async () => {
    expect(await ctx.fails(ctx.asAnon((q) => q('select audit_restore($1)', [recent.event])))).toMatch(/permission denied/)
  })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Q } from './helpers'

// The app lock and module locks close a module's own tables. A webhook delivery holds a COPY of the record that caused it (the whole transaction row),
// so it has to be closed with them (0038): otherwise a session that never entered the PIN reads the finance data from webhook_deliveries instead.
let ctx: Awaited<ReturnType<typeof createDb>>
let user: string
let unlocked: string
let locked: string
beforeAll(async () => {
  ctx = await createDb()
  user = await ctx.newUser('copies@example.com')
  unlocked = await ctx.newSession(user, 60)
  locked = await ctx.newSession(user, 60)
  await as(unlocked, `select create_webhook_endpoint('https://hooks.example.com/x', '', array['expense.created', 'workout.logged', 'task.created', 'data.restored'])`)
  await as(unlocked, `insert into transactions (type, amount_paise, category, txn_date, note) values ('expense', 123400, 'Food', '2026-11-01', 'secret lunch')`)
  await as(unlocked, `insert into workouts (name, workout_date, status) values ('Leg day', '2026-11-01', 'completed')`)
  await as(unlocked, `insert into tasks (title) values ('Plain task')`)
  await as(unlocked, `select set_pin('4827')`)
})
afterAll(async () => { await ctx.db.close() })

const as = <T = any>(session: string, sql: string) => ctx.asUser(user, (q: Q) => q(sql), session).then((r) => r.rows as T[])
const seen = async (session: string) => (await as<{ event_type: string }>(session, `select event_type from webhook_deliveries order by event_type`)).map((r) => r.event_type)
const ALL = ['expense.created', 'task.created', 'workout.logged']

describe('webhook deliveries follow the locks', () => {
  it('whole-app lock: a locked session cannot read the copy of a transaction; the unlocked one still can', async () => {
    expect(await as(locked, `select 1 from transactions`)).toHaveLength(0)
    expect(await as(locked, `select payload from webhook_deliveries where event_type = 'expense.created'`)).toEqual([])
    expect(await seen(locked)).toEqual(['task.created', 'workout.logged']) // the whole-app lock gates finance and notes on the server, not these
    expect(await seen(unlocked)).toEqual(ALL)
  })
  it('module lock: only the chosen modules\' events are closed', async () => {
    await as(unlocked, `select set_lock_modules('modules', array['fitness'])`)
    expect(await seen(locked)).toEqual(['expense.created', 'task.created'])
    await as(unlocked, `select set_lock_modules('modules', array['finance', 'fitness'])`)
    expect(await seen(locked)).toEqual(['task.created'])
    expect(await seen(unlocked)).toEqual(ALL)
  })
  it('a data.restored delivery is closed with the module of the record it restored', async () => {
    await ctx.db.query(`insert into webhook_deliveries (endpoint_id, user_id, event_type, event_key, payload)
      select id, user_id, 'data.restored', 'data.restored:t', '{"type":"data.restored","data":{"entity":"transactions"}}' from webhook_endpoints limit 1`)
    expect(await seen(locked)).not.toContain('data.restored')
    expect(await seen(unlocked)).toContain('data.restored')
  })
})

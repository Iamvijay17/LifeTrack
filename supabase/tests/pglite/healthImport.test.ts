import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS module
import { valueOrigin } from '../../../packages/core/src/healthImport'
import { createDb, type Q } from './helpers'

// 0042: the database side of the Health Connect import. The client decides what to send; import_health applies the precedence rule again.
let ctx: Awaited<ReturnType<typeof createDb>>
let user: string
let other: string
beforeAll(async () => {
  ctx = await createDb()
  user = await ctx.newUser('import@example.com')
  other = await ctx.newUser('other-import@example.com')
})
afterAll(async () => { await ctx.db.close() })
beforeEach(async () => { await ctx.q('delete from health_logs'); await ctx.q('delete from sleep_sessions') })

const D = '2026-12-20'
const SLEEP = { bedtime: '23:10', wake_time: '06:50', sleep_minutes: 460 }
const NAP = { id: 'rec-1', log_date: D, kind: 'nap', start_time: '14:00', end_time: '14:40', duration_minutes: 40 }
const sql = (text: string, params?: unknown[], who = user, session?: string) => ctx.asUser(who, (q: Q) => q(text, params), session).then((r) => r.rows)
const run = async (days: object[], sessions: object = {}, who = user, session?: string) =>
  (await sql('select import_health($1::jsonb, $2::jsonb) as r', [JSON.stringify(days), JSON.stringify(sessions)], who, session))[0].r
const day = async () => (await sql('select log_date::text, steps, weight_kg, bedtime::text, wake_time::text, sleep_minutes, water_ml, notes, imported from health_logs'))[0]

describe('import_health', () => {
  it('fills an empty day, returns the row, and a repeat changes nothing', async () => {
    const r = await run([{ date: D, steps: 8123, weight_kg: 71.4, sleep: SLEEP }])
    expect(r.days).toHaveLength(1)
    expect(await day()).toMatchObject({ steps: 8123, weight_kg: '71.40', bedtime: '23:10:00', wake_time: '06:50:00', sleep_minutes: 460, imported: { steps: 8123, sleep: SLEEP } })
    expect((await run([{ date: D, steps: 8123, weight_kg: 71.4, sleep: SLEEP }])).days).toEqual([])
    expect(await sql('select 1 from health_logs')).toHaveLength(1)
  })
  it('adds to a day that already has other values and keeps those', async () => {
    await sql(`insert into health_logs (log_date, water_ml, notes) values ($1, 750, 'mine')`, [D])
    await run([{ date: D, steps: 500 }])
    expect(await day()).toMatchObject({ steps: 500, water_ml: 750, notes: 'mine', weight_kg: null })
  })
  it('refreshes its own values, but imported steps never go down', async () => {
    await run([{ date: D, steps: 5000, weight_kg: 71.4, sleep: SLEEP }])
    await run([{ date: D, steps: 8000, weight_kg: 71.1, sleep: { ...SLEEP, wake_time: '07:20', sleep_minutes: 490 } }])
    expect(await day()).toMatchObject({ steps: 8000, weight_kg: '71.10', wake_time: '07:20:00', sleep_minutes: 490 })
    await run([{ date: D, steps: 3000 }])
    expect((await day()).steps).toBe(8000)
  })
  it('never overwrites a typed, changed or cleared value', async () => {
    await sql(`insert into health_logs (log_date, steps, weight_kg, sleep_minutes) values ($1, 4000, 70, 420)`, [D])
    expect((await run([{ date: D, steps: 9000, weight_kg: 75, sleep: SLEEP }])).days).toEqual([])
    expect(await day()).toMatchObject({ steps: 4000, weight_kg: '70.00', bedtime: null, sleep_minutes: 420, imported: {} })
    await ctx.q('delete from health_logs')
    await run([{ date: D, steps: 5000, weight_kg: 71.4, sleep: SLEEP }])
    await sql(`update health_logs set steps = 6000, weight_kg = null, bedtime = null, wake_time = null, sleep_minutes = null`)
    expect((await run([{ date: D, steps: 9000, weight_kg: 75, sleep: SLEEP }])).days).toEqual([])
    expect(await day()).toMatchObject({ steps: 6000, weight_kg: null, bedtime: null })
  })
  it('agrees with the shared JavaScript rule for every combination of stored and remembered value', async () => {
    for (const mark of [null, 5000]) for (const steps of [0, 5000, 6000]) {
      await ctx.q('delete from health_logs')
      const imported = mark ? { steps: mark } : {}
      await sql('insert into health_logs (log_date, steps, imported) values ($1, $2, $3)', [D, steps, JSON.stringify(imported)])
      const wrote = (await run([{ date: D, steps: 9000 }])).days.length === 1
      expect(wrote, `${steps} remembered ${mark}`).toBe(['empty', 'imported'].includes(valueOrigin({ steps, imported }, 'steps')))
    }
  })
  it('ignores zero steps and leaves no empty day behind', async () => {
    expect((await run([{ date: D, steps: 0 }])).days).toEqual([])
    expect(await sql('select 1 from health_logs')).toHaveLength(0)
  })
  it('writes nothing at all when one value is refused', async () => {
    expect(await ctx.fails(run([{ date: '2026-12-19', steps: 100 }, { date: D, weight_kg: 5 }]))).toMatch(/weight_kg/)
    expect(await sql('select 1 from health_logs')).toHaveLength(0)
  })
  it('a nap is added once, follows its source, and keeps the type and notes the person gave it', async () => {
    await run([], { save: [NAP] })
    await run([], { save: [NAP] })
    await sql(`update sleep_sessions set kind = 'custom', notes = 'sofa'`)
    await run([], { save: [{ ...NAP, end_time: '15:00', duration_minutes: 60 }] })
    expect(await sql('select kind, notes, end_time::text, duration_minutes from sleep_sessions')).toEqual([{ kind: 'custom', notes: 'sofa', end_time: '15:00:00', duration_minutes: 60 }])
  })
  it('a nap whose time was edited is neither changed nor removed; an untouched one can be removed', async () => {
    await run([], { save: [NAP, { ...NAP, id: 'rec-2', start_time: '17:00', end_time: '17:30' }] })
    await sql(`update sleep_sessions set end_time = '14:30' where start_time = '14:00'`)
    const r = await run([], { save: [NAP], remove: ['rec-1', 'rec-2'] })
    expect(r.removed).toHaveLength(1)
    expect(await sql('select start_time::text, end_time::text from sleep_sessions')).toEqual([{ start_time: '14:00:00', end_time: '14:30:00' }])
  })
  it('a nap entered by hand at the same time wins', async () => {
    await sql(`insert into sleep_sessions (log_date, start_time, end_time, duration_minutes, notes) values ($1, '14:00', '14:30', 30, 'mine')`, [D])
    expect((await run([], { save: [NAP] })).sessions).toEqual([])
    expect(await sql('select notes from sleep_sessions')).toEqual([{ notes: 'mine' }])
  })
  it('only touches the caller\'s own rows, and refuses an anonymous call and an oversized one', async () => {
    await run([{ date: D, steps: 5000 }], { save: [NAP] })
    await run([{ date: D, steps: 9000 }], { save: [NAP], remove: ['rec-1'] }, other)
    expect((await day()).steps).toBe(5000)
    expect(await sql('select 1 from sleep_sessions')).toHaveLength(1)
    expect(await ctx.fails(ctx.asAnon((q) => q(`select import_health('[]')`)))).toMatch(/permission denied/)
    expect(await ctx.fails(run(Array.from({ length: 63 }, () => ({ date: D }))))).toMatch(/Too much/)
  })
  it('the Health module lock closes it for a session that has not entered the PIN', async () => {
    const open = await ctx.newSession(user, 60)
    const locked = await ctx.newSession(user, 60)
    await run([{ date: D, steps: 5000 }], {}, user, open)
    await sql(`select set_pin('4827')`, [], user, open)
    await sql(`select set_lock_modules('modules', array['health'])`, [], user, open)
    expect(await ctx.fails(run([{ date: D, steps: 9000 }], {}, user, locked))).toMatch(/row-level security/)
    expect(await ctx.fails(run([], { save: [NAP] }, user, locked))).toMatch(/row-level security/)
    expect((await run([{ date: D, steps: 9000 }], {}, user, open)).days).toHaveLength(1)
  })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Q } from './helpers'

// 0041: an alert is raised once, whoever raises it and whatever happens to its notification afterwards.
let ctx: Awaited<ReturnType<typeof createDb>>
let U: string, V: string
beforeAll(async () => { ctx = await createDb(); U = await ctx.newUser('alerts@example.com'); V = await ctx.newUser('alerts2@example.com') })
afterAll(async () => { await ctx.db.close() })

const insert = (user: string, key: string) => (q: Q) => q(`insert into notifications(user_id, title, kind, dedupe_key) values ($1, 'Standup starts now', 'event', $2) returning id`, [user, key])
const app = (key: string, user = U) => ctx.asUser(user, insert(user, key))
const server = (key: string, user = U) => ctx.asService(insert(user, key))
const code = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as { code: string }).code } }
const remove = (key: string) => ctx.asUser(U, (q) => q(`delete from notifications where dedupe_key = $1`, [key]))
let n = 0
const base = () => `cal:event:${++n}:2026-11-10:10`

describe('calendar alert claims', () => {
  it('the server and an app cannot both raise an alert', async () => {
    const a = base() + '@2026-11-10T04:30Z'
    expect(await code(server(a))).toBeNull()
    expect(await code(app(a))).toBe('23505')
    const b = base() + '@2026-11-10T04:30Z'
    expect(await code(app(b))).toBeNull()
    expect(await code(server(b))).toBe('23505')
  })
  it('deleting the notification does not let the next run raise it again', async () => {
    const k = base() + '@2026-11-10T04:30Z'
    await server(k)
    await remove(k)
    expect(await code(server(k))).toBe('23505')
    expect(await code(app(k))).toBe('23505')
    expect((await ctx.q(`select 1 from notifications where dedupe_key = $1`, [k])).rows).toHaveLength(0) // the refused insert left nothing
  })
  it('an old web page’s key and the new key count as the same alert, both ways round', async () => {
    const a = base(), b = base()
    await app(a)
    expect(await code(server(a + '@2026-11-10T04:30Z'))).toBe('23505')
    await server(b + '@2026-11-10T04:30Z')
    expect(await code(app(b))).toBe('23505')
  })
  it('the same item at a new time, another offset, another occurrence and another person are different alerts', async () => {
    const k = base()
    await server(k + '@2026-11-10T04:30Z')
    expect(await code(server(k + '@2026-11-10T09:30Z'))).toBeNull()
    expect(await code(server(k.replace(/:10$/, ':1') + '@2026-11-10T04:30Z'))).toBeNull()
    expect(await code(server(k.replace('11-10', '11-11') + '@2026-11-11T04:30Z'))).toBeNull()
    expect(await code(server(k + '@2026-11-10T04:30Z', V))).toBeNull()
  })
  it('an old claim does not block restoring a backup, and old claims are cleared', async () => {
    const k = base() + '@2026-11-10T04:30Z', old = base()
    await server(k)
    await server(old)
    await remove(k)
    await ctx.q(`update calendar_alert_claims set claimed_at = now() - interval '31 minutes' where alert_key = $1`, [k])
    await ctx.q(`update calendar_alert_claims set claimed_at = now() - interval '3 days' where alert_key = $1`, [old])
    expect(await code(app(k))).toBeNull()
    expect((await ctx.q(`select 1 from calendar_alert_claims where alert_key = $1`, [old])).rows).toHaveLength(0)
  })
  it('updating or upserting a notification that exists is not a second alert', async () => {
    const k = base() + '@2026-11-10T04:30Z'
    const id = (await app(k)).rows[0].id
    expect(await code(ctx.asUser(U, (q) => q(`insert into notifications(id, title, kind, dedupe_key, read_at) values ($1, 't', 'event', $2, now()) on conflict (id) do update set read_at = excluded.read_at`, [id, k])))).toBeNull()
    expect(await code(ctx.asUser(U, (q) => q(`update notifications set dismissed_at = now() where id = $1`, [id])))).toBeNull()
  })
  it('other notifications leave no claim and can be made again after deleting them', async () => {
    const k = 'reminder:r1:2026-11-10'
    await app(k)
    await remove(k)
    expect(await code(app(k))).toBeNull()
    expect((await ctx.q(`select 1 from calendar_alert_claims where alert_key = $1`, [k])).rows).toHaveLength(0)
  })
  it('nobody can claim for someone else, or read or write the claims', async () => {
    const k = base()
    expect(await code(ctx.asUser(V, insert(U, k)))).toBe('42501')
    expect((await ctx.q(`select 1 from calendar_alert_claims where alert_key = $1`, [k])).rows).toHaveLength(0)
    expect(await code(ctx.asUser(U, (q) => q(`select * from calendar_alert_claims`)))).toBe('42501')
    expect(await code(ctx.asUser(U, (q) => q(`delete from calendar_alert_claims`)))).toBe('42501')
    expect(await code(ctx.asAnon((q) => q(`select * from calendar_alert_claims`)))).toBe('42501')
  })
  it('claims go with the account', async () => {
    const W = await ctx.newUser('gone@example.com')
    await server(base(), W)
    await ctx.q(`delete from auth.users where id = $1`, [W])
    expect((await ctx.q(`select 1 from calendar_alert_claims where user_id = $1`, [W])).rows).toHaveLength(0)
  })
})

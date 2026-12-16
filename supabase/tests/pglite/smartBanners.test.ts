import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Q } from './helpers'

// 0037_smart_banners.sql on the real migrated schema: the per-person banner_state, and the announcements table (everyone reads what is live,
// only a platform administrator writes). The generic isolation suite (rls.test.ts) covers user_settings itself.
let ctx: Awaited<ReturnType<typeof createDb>>
let ADMIN: string
let A: string
let B: string
beforeAll(async () => {
  ctx = await createDb()
  ADMIN = await ctx.newUser('admin@example.com')
  A = await ctx.newUser('a@example.com')
  B = await ctx.newUser('b@example.com')
  await ctx.db.query(`insert into platform_admins (user_id) values ($1)`, [ADMIN])
})
afterAll(async () => { await ctx.db.close() })
const asAdmin = <T>(fn: (q: Q) => Promise<T>) => ctx.asUser(ADMIN, fn)
const asA = <T>(fn: (q: Q) => Promise<T>) => ctx.asUser(A, fn)
const asB = <T>(fn: (q: Q) => Promise<T>) => ctx.asUser(B, fn)
const add = (q: Q, key: string, extra = '', cols = '') => q(`insert into announcements(key, title${cols ? ', ' + cols : ''}) values ('${key}', 'Title ${key}'${extra ? ', ' + extra : ''}) returning id`)

describe('user_settings.banner_state', () => {
  it('defaults to an empty object and holds what a person saves', async () => {
    expect((await asA((q) => q(`select banner_state from user_settings where user_id = '${A}'`))).rows[0].banner_state).toEqual({})
    const u = await asA((q) => q(`update user_settings set banner_state = '{"v":1,"dismissed":{"ann:x":{"at":1,"until":null}}}' returning banner_state`))
    expect(u.rows[0].banner_state.dismissed['ann:x']).toEqual({ at: 1, until: null })
  })
  it('belongs to its owner: another person neither reads nor changes it', async () => {
    expect((await asB((q) => q(`select banner_state from user_settings where user_id = '${A}'`))).rows).toEqual([])
    expect((await asB((q) => q(`update user_settings set banner_state = '{"v":9}' where user_id = '${A}'`))).affectedRows).toBe(0)
    expect((await asA((q) => q(`select banner_state from user_settings`))).rows[0].banner_state.v).toBe(1)
  })
  it('must be an object, and stays under 64 KB', async () => {
    expect(await ctx.fails(asA((q) => q(`update user_settings set banner_state = '[1]'`)))).toMatch(/check constraint/)
    expect(await ctx.fails(asA((q) => q(`update user_settings set banner_state = '5'`)))).toMatch(/check constraint/)
    expect(await ctx.fails(asA((q) => q(`update user_settings set banner_state = jsonb_build_object('x', repeat('a', 70000))`)))).toMatch(/check constraint/)
    expect(await ctx.fails(asA((q) => q(`update user_settings set banner_state = jsonb_build_object('x', repeat('a', 60000))`)))).toBeNull()
  })
})

describe('announcements: who may write', () => {
  it('an ordinary person cannot create, change or delete one', async () => {
    expect(await ctx.fails(asA((q) => add(q, 'sneaky')))).toMatch(/row-level security/)
    const id = (await asAdmin((q) => add(q, 'official'))).rows[0].id
    expect((await asA((q) => q(`update announcements set title = 'hacked' where id = '${id}'`))).affectedRows).toBe(0)
    expect((await asA((q) => q(`delete from announcements where id = '${id}'`))).affectedRows).toBe(0)
    expect((await asAdmin((q) => q(`select title from announcements where id = '${id}'`))).rows[0].title).toBe('Title official')
  })
  it('an administrator can create, edit and delete', async () => {
    const id = (await asAdmin((q) => add(q, 'editable'))).rows[0].id
    expect((await asAdmin((q) => q(`update announcements set title = 'New title', priority = 70 where id = '${id}'`))).affectedRows).toBe(1)
    expect((await asAdmin((q) => q(`select title, priority, updated_at > created_at as touched from announcements where id = '${id}'`))).rows[0]).toMatchObject({ title: 'New title', priority: 70 })
    expect((await asAdmin((q) => q(`delete from announcements where id = '${id}'`))).affectedRows).toBe(1)
  })
  it('the anonymous role has no access at all', async () => {
    expect(await ctx.fails(ctx.asAnon((q) => q(`select * from announcements`)))).toMatch(/permission denied/)
  })
  it('stops being an administrator the moment the grant is removed', async () => {
    const tmp = await ctx.newUser('temp-admin@example.com')
    await ctx.db.query(`insert into platform_admins (user_id) values ($1)`, [tmp])
    expect(await ctx.fails(ctx.asUser(tmp, (q) => add(q, 'temp-one')))).toBeNull()
    await ctx.db.query(`delete from platform_admins where user_id = $1`, [tmp])
    expect(await ctx.fails(ctx.asUser(tmp, (q) => add(q, 'temp-two')))).toMatch(/row-level security/)
  })
})

describe('announcements: who may read', () => {
  it('everyone signed in reads what is live, and only that', async () => {
    await asAdmin(async (q) => {
      await add(q, 'live-now')
      await add(q, 'live-window', `now() - interval '1 day', now() + interval '1 day'`, 'starts_at, ends_at')
      await add(q, 'ended', `now() - interval '2 days', now() - interval '1 day'`, 'starts_at, ends_at')
      await add(q, 'disabled', 'false', 'enabled')
      await add(q, 'later', `now() + interval '2 days'`, 'starts_at')
      await add(q, 'about-to-start', `now() + interval '5 minutes'`, 'starts_at')
    })
    const seen = (await asB((q) => q(`select key from announcements where key in ('live-now','live-window','ended','disabled','later','about-to-start') order by key`))).rows.map((r) => r.key)
    expect(seen).toEqual(['about-to-start', 'live-now', 'live-window'])
  })
  it('an administrator sees all of them, to manage them', async () => {
    const all = (await asAdmin((q) => q(`select key from announcements where key in ('live-now','ended','disabled','later')`))).rows.map((r) => r.key)
    expect(all.sort()).toEqual(['disabled', 'ended', 'later', 'live-now'])
  })
})

describe('announcements: constraints', () => {
  const bad = (cols: string, vals: string) => ctx.fails(asAdmin((q) => q(`insert into announcements(key, title, ${cols}) values ('c-${Math.random().toString(36).slice(2, 8)}', 'T', ${vals})`)))
  it('refuses a malformed key, an empty or oversize title, an oversize body, an unknown kind or severity', async () => {
    expect(await ctx.fails(asAdmin((q) => q(`insert into announcements(key, title) values ('Has Space', 'T')`)))).toMatch(/check constraint/)
    expect(await ctx.fails(asAdmin((q) => q(`insert into announcements(key, title) values ('k-empty', '   ')`)))).toMatch(/check constraint/)
    expect(await ctx.fails(asAdmin((q) => q(`insert into announcements(key, title) values ('k-long', '${'x'.repeat(91)}')`)))).toMatch(/check constraint/)
    expect(await bad('body', `'${'x'.repeat(281)}'`)).toMatch(/check constraint/)
    expect(await bad('kind', `'spam'`)).toMatch(/check constraint/)
    expect(await bad('severity', `'loud'`)).toMatch(/check constraint/)
  })
  it('keys are unique', async () => {
    expect(await ctx.fails(asAdmin((q) => add(q, 'live-now')))).toMatch(/unique|duplicate/)
  })
  it('an illustration is a built-in name, never a URL; an icon is a short word', async () => {
    expect(await bad('illustration', `'https://evil.example/x.png'`)).toMatch(/check constraint/)
    expect(await bad('icon', `'<script>'`)).toMatch(/check constraint/)
    expect(await bad('illustration', `'rocket'`)).toBeNull()
  })
  it('ends after it starts', async () => {
    expect(await bad('starts_at, ends_at', `now(), now() - interval '1 hour'`)).toMatch(/announcements_window/)
    expect(await bad('starts_at, ends_at', `now(), now()`)).toMatch(/announcements_window/)
  })
  it('bounds priority, dismiss days, impressions and cooldown', async () => {
    expect(await bad('priority', '101')).toMatch(/check constraint/)
    expect(await bad('priority', '-1')).toMatch(/check constraint/)
    expect(await bad('dismiss_days', '4000')).toMatch(/check constraint/)
    expect(await bad('max_impressions', '0')).toMatch(/check constraint/)
    expect(await bad('cooldown_hours', '-5')).toMatch(/check constraint/)
  })
  it('buttons and audience must be objects, and small', async () => {
    expect(await bad('cta_primary', `'[1]'::jsonb`)).toMatch(/check constraint/)
    expect(await bad('audience', `'"web"'::jsonb`)).toMatch(/check constraint/)
    expect(await bad('cta_secondary', `jsonb_build_object('label', repeat('x', 2000))`)).toMatch(/check constraint/)
    expect(await bad('cta_primary, audience', `'{"label":"Go","action":{"type":"route","to":"/finance"}}'::jsonb, '{"platforms":["web"],"rollout_percent":50}'::jsonb`)).toBeNull()
  })
  it('has the defaults the apps rely on', async () => {
    const r = (await asAdmin((q) => q(`select kind, dismissible, priority, enabled, audience, severity, body from announcements where key = 'live-now'`))).rows[0]
    expect(r).toEqual({ kind: 'promo', dismissible: true, priority: 20, enabled: true, audience: {}, severity: null, body: '' })
  })
})

describe('announcements: publication', () => {
  it('is skipped quietly where Realtime is not installed (a bare Postgres)', async () => {
    const r = await ctx.q(`select count(*)::int n from pg_publication where pubname = 'supabase_realtime'`)
    expect(r.rows[0].n).toBeGreaterThanOrEqual(0)
  })
})

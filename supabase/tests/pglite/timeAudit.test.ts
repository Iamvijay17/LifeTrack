import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb } from './helpers'

// Constraints, isolation, the overlap guard and the one-running-timer rule of 0036_time_audit_routines.sql on the real migrated schema.
let ctx: Awaited<ReturnType<typeof createDb>>
let U: string
let V: string
beforeAll(async () => {
  ctx = await createDb()
  U = await ctx.newUser('time-a@example.com')
  V = await ctx.newUser('time-b@example.com')
})
afterAll(async () => { await ctx.db.close() })
const as = (fn: (q: any) => Promise<any>): Promise<any> => ctx.asUser(U, fn)
const day = (n: number) => `2026-03-${String(n).padStart(2, '0')}`
let d = 0
/** A fresh day per test, so one test's entries never touch another's. */
const nextDay = () => ++d
const time = (date: string, from: string, to: string | null, cat = 'work') =>
  as((q) => q(`insert into time_entries(category, start_at, end_at) values ('${cat}', '${date}T${from}:00Z', ${to ? `'${date}T${to}:00Z'` : 'null'}) returning id`))

describe('time_categories', () => {
  it('has defaults, and refuses empty, long, duplicate (any case) and badly coloured names', async () => {
    const r = await as((q) => q(`insert into time_categories(name) values ('Reading') returning color, productive, archived`))
    expect(r.rows[0]).toEqual({ color: '#7c5cff', productive: false, archived: false })
    expect(await ctx.fails(as((q) => q(`insert into time_categories(name) values ('  ')`)))).toMatch(/check constraint/)
    expect(await ctx.fails(as((q) => q(`insert into time_categories(name) values ('${'x'.repeat(41)}')`)))).toMatch(/check constraint/)
    expect(await ctx.fails(as((q) => q(`insert into time_categories(name) values (' reading ')`)))).toMatch(/unique|duplicate/)
    expect(await ctx.fails(as((q) => q(`insert into time_categories(name, color) values ('Pink', 'pink')`)))).toMatch(/check constraint/)
  })
  it('lets two people use the same name', async () => {
    expect(await ctx.fails(ctx.asUser(V, (q: any) => q(`insert into time_categories(name) values ('Reading')`)))).toBeNull()
  })
  it('cannot be deleted while entries use it (archive instead), and can be once they are gone', async () => {
    const c = (await as((q) => q(`insert into time_categories(name) values ('InUse') returning id`))).rows[0].id
    const e = (await as((q) => q(`insert into time_entries(category, custom_category_id, start_at, end_at) values ('custom', '${c}', '${day(1)}T01:00:00Z', '${day(1)}T02:00:00Z') returning id`))).rows[0].id
    expect(await ctx.fails(as((q) => q(`delete from time_categories where id = '${c}'`)))).toMatch(/foreign key|violates/)
    expect(await ctx.fails(as((q) => q(`update time_categories set archived = true where id = '${c}'`)))).toBeNull()
    await as((q) => q(`delete from time_entries where id = '${e}'`))
    expect(await ctx.fails(as((q) => q(`delete from time_categories where id = '${c}'`)))).toBeNull()
  })
})

describe('time_entries: shape', () => {
  it('stores a block with defaults', async () => {
    const dd = day(nextDay() + 1)
    const r = await time(dd, '01:00', '02:00')
    const row = (await as((q) => q(`select category, note, source, custom_category_id from time_entries where id = '${r.rows[0].id}'`))).rows[0]
    expect(row).toEqual({ category: 'work', note: '', source: 'manual', custom_category_id: null })
  })
  it('must end after it starts, and last at most 24 hours', async () => {
    const dd = day(nextDay() + 1)
    expect(await ctx.fails(time(dd, '03:00', '03:00'))).toMatch(/time_entries_order/)
    expect(await ctx.fails(time(dd, '03:00', '02:00'))).toMatch(/time_entries_order/)
    expect(await ctx.fails(as((q) => q(`insert into time_entries(start_at, end_at) values ('${dd}T00:00:00Z', '${dd}T00:00:00Z'::timestamptz + interval '24 hours 1 minute')`)))).toMatch(/time_entries_max_len/)
    expect(await ctx.fails(as((q) => q(`insert into time_entries(start_at, end_at) values ('${dd}T00:00:00Z', '${dd}T00:00:00Z'::timestamptz + interval '24 hours')`)))).toBeNull()
  })
  it('only knows manual and timer as sources, and a bounded note and category key', async () => {
    const dd = day(nextDay() + 1)
    expect(await ctx.fails(as((q) => q(`insert into time_entries(start_at, end_at, source) values ('${dd}T01:00:00Z', '${dd}T02:00:00Z', 'ai')`)))).toMatch(/check constraint/)
    expect(await ctx.fails(as((q) => q(`insert into time_entries(start_at, end_at, note) values ('${dd}T01:00:00Z', '${dd}T02:00:00Z', '${'n'.repeat(501)}')`)))).toMatch(/check constraint/)
    expect(await ctx.fails(as((q) => q(`insert into time_entries(category, start_at, end_at) values ('Not Valid!', '${dd}T01:00:00Z', '${dd}T02:00:00Z')`)))).toMatch(/check constraint/)
  })
  it("'custom' needs a category of the person's own, and a built-in one must not carry one", async () => {
    const dd = day(nextDay() + 1)
    expect(await ctx.fails(time(dd, '01:00', '02:00', 'custom'))).toMatch(/time_entries_custom_ref/)
    const c = (await as((q) => q(`insert into time_categories(name) values ('Mine ${dd}') returning id`))).rows[0].id
    expect(await ctx.fails(as((q) => q(`insert into time_entries(category, custom_category_id, start_at, end_at) values ('work', '${c}', '${dd}T01:00:00Z', '${dd}T02:00:00Z')`)))).toMatch(/time_entries_custom_ref/)
    const theirs = ((await ctx.asUser(V, (q: any) => q(`insert into time_categories(name) values ('Theirs ${dd}') returning id`))) as any).rows[0].id
    expect(await ctx.fails(as((q) => q(`insert into time_entries(category, custom_category_id, start_at, end_at) values ('custom', '${theirs}', '${dd}T01:00:00Z', '${dd}T02:00:00Z')`)))).toMatch(/does not belong to this user/)
  })
})

describe('time_entries: overlaps', () => {
  it('refuses a block that overlaps another, with SQLSTATE 23P01 and a readable hint', async () => {
    const dd = day(nextDay() + 1)
    await time(dd, '09:00', '10:00')
    for (const [from, to] of [['09:30', '10:30'], ['08:00', '09:30'], ['09:15', '09:45'], ['08:00', '11:00'], ['09:00', '10:00']]) {
      const msg = await ctx.fails(time(dd, from, to))
      expect(msg, `${from}-${to}`).toMatch(/time_entry_overlap/)
    }
    const code = await as((q) => q(`do $$ begin insert into time_entries(start_at, end_at) values ('${dd}T09:30:00Z', '${dd}T09:40:00Z'); exception when others then raise exception '%', sqlstate; end $$`)).catch((e: any) => String(e.message))
    expect(code).toMatch(/23P01/)
  })
  it('allows blocks that only touch, and lets an entry be edited without clashing with itself', async () => {
    const dd = day(nextDay() + 1)
    const a = (await time(dd, '09:00', '10:00')).rows[0].id
    expect(await ctx.fails(time(dd, '10:00', '11:00'))).toBeNull()
    expect(await ctx.fails(time(dd, '08:00', '09:00'))).toBeNull()
    expect(await ctx.fails(as((q) => q(`update time_entries set note = 'edited' where id = '${a}'`)))).toBeNull()
    expect(await ctx.fails(as((q) => q(`update time_entries set end_at = '${dd}T10:30:00Z' where id = '${a}'`)))).toMatch(/time_entry_overlap/)
    expect(await ctx.fails(as((q) => q(`update time_entries set end_at = '${dd}T09:30:00Z' where id = '${a}'`)))).toBeNull()
  })
  it('handles a block that crosses midnight as one entry', async () => {
    const dd = day(nextDay() + 1)
    const next = day(d + 2)
    await as((q) => q(`insert into time_entries(category, start_at, end_at) values ('sleep', '${dd}T22:00:00Z', '${next}T06:00:00Z')`))
    expect(await ctx.fails(time(dd, '23:00', '23:30'))).toMatch(/time_entry_overlap/)
    expect(await ctx.fails(time(next, '05:00', '06:30'))).toMatch(/time_entry_overlap/)
    expect(await ctx.fails(time(next, '06:00', '07:00'))).toBeNull()
  })
  it('keeps one person\'s blocks out of the way of another\'s', async () => {
    const dd = day(nextDay() + 1)
    await time(dd, '09:00', '10:00')
    expect(await ctx.fails(ctx.asUser(V, (q: any) => q(`insert into time_entries(start_at, end_at) values ('${dd}T09:00:00Z', '${dd}T10:00:00Z')`)))).toBeNull()
  })
})

describe('time_entries: the running timer', () => {
  // A running timer counts as busy from its start until now, so these use starts close to now.
  const ago = (min: number) => `now() - interval '${min} minutes'`
  const clear = (u = U) => ctx.asUser(u, (q: any) => q(`delete from time_entries where end_at is null`))
  it('refuses a second running timer for the same person, and lets another person have their own', async () => {
    await clear()
    await as((q) => q(`insert into time_entries(start_at) values (${ago(60)})`))
    expect(await ctx.fails(as((q) => q(`insert into time_entries(start_at) values (${ago(30)})`)))).toMatch(/time_entry_overlap|unique|duplicate/)
    expect(await ctx.fails(ctx.asUser(V, (q: any) => q(`insert into time_entries(start_at) values (${ago(30)})`)))).toBeNull()
    await clear()
    await clear(V)
  })
  it('has a unique index of its own behind the trigger (two devices racing past it still cannot both run)', async () => {
    await ctx.db.exec(`begin; set local session_replication_role = replica;
      insert into time_entries(user_id, start_at) values ('${V}', now() - interval '2 hours');`)
    let msg = ''
    try { await ctx.db.exec(`insert into time_entries(user_id, start_at) values ('${V}', now() - interval '1 hour');`) } catch (e: any) { msg = String(e.message) }
    await ctx.db.exec('rollback')
    expect(msg).toMatch(/time_entries_one_running_uq|unique|duplicate/)
  })
  it('treats a running timer as busy until now, so a block inside its span is refused', async () => {
    await clear()
    await as((q) => q(`insert into time_entries(start_at) values (${ago(120)})`))
    expect(await ctx.fails(as((q) => q(`insert into time_entries(start_at, end_at) values (${ago(90)}, ${ago(60)})`)))).toMatch(/time_entry_overlap/)
    expect(await ctx.fails(as((q) => q(`insert into time_entries(start_at, end_at) values (${ago(180)}, ${ago(121)})`)))).toBeNull() // earlier than the timer: fine
    const run = (await as((q) => q(`select id from time_entries where end_at is null`))).rows[0].id
    expect(await ctx.fails(as((q) => q(`update time_entries set end_at = ${ago(60)} where id = '${run}'`)))).toBeNull() // stopping it frees the clock
    expect(await ctx.fails(as((q) => q(`insert into time_entries(start_at) values (${ago(30)})`)))).toBeNull() // a new one may start
    await clear()
  })
})

describe('isolation', () => {
  it("another person cannot read, change or delete a person's entries or categories", async () => {
    const dd = day(nextDay() + 1)
    const id = (await time(dd, '09:00', '10:00')).rows[0].id
    const cat = (await as((q) => q(`insert into time_categories(name) values ('Private ${dd}') returning id`))).rows[0].id
    const seen: any = await ctx.asUser(V, (q: any) => q(`select id from time_entries where id = '${id}' union all select id from time_categories where id = '${cat}'`))
    expect(seen.rows).toEqual([])
    await ctx.asUser(V, (q: any) => q(`update time_entries set note = 'x' where id = '${id}'`))
    await ctx.asUser(V, (q: any) => q(`delete from time_entries where id = '${id}'`))
    expect((await as((q) => q(`select note from time_entries where id = '${id}'`))).rows).toEqual([{ note: '' }])
  })
  it('refuses an entry written for someone else', async () => {
    expect(await ctx.fails(as((q) => q(`insert into time_entries(user_id, start_at, end_at) values ('${V}', '2026-04-01T01:00:00Z', '2026-04-01T02:00:00Z')`)))).toMatch(/row-level security/)
  })
  it('the overlap function cannot be called by an app user', async () => {
    expect(await ctx.fails(as((q) => q(`select public.time_entries_no_overlap()`)))).toMatch(/permission denied/)
  })
})

describe('feature flags', () => {
  it('registers the Time Audit and Then vs Now module flags, on by default', async () => {
    const r = await ctx.db.query<{ key: string; default_value: boolean }>(`select key, default_value from feature_flags where key in ('module.time_audit', 'module.then_now') order by key`)
    expect(r.rows).toEqual([{ key: 'module.then_now', default_value: true }, { key: 'module.time_audit', default_value: true }])
  })
})

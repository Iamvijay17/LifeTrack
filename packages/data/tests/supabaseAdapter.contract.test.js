import { beforeEach, describe, expect, it } from 'vitest'
import { adapterContract, CONTRACT_USERS } from '../src/testing/adapterContract'
import { createMemorySupabase } from '../src/testing/memorySupabase'
import { createSupabaseAdapter } from '../src/supabaseAdapter'
import { setUserId } from '../src/session'

const { A, B } = CONTRACT_USERS
// The production adapter, driven through the fake Supabase client.
adapterContract({ describe, it, expect, beforeEach }, 'supabaseAdapter (over in-memory Supabase fake)', async () => {
  const client = createMemorySupabase()
  return { adapter: createSupabaseAdapter(client), as: setUserId, reset: async () => { for (const k of Object.keys(client.tables)) delete client.tables[k] } }
})

describe('supabaseAdapter specifics', () => {
  let client, adapter
  beforeEach(() => { client = createMemorySupabase(); adapter = createSupabaseAdapter(client); setUserId(A) })

  it('realtime events are filtered by ownership: B never hears about A\'s changes', async () => {
    const seenByB = [], seenByA = []
    setUserId(B); const offB = adapter.subscribe((t) => seenByB.push(t), () => {})
    setUserId(A); const offA = adapter.subscribe((t) => seenByA.push(t), () => {})
    await new Promise((r) => setTimeout(r, 5))
    await adapter.insert('tasks', [{ title: 'private', due_date: '2026-11-02' }])
    await new Promise((r) => setTimeout(r, 5))
    expect(seenByA).toContain('tasks')
    expect(seenByB).toEqual([])
    offA(); offB()
  })
  it('subscribe({ tables }) listens to those tables only, and to every table when none are given', async () => {
    const some = [], all = []
    const offSome = adapter.subscribe((t) => some.push(t), () => {}, { tables: ['tasks'] })
    const offAll = adapter.subscribe((t) => all.push(t), () => {})
    await new Promise((r) => setTimeout(r, 5))
    await adapter.insert('tasks', [{ title: 'a', due_date: '2026-11-02' }])
    await adapter.insert('notes', [{ title: 'n', body: 'x' }])
    await new Promise((r) => setTimeout(r, 5))
    expect(some).toEqual(['tasks'])
    expect(all).toEqual(expect.arrayContaining(['tasks', 'notes']))
    offSome(); offAll()
  })
  it('an unauthenticated client (anon) can read and write nothing', async () => {
    await adapter.insert('tasks', [{ title: 'x', due_date: '2026-11-02' }])
    setUserId(null)
    await expect(adapter.list('tasks')).rejects.toMatchObject({ message: expect.stringMatching(/permission|sign in/i) })
    await expect(adapter.insert('tasks', [{ title: 'y' }])).rejects.toBeTruthy()
  })
  it('pages with order + range, every page starting with the last row of the one before, and stops on a short page', async () => {
    await adapter.insert('tasks', Array.from({ length: 2000 }, (_, i) => ({ title: `t${i}`, due_date: '2026-11-02' })))
    const calls = []
    const spy = { ...client, from: (t) => { const q = client.from(t); const orig = q.range.bind(q); q.range = (a, b) => { calls.push([a, b]); return orig(a, b) }; return q } }
    const rows = await createSupabaseAdapter(spy).list('tasks')
    expect(rows).toHaveLength(2000)
    expect(calls).toEqual([[0, 999], [999, 1998], [1998, 2997]])
  })
  it('removeMany deletes a long id list in slices of 100 (the ids travel in the URL)', async () => {
    const rows = await adapter.insert('tasks', Array.from({ length: 250 }, (_, i) => ({ title: `t${i}`, due_date: '2026-11-02' })))
    const sizes = []
    const spy = { ...client, from: (t) => { const q = client.from(t); const orig = q.in.bind(q); q.in = (c, v) => { sizes.push(v.length); return orig(c, v) }; return q } }
    await createSupabaseAdapter(spy).removeMany('tasks', rows.map((r) => r.id))
    expect(sizes).toEqual([100, 100, 50])
    expect(await adapter.list('tasks')).toEqual([])
    sizes.length = 0
    await createSupabaseAdapter(spy).removeMany('tasks', [])
    expect(sizes).toEqual([]) // nothing to delete: no request at all
  })
  it('a delete that RLS quietly refuses (row visible, 0 rows deleted) is an error, not a success', async () => {
    const [row] = await adapter.insert('tasks', [{ title: 'locked', due_date: '2026-11-02' }])
    const refusing = { ...client, from: (t) => { const q = client.from(t); q.delete = () => { q.filters.push(() => false); return q }; return q } } // deletes nothing and reports 0 rows, like a restrictive policy
    const locked = createSupabaseAdapter(refusing)
    await expect(locked.remove('tasks', row.id)).rejects.toMatchObject({ code: '42501', message: expect.stringMatching(/locked/) })
    await expect(locked.removeMany('tasks', [row.id])).rejects.toMatchObject({ code: '42501' })
    expect(await adapter.list('tasks')).toHaveLength(1)
    await adapter.remove('tasks', 'already-gone') // a row that is simply not there any more is fine
  })
  // What another device does between two pages. `change` runs before every page but the first.
  const listWhile = (change) => {
    let pages = 0
    const spy = { ...client, from: (t) => { const q = client.from(t); const orig = q.range.bind(q); q.range = (a, b) => { if (pages++) change(pages); return orig(a, b) }; return q } }
    return createSupabaseAdapter(spy).list('tasks')
  }
  const store = () => client.tables.tasks
  it('a row deleted while the pages are read does not hide another one: it starts again', async () => {
    await adapter.insert('tasks', Array.from({ length: 1500 }, (_, i) => ({ title: `t${i}`, due_date: '2026-11-02' })))
    const first = (await adapter.list('tasks'))[0].id
    const rows = await listWhile((n) => { if (n === 2) store().splice(store().findIndex((r) => r.id === first), 1) })
    expect(rows).toHaveLength(1499)
    expect(new Set(rows.map((r) => r.id)).size).toBe(1499)
  })
  it('a list that never stands still ends after a few tries, with every row once', async () => {
    await adapter.insert('tasks', Array.from({ length: 1500 }, (_, i) => ({ title: `t${i}`, due_date: '2026-11-02' })))
    const base = store()[0]
    const rows = await listWhile((n) => store().push({ ...base, id: `new-${n}`, created_at: '2000-01-01T00:00:00Z' }))
    expect(rows.length).toBeGreaterThanOrEqual(1500)
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
  })
  it('count is the number the database gives, not the length of a page', async () => {
    await adapter.insert('tasks', Array.from({ length: 1200 }, (_, i) => ({ title: `t${i}`, due_date: '2026-11-02' })))
    expect(await adapter.count('tasks')).toBe(1200)
  })
  it('application_history is paged by changed_at (it has no created_at)', async () => {
    const order = []
    const spy = { ...client, from: (t) => { const q = client.from(t); const o = q.order.bind(q); q.order = (c, x) => { order.push(c); return o(c, x) }; return q } }
    await createSupabaseAdapter(spy).list('application_history')
    expect(order).toEqual(['changed_at', 'id'])
  })
  it('a request that was given up on is cut off: every kind passes the signal on, in the place supabase-js wants it', async () => {
    const [row] = await adapter.insert('tasks', [{ title: 'a', due_date: '2026-11-02' }])
    const seen = []
    // supabase-js has abortSignal() on the query, not on what single() returns.
    const strict = { ...client, from: (t) => { const q = client.from(t); const orig = q.abortSignal.bind(q); q.abortSignal = (s) => { if (q.one) throw new TypeError('abortSignal is not a function'); seen.push(s); return orig(s) }; return q } }
    const over = createSupabaseAdapter(strict)
    const { signal } = new AbortController()
    await over.get('tasks', row.id, { signal })
    await over.find('tasks', { title: 'a' }, { signal })
    await over.insert('tasks', [{ title: 'b', due_date: '2026-11-02' }], { signal })
    await over.upsert('tasks', [{ id: row.id, title: 'c', due_date: '2026-11-02' }], { signal })
    const now = await over.update('tasks', row.id, { title: 'd' }, { signal })
    const last = await over.update('tasks', row.id, { title: 'e' }, { ifUpdatedAt: now.updated_at, signal })
    await over.remove('tasks', row.id, { ifUpdatedAt: last.updated_at, signal })
    await over.remove('tasks', 'gone', { signal }) // and the look whether it is really gone
    await over.removeMany('tasks', ['gone'], { signal })
    expect(seen).toHaveLength(11)
    expect(new Set(seen)).toEqual(new Set([signal]))
    const given = AbortSignal.abort()
    await expect(over.insert('tasks', [{ title: 'late', due_date: '2026-11-02' }], { signal: given })).rejects.toMatchObject({ message: expect.stringMatching(/abort/i) })
    expect((await adapter.list('tasks')).map((t) => t.title)).toEqual(['b'])
  })
  it('a rejected write surfaces a friendly AppError (code kept, no internals leaked)', async () => {
    await adapter.insert('habit_logs', [{ habit_id: 'h', log_date: '2026-11-02' }])
    const e = await adapter.insert('habit_logs', [{ habit_id: 'h', log_date: '2026-11-02' }]).catch((x) => x)
    expect(e.name).toBe('AppError')
    expect(e.code).toBe('23505')
    expect(e.message).toBe('That record already exists.')
  })
})

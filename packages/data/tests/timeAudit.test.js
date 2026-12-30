import { beforeEach, describe, expect, it } from 'vitest'
import { createApi } from '../src/api'
import { createMemorySupabase } from '../src/testing/memorySupabase'
import { createSupabaseAdapter } from '../src/supabaseAdapter'
import { withSchemaValidation } from '../src/validatingAdapter'
import { setUserId } from '../src/session'
import { insertSchemas, updateSchemas } from '@lifetrack/schemas'
import { entryFromLocal } from '@lifetrack/core/timeAudit'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const TZ = 'Asia/Kolkata'
const NOW = Date.parse('2026-12-15T12:00:00+05:30')
const block = (from, to, x = {}) => ({ ...entryFromLocal({ date: '2026-12-15', startTime: from, endTime: to }, TZ), category: 'work', ...x })
const T = (hhmm) => Date.parse(`2026-12-15T${hhmm}:00+05:30`)

function makeStore(adapter) {
  const cache = new Map()
  const rows = (t) => cache.get(t) ?? []
  const merge = (t, incoming) => {
    const cur = [...rows(t)]
    for (const r of incoming) { const i = cur.findIndex((x) => x.id === r.id); if (i >= 0) cur[i] = r; else cur.push(r) }
    cache.set(t, cur)
  }
  const one = (input, out) => (Array.isArray(input) ? out : out[0])
  return {
    peek: rows,
    load: async (t) => { if (!cache.has(t)) cache.set(t, await adapter.list(t)) },
    refetch: async (t) => { cache.set(t, await adapter.list(t)) },
    insert: async (t, input) => { const out = await adapter.insert(t, Array.isArray(input) ? input : [input]); merge(t, out); return one(input, out) },
    update: async (t, id, patch) => { const r = await adapter.update(t, id, patch); merge(t, [r]); return r },
    remove: async (t, id) => { await adapter.remove(t, id); cache.set(t, rows(t).filter((r) => r.id !== id)) },
    clear: () => cache.clear(),
  }
}

let client, store, api
beforeEach(() => {
  client = createMemorySupabase()
  setUserId(A)
  const adapter = withSchemaValidation(createSupabaseAdapter(client), { insertSchemas, updateSchemas })
  store = makeStore(adapter)
  api = createApi(store)
})
const dump = (t) => client.dump(t)
const save = (from, to, x = {}, opts = {}) => api.saveTimeEntry(null, block(from, to, x), { nowMs: NOW, tz: TZ, ...opts })

describe('saving an entry', () => {
  it('stores a valid block with its defaults and trimmed note', async () => {
    const e = await save('09:00', '10:30', { note: '  standup  ' })
    expect(e).toMatchObject({ category: 'work', custom_category_id: null, note: 'standup', source: 'manual', user_id: A })
    expect(e.end_at).toBe(new Date(T('10:30')).toISOString())
  })
  it('refuses the first problem in words and writes nothing', async () => {
    await expect(save('09:00', '09:00')).rejects.toThrow(/future/) // the same time again means the next day
    await expect(api.saveTimeEntry(null, { start_at: new Date(T('10:00')).toISOString(), end_at: new Date(T('09:00')).toISOString() }, { nowMs: NOW })).rejects.toThrow(/after it starts/)
    expect(dump('time_entries')).toHaveLength(0)
  })
  it('refuses a block in the future, and a "custom" block without a real category', async () => {
    await expect(save('13:00', '14:00')).rejects.toThrow(/future/)
    await expect(save('09:00', '10:00', { category: 'custom', custom_category_id: null })).rejects.toThrow(/category/i)
    await expect(save('09:00', '10:00', { category: 'custom', custom_category_id: '33333333-3333-4333-8333-333333333333' })).rejects.toThrow(/no longer exists/)
    expect(dump('time_entries')).toHaveLength(0)
  })
  it('keeps a block that crosses midnight as one entry', async () => {
    const e = await api.saveTimeEntry(null, { ...entryFromLocal({ date: '2026-12-14', startTime: '23:00', endTime: '01:00' }, TZ), category: 'sleep' }, { nowMs: NOW })
    expect(e.end_at).toBe(new Date(Date.parse('2026-12-15T01:00:00+05:30')).toISOString())
  })
  it('edits an entry without clashing with itself', async () => {
    const e = await save('09:00', '10:00')
    const e2 = await api.saveTimeEntry(e, { start_at: e.start_at, end_at: new Date(T('10:30')).toISOString(), note: 'longer' }, { nowMs: NOW })
    expect(e2).toMatchObject({ id: e.id, note: 'longer' })
    expect(dump('time_entries')).toHaveLength(1)
  })
})

describe('overlaps', () => {
  it('refuses an overlapping block with the clashing entry and the free time attached', async () => {
    await save('09:00', '10:00')
    const err = await save('09:30', '11:00').catch((e) => e)
    expect(err.code).toBe('23P01')
    expect(err.message).toMatch(/already logged as Work \(9:00 AM to 10:00 AM\)/)
    expect(err.overlaps).toHaveLength(1)
    expect(err.fit).toEqual({ start_at: new Date(T('10:00')).toISOString(), end_at: new Date(T('11:00')).toISOString() })
    expect(dump('time_entries')).toHaveLength(1)
  })
  it('allows blocks that only touch', async () => {
    await save('09:00', '10:00')
    await save('10:00', '11:00', { category: 'personal' })
    expect(dump('time_entries')).toHaveLength(2)
  })
  it('shortens the new block to the free time when asked, and only then', async () => {
    await save('09:00', '10:00')
    const e = await save('09:30', '11:00', { category: 'personal' }, { fit: true })
    expect([e.start_at, e.end_at]).toEqual([new Date(T('10:00')).toISOString(), new Date(T('11:00')).toISOString()])
  })
  it('cannot fit a block that is entirely covered', async () => {
    await save('09:00', '11:00')
    const err = await save('09:30', '10:30', {}, { fit: true }).catch((e) => e)
    expect(err.code).toBe('23P01')
    expect(err.fit).toBeNull()
  })
  it('turns a clash the cache did not know about (another device) into a friendly refusal and refreshes', async () => {
    await save('08:00', '08:30') // loads the cache
    const other = createApi(makeStore(createSupabaseAdapter(client)))
    await other.saveTimeEntry(null, block('09:00', '10:00'), { nowMs: NOW })
    const err = await save('09:15', '09:45').catch((e) => e)
    expect(err.code).toBe('23P01')
    expect(err.message).toMatch(/somewhere else/)
    expect(store.peek('time_entries')).toHaveLength(2) // refreshed
  })
  it("never sees another person's entries", async () => {
    await save('09:00', '10:00')
    setUserId(B)
    store.clear()
    await save('09:00', '10:00')
    expect(dump('time_entries')).toHaveLength(2)
  })
})

describe('the timer', () => {
  const startAt = (hhmm, x) => api.startTimer({ category: 'work' }, { nowMs: T(hhmm), ...x })
  it('starts a running entry stamped now, marked as a timer', async () => {
    const r = await startAt('09:00')
    expect(r).toMatchObject({ end_at: null, source: 'timer', category: 'work' })
    expect(r.start_at).toBe(new Date(T('09:00')).toISOString())
  })
  it('does not start a second timer, and stops nothing silently', async () => {
    const r = await startAt('09:00')
    await expect(startAt('09:30')).rejects.toThrow(/already running/)
    expect(store.peek('time_entries').find((e) => e.id === r.id).end_at).toBeNull()
    expect(dump('time_entries')).toHaveLength(1)
  })
  it('stops the running one and starts the next when asked to', async () => {
    const r = await startAt('09:00')
    const n = await api.startTimer({ category: 'personal' }, { stopCurrent: true, nowMs: T('09:30') })
    expect(store.peek('time_entries').find((e) => e.id === r.id).end_at).toBe(new Date(T('09:30')).toISOString())
    expect(n).toMatchObject({ end_at: null, category: 'personal' })
  })
  it('stopping ends it now', async () => {
    const r = await startAt('09:00')
    const done = await api.stopTimer(r, { nowMs: T('10:15'), note: ' deep work ' })
    expect(done).toMatchObject({ end_at: new Date(T('10:15')).toISOString(), note: 'deep work' })
  })
  it('refuses a block logged by hand over the time a timer is running', async () => {
    await startAt('09:00')
    const err = await api.saveTimeEntry(null, block('10:00', '10:30', { category: 'personal' }), { nowMs: NOW, tz: TZ }).catch((e) => e)
    expect(err.code).toBe('23P01')
    expect(err.message).toMatch(/Work \(9:00 AM to now\)/)
  })
  it('removes a timer stopped in the same instant instead of saving an empty block', async () => {
    const r = await startAt('09:00')
    expect(await api.stopTimer(r, { nowMs: T('09:00') })).toBeNull()
    expect(dump('time_entries')).toHaveLength(0)
  })
  it('cuts a forgotten timer at 24 hours', async () => {
    const r = await api.startTimer({ category: 'work' }, { nowMs: Date.parse('2026-12-13T09:00:00+05:30') })
    const done = await api.stopTimer(r, { nowMs: NOW })
    expect(Date.parse(done.end_at) - Date.parse(done.start_at)).toBe(24 * 3600_000)
  })
  it("refuses to start inside an entry that is already logged", async () => {
    await save('09:00', '10:00')
    await expect(startAt('09:30')).rejects.toThrow(/already logged/)
  })
  it('the database refuses a second running timer even when the cache did not know', async () => {
    await startAt('09:00')
    const other = createApi(makeStore(createSupabaseAdapter(client)))
    store.clear() // this device never saw it ... but the load fetches it; so race by inserting directly
    await expect(client.from('time_entries').insert({ category: 'work', start_at: new Date(T('09:30')).toISOString(), end_at: null })).resolves.toMatchObject({ error: { code: '23P01' } })
    expect(other).toBeTruthy()
  })
})

describe('categories', () => {
  it('creates, renames and refuses duplicates in any case, including the built-in names', async () => {
    const c = await api.saveCategory(null, { name: ' Reading ', color: '#22c55e', productive: true })
    expect(c).toMatchObject({ name: 'Reading', color: '#22c55e', productive: true, archived: false })
    await expect(api.saveCategory(null, { name: 'reading' })).rejects.toThrow(/already exists/)
    await expect(api.saveCategory(null, { name: 'work' })).rejects.toThrow(/already exists/)
    expect((await api.saveCategory(c, { name: 'Books', color: '#22c55e', productive: false })).name).toBe('Books')
  })
  it('files an entry under a custom category', async () => {
    const c = await api.saveCategory(null, { name: 'Reading', productive: true })
    const e = await api.saveTimeEntry(null, { ...block('09:00', '10:00'), category: 'custom', custom_category_id: c.id }, { nowMs: NOW })
    expect(e).toMatchObject({ category: 'custom', custom_category_id: c.id })
  })
  it('refuses to delete a category entries use (archive it), and deletes an unused one', async () => {
    const c = await api.saveCategory(null, { name: 'Reading' })
    await api.saveTimeEntry(null, { ...block('09:00', '10:00'), category: 'custom', custom_category_id: c.id }, { nowMs: NOW })
    await expect(api.deleteCategory(c)).rejects.toThrow(/Archive it instead/)
    expect((await api.archiveCategory(c)).archived).toBe(true)
    const u = await api.saveCategory(null, { name: 'Unused' })
    await api.deleteCategory(u)
    expect(dump('time_categories').map((x) => x.name)).toEqual(['Reading'])
  })
  it('the database also restricts the delete (an old cache cannot bypass it)', async () => {
    const c = await api.saveCategory(null, { name: 'Reading' })
    await api.saveTimeEntry(null, { ...block('09:00', '10:00'), category: 'custom', custom_category_id: c.id }, { nowMs: NOW })
    await expect(store.remove('time_categories', c.id)).rejects.toMatchObject({ code: '23503' })
  })
})

describe('deleting', () => {
  it('removes the entry', async () => {
    const e = await save('09:00', '10:00')
    await api.deleteTimeEntry(e.id)
    expect(dump('time_entries')).toHaveLength(0)
  })
})

describe('saving an edit form', () => {
  it('an entry: a new note keeps the times moved on another device, and no change sends nothing', async () => {
    const e = await save('09:00', '10:00', { note: 'a' })
    const form = { category: 'work', custom_category_id: null, note: 'a', start_at: e.start_at, end_at: e.end_at }
    const other = createApi(makeStore(createSupabaseAdapter(client)))
    await other.saveTimeEntry(e, block('11:00', '12:00', { note: 'a' }), { nowMs: NOW })
    await api.saveTimeEntry(e, { ...form, note: 'b' }, { nowMs: NOW, before: form })
    expect(dump('time_entries')[0]).toMatchObject({ note: 'b', start_at: new Date(T('11:00')).toISOString(), end_at: new Date(T('12:00')).toISOString() })
    expect(await api.saveTimeEntry(e, form, { nowMs: NOW, before: form })).toBe(e)
  })
  it('a category: a new name keeps the colour changed on another device, and no change sends nothing', async () => {
    const c = await api.saveCategory(null, { name: 'Garden', color: '#111111', productive: false })
    await createApi(makeStore(createSupabaseAdapter(client))).saveCategory(c, { name: 'Garden', color: '#222222', productive: false })
    await api.saveCategory(c, { name: 'Yard', color: '#111111', productive: false })
    expect(dump('time_categories')[0]).toMatchObject({ name: 'Yard', color: '#222222' })
    expect(await api.saveCategory(c, { name: 'Garden', color: '#111111', productive: false })).toBe(c)
  })
})

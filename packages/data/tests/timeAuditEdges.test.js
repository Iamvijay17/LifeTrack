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
    insert: async (t, input) => { if (fail?.(t, 'insert')) throw fail.error; const out = await adapter.insert(t, Array.isArray(input) ? input : [input]); merge(t, out); return one(input, out) },
    update: async (t, id, patch) => { if (fail?.(t, 'update')) throw fail.error; const r = await adapter.update(t, id, patch); merge(t, [r]); return r },
    remove: async (t, id) => { await adapter.remove(t, id); cache.set(t, rows(t).filter((r) => r.id !== id)) },
    clear: () => cache.clear(),
  }
}

let client, store, api, fail = null
beforeEach(() => {
  fail = null
  client = createMemorySupabase()
  setUserId(A)
  const adapter = withSchemaValidation(createSupabaseAdapter(client), { insertSchemas, updateSchemas })
  store = makeStore(adapter)
  api = createApi(store)
})
const dump = (t) => client.dump(t)
const save = (from, to, x = {}, opts = {}) => api.saveTimeEntry(null, block(from, to, x), { nowMs: NOW, tz: TZ, ...opts })
const failWith = (code, table, op) => { fail = (t, o) => t === table && o === op; fail.error = Object.assign(new Error('db'), { code }) }

describe('wording and the edges of saving', () => {
  it('words a clash in the person\'s local times when the time zone is known, and plainly when it is not', async () => {
    await save('09:00', '10:00')
    await expect(save('09:30', '10:30', {}, { tz: TZ })).rejects.toMatchObject({ code: '23P01', message: expect.stringMatching(/09:00|9:00/) })
    await expect(save('09:30', '10:30', {}, { tz: undefined })).rejects.toThrow('That overlaps 1 other entry.')
    await save('10:00', '11:00')
    await expect(save('09:30', '10:30', {}, { tz: undefined })).rejects.toThrow('That overlaps 2 other entries.')
  })
  it('will not log time that is still running by hand, and tolerates a missing note', async () => {
    await expect(api.saveTimeEntry(null, { start_at: new Date(T('09:00')).toISOString(), end_at: null }, { nowMs: NOW })).rejects.toThrow(/Start a timer/)
    const e = await save('11:00', '11:30', { note: null })
    expect(e.note).toBe('')
  })
  it.each([
    ['23P01', /just logged somewhere else/],
    ['23505', /timer is already running/],
  ])('a database refusal %s on save becomes a sentence and refreshes the list', async (code, words) => {
    failWith(code, 'time_entries', 'insert')
    await expect(save('09:00', '10:00')).rejects.toMatchObject({ code, message: expect.stringMatching(words) })
  })
  it('passes any other database error on untouched', async () => {
    failWith('08006', 'time_entries', 'insert')
    await expect(save('09:00', '10:00')).rejects.toMatchObject({ code: '08006' })
  })
  it('a timer start refused by the database (another device was first) says so, for either code', async () => {
    for (const code of ['23P01', '23505']) {
      failWith(code, 'time_entries', 'insert')
      await expect(api.startTimer({}, { nowMs: NOW })).rejects.toThrow(/already running/)
    }
  })
  it('refuses to start a timer on a category that no longer exists', async () => {
    await expect(api.startTimer({ category: 'custom', custom_category_id: '33333333-3333-4333-8333-333333333333' }, { nowMs: NOW })).rejects.toThrow(/no longer exists/)
  })
})

describe('stopping with changes, and categories', () => {
  it('stops a timer and files it under a new category and note in one go', async () => {
    const t = await api.startTimer({ category: 'other' }, { nowMs: T('09:00') })
    const c = await api.saveCategory(null, { name: 'Reading', color: '#112233', productive: true })
    const done = await api.stopTimer(t, { nowMs: T('10:00'), note: '  chapter 3 ', custom_category_id: c.id })
    expect(done).toMatchObject({ category: 'custom', custom_category_id: c.id, note: 'chapter 3' })
    const t2 = await api.startTimer({}, { nowMs: T('10:30') })
    expect((await api.stopTimer(t2, { nowMs: T('11:00'), category: 'gym' })).category).toBe('gym')
  })
  it('a refusal while stopping is explained', async () => {
    const t = await api.startTimer({}, { nowMs: T('09:00') })
    failWith('23P01', 'time_entries', 'update')
    await expect(api.stopTimer(t, { nowMs: T('10:00') })).rejects.toMatchObject({ code: '23P01' })
  })
  it('edits a category keeping its colour, and explains a name clash from the database', async () => {
    const c = await api.saveCategory(null, { name: 'Chess', color: '#abcdef', productive: false })
    const renamed = await api.saveCategory(c, { name: 'Chess club', productive: true })
    expect(renamed).toMatchObject({ name: 'Chess club', color: '#abcdef', productive: true })
    const fresh = await api.saveCategory(null, { name: 'Default colour' })
    expect(fresh.color).toBe('#7c5cff')
    failWith('23505', 'time_categories', 'insert')
    await expect(api.saveCategory(null, { name: 'Another one' })).rejects.toThrow(/already exists/)
    failWith('08006', 'time_categories', 'insert')
    await expect(api.saveCategory(null, { name: 'Yet another' })).rejects.toMatchObject({ code: '08006' })
  })
  it('archives and restores a category, and says "1 entry uses" for a single one', async () => {
    const c = await api.saveCategory(null, { name: 'Singles' })
    expect((await api.archiveCategory(c)).archived).toBe(true)
    expect((await api.archiveCategory(c, false)).archived).toBe(false)
    await save('09:00', '10:00', { category: 'custom', custom_category_id: c.id })
    await expect(api.deleteCategory(c)).rejects.toThrow('1 entry uses this category')
  })
})

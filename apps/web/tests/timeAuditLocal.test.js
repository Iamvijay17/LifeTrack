import { beforeEach, describe, expect, it } from 'vitest'
import { localAdapter as localDb } from '@/services/localAdapter'
import { db } from '@/services/db'
import { setUserId } from '@/services/session'
import * as store from '@/hooks/store'
import { buildExport, importBackup, parseBackup } from '@/services/backup'
import { toAppError } from '@/services/errors'

const at = (h, m = 0) => new Date(Date.UTC(2026, 11, 15, h, m)).toISOString()
const block = (from, to, x = {}) => ({ category: 'work', start_at: at(...[].concat(from)), end_at: at(...[].concat(to)), ...x })

beforeEach(() => {
  localStorage.clear()
  setUserId('user-a')
})

describe('the local backend mirrors the Time Audit tables', () => {
  it('refuses overlapping blocks (like the trigger) but allows blocks that touch, and edits without clashing with itself', async () => {
    const [a] = await localDb.insert('time_entries', [block(9, 10)])
    await expect(localDb.insert('time_entries', [block([9, 30], 11)])).rejects.toMatchObject({ code: '23P01' })
    await localDb.insert('time_entries', [block(10, 11, { category: 'personal' })])
    await localDb.update('time_entries', a.id, { end_at: at(9, 45) })
    await expect(localDb.update('time_entries', a.id, { end_at: at(10, 30) })).rejects.toMatchObject({ code: '23P01' })
    expect(toAppError(await localDb.insert('time_entries', [block([9, 30], 11)]).catch((e) => e)).message).toMatch(/already logged/)
  })
  it('allows only one running timer', async () => {
    await localDb.insert('time_entries', [{ category: 'work', start_at: at(1), end_at: null }])
    await expect(localDb.insert('time_entries', [{ category: 'work', start_at: at(2), end_at: null }])).rejects.toMatchObject({
      code: expect.stringMatching(/23505|23P01/),
    })
  })
  it("never counts another person's entries", async () => {
    await localDb.insert('time_entries', [block(9, 10)])
    setUserId('user-b')
    await localDb.insert('time_entries', [block(9, 10)])
    expect(await localDb.list('time_entries')).toHaveLength(1)
  })
  it('keeps a custom category that entries use (restrict), and deletes an unused one', async () => {
    const [c] = await localDb.insert('time_categories', [{ name: 'Reading' }])
    const [u] = await localDb.insert('time_categories', [{ name: 'Unused' }])
    await localDb.insert('time_entries', [block(9, 10, { category: 'custom', custom_category_id: c.id })])
    await expect(localDb.remove('time_categories', c.id)).rejects.toMatchObject({ code: '23503' })
    await localDb.remove('time_categories', u.id)
    expect((await localDb.list('time_categories')).map((x) => x.name)).toEqual(['Reading'])
  })
  it('backs up and restores them, reusing a category of the same name', async () => {
    store.resetStore()
    const c = await store.insert('time_categories', { name: 'Reading', color: '#22c55e' })
    await store.insert('time_entries', block(9, 10, { category: 'custom', custom_category_id: c.id, note: 'book' }))
    const file = JSON.stringify(await buildExport())
    expect(JSON.parse(file).tables.time_entries).toHaveLength(1)
    store.resetStore()
    setUserId('user-c')
    const mine = await store.insert('time_categories', { name: 'Reading' })
    await importBackup(parseBackup(file))
    const entries = await db.list('time_entries')
    expect(entries).toHaveLength(1)
    expect(entries[0].custom_category_id).toBe(mine.id) // remapped to the category that already existed
    expect(await db.list('time_categories')).toHaveLength(1)
  })
})

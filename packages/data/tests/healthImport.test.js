import { describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api'

const makeStore = (rpc) => ({ rpc: vi.fn(rpc), patch: vi.fn(), patchGroup: vi.fn() })
const DAYS = [{ date: '2026-12-20', steps: 8000 }]

describe('importHealth', () => {
  it('sends the plan in one call and updates the caches with the rows that changed', async () => {
    const day = { id: 'h1', steps: 8000 }
    const nap = { id: 's1' }
    const store = makeStore(async () => ({ days: [day], sessions: [nap], removed: ['s2'] }))
    const sessions = { save: [{ id: 'r1' }], remove: ['r2'] }
    await createApi(store).importHealth(DAYS, sessions)
    expect(store.rpc).toHaveBeenCalledExactlyOnceWith('import_health', { p_days: DAYS, p_sessions: sessions })
    expect(store.patch).toHaveBeenCalledWith('health_logs', [day])
    const [table, matches, rows] = store.patchGroup.mock.calls[0]
    expect([table, matches(nap), matches({ id: 's2' }), matches({ id: 's3' }), rows]).toEqual(['sleep_sessions', true, true, false, [nap]])
  })
  it('leaves the caches alone when nothing changed', async () => {
    const store = makeStore(async () => ({ days: [], sessions: [], removed: [] }))
    await createApi(store).importHealth(DAYS)
    expect(store.patch).not.toHaveBeenCalled()
    expect(store.patchGroup).not.toHaveBeenCalled()
  })
  it.each(['PGRST202', '42883'])('names the migration to run when the function is missing (%s)', async (code) => {
    const store = makeStore(async () => { throw Object.assign(new Error('no function'), { code }) })
    await expect(createApi(store).importHealth(DAYS)).rejects.toThrow(/0042_health_import\.sql/)
  })
  it('passes any other error on', async () => {
    const store = makeStore(async () => { throw new Error('offline') })
    await expect(createApi(store).importHealth(DAYS)).rejects.toThrow('offline')
  })
})

import { describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api'

const entry = { id: 'w1', log_date: '2026-11-02', amount_ml: 250 }
const makeStore = () => ({
  rpc: vi.fn(async (_name, args) => ({ entry: { ...entry, amount_ml: args.p_ml, log_time: args.p_time }, health: { id: 'h1', water_ml: args.p_ml } })),
  patch: vi.fn(),
  patchGroup: vi.fn(),
})

describe('editWaterLog', () => {
  it('changes the entry and the day total together, and updates both caches', async () => {
    const store = makeStore()
    const out = await createApi(store).editWaterLog(entry, 300, '10:00')
    expect(store.rpc).toHaveBeenCalledWith('update_water_log', { p_id: 'w1', p_ml: 300, p_time: '10:00' })
    expect(out.amount_ml).toBe(300)
    const [table, matches, rows] = store.patchGroup.mock.calls[0]
    expect([table, matches(entry), matches({ id: 'other' }), rows]).toEqual(['water_logs', true, false, [out]])
    expect(store.patch).toHaveBeenCalledWith('health_logs', [{ id: 'h1', water_ml: 300 }])
  })
  it('sends no time when none is given', async () => {
    const store = makeStore()
    await createApi(store).editWaterLog(entry, 100)
    expect(store.rpc.mock.calls[0][1].p_time).toBeNull()
  })
  it.each([0, -1, 5001, 1.5])('refuses %s ml without calling the database', async (ml) => {
    const store = makeStore()
    await expect(createApi(store).editWaterLog(entry, ml)).rejects.toThrow(/1 and 5000/)
    expect(store.rpc).not.toHaveBeenCalled()
  })
})

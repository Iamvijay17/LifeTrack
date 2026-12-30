import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { createApi } from '@lifetrack/data'
import { createQueryStore, tableKey, type DbAdapter , type Row } from '../src/data/queryStore'

const setup = () => {
  const qc = new QueryClient()
  let n = 0
  const tables: Record<string, any[]> = { tasks: [{ id: 'a', title: 'one' }], study_sessions: [] }
  const db: DbAdapter = {
    list: vi.fn(async (t) => [...(tables[t] ?? [])]),
    insert: vi.fn(async (t, rows) => rows.map((r: any) => { const row = { id: 'n' + ++n, ...r }; (tables[t] ??= []).push(row); return row as any })),
    update: vi.fn(async (t, id, patch) => { const r = tables[t].find((x) => x.id === id); Object.assign(r, patch); return { ...r } }),
    upsert: vi.fn(async (t, rows) => rows.map((r: any, i: number) => ({ id: 'u' + i, ...r }))),
    remove: vi.fn(async (t, id) => { tables[t] = tables[t].filter((x) => x.id !== id) }),
    removeMany: vi.fn(async (t, ids) => { tables[t] = tables[t].filter((x) => !ids.includes(x.id)) }),
    rpc: vi.fn(async () => ({ id: 'r' })),
  }
  return { qc, db, store: createQueryStore(db, qc), tables }
}

describe('query store (createApi contract)', () => {
  it('loads once, then serves the cache', async () => {
    const { db, store } = setup()
    await store.load('tasks'); await store.load('tasks')
    expect(db.list).toHaveBeenCalledTimes(1)
    expect(store.peek('tasks')).toHaveLength(1)
  })
  it('rpc returns the database result and patch/patchGroup update the cache without refetching', async () => {
    const { store, db } = setup()
    await store.load('health_logs'); await store.load('exercise_logs') // only loaded tables are patched (see the next test)
    ;(db.rpc as any).mockResolvedValueOnce({ id: 'w1', log_date: '2026-11-02', water_ml: 750 })
    const row = await store.rpc('add_water', { p_date: '2026-11-02', p_ml: 250 })
    store.patch('health_logs', [row as Row])
    expect(store.peek('health_logs')).toEqual([{ id: 'w1', log_date: '2026-11-02', water_ml: 750 }])
    store.patch('health_logs', [{ id: 'w1', log_date: '2026-11-02', water_ml: 1000 }])
    expect(store.peek('health_logs')).toHaveLength(1)
    expect(store.peek('health_logs')[0].water_ml).toBe(1000)
    store.patch('exercise_logs', [{ id: 'a', workout_id: 'w' }, { id: 'b', workout_id: 'other' }])
    store.patchGroup('exercise_logs', (r) => r.workout_id === 'w', [{ id: 'c', workout_id: 'w' }])
    expect(store.peek('exercise_logs').map((r) => r.id).sort()).toEqual(['b', 'c'])
    ;(db.rpc as any).mockRejectedValueOnce(new Error('offline'))
    await expect(store.rpc('add_savings', { p_goal: 'g', p_paise: 5 })).rejects.toThrow('offline')
    expect(store.peek('savings_goals')).toEqual([])
  })
  it('patches the cache from confirmed write responses only', async () => {
    const { store, qc, db } = setup()
    await store.load('tasks')
    const created = await store.insert('tasks', { title: 'two' })
    expect((created as any).id).toBe('n1')
    await store.update('tasks', 'a', { title: 'ONE' })
    expect(store.peek('tasks').map((r) => r.title)).toEqual(['ONE', 'two'])
    ;(db.insert as any).mockRejectedValueOnce(new Error('offline'))
    await expect(store.insert('tasks', { title: 'x' })).rejects.toThrow('offline')
    expect(qc.getQueryData<any[]>(tableKey('tasks'))).toHaveLength(2)
    await store.remove('tasks', 'a')
    expect(store.peek('tasks').map((r) => r.id)).toEqual(['n1'])
  })
  it('a write to a table that was never fetched leaves it unfetched, so the first load still brings every row', async () => {
    const { store, db, tables } = setup()
    tables.transactions = [{ id: 'old', amount_paise: 1 }]
    await store.insert('transactions', { amount_paise: 2 })
    store.patch('transactions', [{ id: 'x' }])
    expect(store.peek('transactions')).toEqual([])
    await store.load('transactions')
    expect(store.peek('transactions').map((r) => r.id)).toEqual(['old', 'n1'])
    expect(db.list).toHaveBeenCalledWith('transactions')
  })
  it('returns arrays for array input and single rows otherwise', async () => {
    const { store } = setup()
    expect(Array.isArray(await store.insert('tasks', [{ title: 'a' }, { title: 'b' }]))).toBe(true)
  })
  it('invalidates trigger-written tables', async () => {
    const { store, qc } = setup()
    const spy = vi.spyOn(qc, 'invalidateQueries')
    const row: any = await store.insert('job_applications', { company: 'X' })
    expect(spy.mock.calls).toEqual([[{ queryKey: tableKey('application_history') }]])
    await store.update('job_applications', row.id, { company: 'Y' })
    await store.upsert('job_applications', { company: 'Z' })
    store.confirmed('job_applications', { rows: [row], removedIds: [] })
    expect(spy.mock.calls).toEqual(Array(4).fill([{ queryKey: tableKey('application_history') }]))
  })
  it('an answer that was overtaken by a newer version of the row does not put the old one back; an equally old one counts', async () => {
    const { store, db, tables } = setup()
    tables.tasks[0].updated_at = '2026-12-24T10:00:00Z'
    await store.load('tasks')
    const at = (updated_at: string, title: string) => (db.update as any).mockResolvedValueOnce({ id: 'a', title, updated_at })
    store.patch('tasks', [{ id: 'a', title: 'from the web', updated_at: '2026-12-24T10:00:05Z' }])
    at('2026-12-24T10:00:04Z', 'late answer')
    await store.update('tasks', 'a', { title: 'late answer' })
    expect(store.peek('tasks')).toMatchObject([{ title: 'from the web' }])
    at('2026-12-24T10:00:05Z', 'same moment')
    await store.update('tasks', 'a', { title: 'same moment' })
    expect(store.peek('tasks')).toMatchObject([{ title: 'same moment' }])
  })
  it('a new row keeps the id it was given', async () => {
    const { db, qc } = setup()
    const later = { holds: () => true, isDown: () => false, whileUp: async () => undefined, overlay: (_t: string, rows: any[]) => rows, save: async (_c: unknown, send: any) => send({}) }
    const store = createQueryStore(db, qc, undefined, later as any)
    expect(await store.insert('tasks', { id: 'mine', title: 'x' })).toMatchObject({ id: 'mine' })
    await store.insert('tasks', { title: 'y' })
    expect((db.insert as any).mock.calls.map(([, rows]: any) => rows[0].id)).toEqual(['mine', expect.stringMatching(/^[0-9a-f-]{36}$/)])
  })
  it('drives the shared createApi (one running study timer rule + task creation)', async () => {
    const { store, db } = setup()
    const api = createApi(store as any)
    await store.load('study_sessions')
    await api.createTask({ title: 'daily', recurrence: 'daily', due_date: '2024-05-01' })
    expect((db.insert as any).mock.calls[0][1][0].series_id).toBeTruthy()
    await api.startStudy({}, '2024-05-01')
    await expect(api.startStudy({}, '2024-05-01')).rejects.toThrow(/already running/i)
  })
})

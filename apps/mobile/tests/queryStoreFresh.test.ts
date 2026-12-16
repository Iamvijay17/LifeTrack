import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { createQueryStore, tableKey, type DbAdapter } from '../src/data/queryStore'

// A screen showing a table is a mounted observer: that is what makes a table "active", and only active tables are re-fetched at once.
const setup = () => {
  const qc = new QueryClient()
  const list = vi.fn(async (_t: string) => [{ id: 'a' }])
  const store = createQueryStore({ list } as unknown as DbAdapter, qc)
  const show = (t: string) => new QueryObserver(qc, { queryKey: tableKey(t), queryFn: () => list(t), staleTime: 30_000 }).subscribe(() => {})
  const loaded = (t: string) => vi.waitFor(() => expect(qc.getQueryData(tableKey(t))).toBeDefined())
  const fetched = (t: string) => list.mock.calls.filter((c) => c[0] === t).length
  return { qc, list, store, show, fetched, loaded }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('refetchLoaded(maxAgeMs)', () => {
  it('skips tables fetched a moment ago and re-pulls older ones', async () => {
    const { store, show, fetched, loaded } = setup()
    const stops = [show('tasks')]
    await loaded('tasks')
    await sleep(120)
    stops.push(show('notes'))
    await loaded('notes')
    await store.refetchLoaded(100)
    await vi.waitFor(() => expect(fetched('tasks')).toBe(2)) // 120 ms old, limit 100
    expect(fetched('notes')).toBe(1) // a few ms old
    stops.forEach((s) => s())
  })

  it('leaves a table alone while it is still being fetched, instead of cancelling and restarting the download', async () => {
    const { qc, list, store, show } = setup()
    let finish: () => void = () => {}
    list.mockImplementationOnce(() => new Promise((r) => { finish = () => r([{ id: 'a' }]) }))
    const stop = show('tasks')
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1))
    await store.refetchLoaded(100)
    expect(list).toHaveBeenCalledTimes(1)
    finish()
    await vi.waitFor(() => expect(qc.getQueryData(tableKey('tasks'))).toEqual([{ id: 'a' }]))
    stop()
  })

  it('with no age it re-pulls every loaded table, as before', async () => {
    const { store, show, fetched, loaded } = setup()
    const stop = show('tasks')
    await loaded('tasks')
    await store.refetchLoaded()
    await vi.waitFor(() => expect(fetched('tasks')).toBe(2))
    stop()
  })
})

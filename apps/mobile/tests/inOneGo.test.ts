import { QueryClient, QueryObserver, notifyManager } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { inOneGo } from '../src/data/inOneGo'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('tells everything that came up by then in one step, in its order; what comes up meanwhile is the next step', () => {
  const told: string[] = []
  const later = inOneGo()
  later(() => { told.push('a'); later(() => told.push('c')) })
  later(() => told.push('b'))
  expect(vi.getTimerCount()).toBe(1)
  vi.runOnlyPendingTimers()
  expect(told).toEqual(['a', 'b'])
  vi.runOnlyPendingTimers()
  expect(told).toEqual(['a', 'b', 'c'])
})
it('one that fails does not keep the others from hearing, and its error is not lost', () => {
  const heard = vi.fn()
  const later = inOneGo()
  later(() => { throw new Error('broken') })
  later(heard)
  vi.runOnlyPendingTimers()
  expect(heard).toHaveBeenCalled()
  expect(() => vi.runOnlyPendingTimers()).toThrow('broken')
})
it('the query cache: two tables that arrive together are one step for the screens', async () => {
  notifyManager.setScheduler(inOneGo())
  const qc = new QueryClient()
  const seen: string[] = []
  for (const t of ['tasks', 'habits']) new QueryObserver(qc, { queryKey: [t], enabled: false }).subscribe(notifyManager.batchCalls((r) => { if (r.data) seen.push(t) })) // as useQuery does
  qc.setQueryData(['tasks'], [1])
  qc.setQueryData(['habits'], [2])
  expect(vi.getTimerCount()).toBe(1)
  vi.runOnlyPendingTimers()
  expect(seen).toEqual(['tasks', 'habits'])
})

import { QueryClient, QueryObserver, notifyManager } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { inOneGo } from '../src/data/inOneGo'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

it('the first timer that rings tells everything that came up by then, in its order', () => {
  const rings: (() => void)[] = []
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((f: () => void) => rings.push(f)) as never)
  const told: string[] = []
  const later = inOneGo()
  later(() => { told.push('a'); later(() => told.push('c')) })
  later(() => told.push('b'))
  rings[0]!()
  expect(told).toEqual(['a', 'b']) // what comes up meanwhile is the next step
  rings[1]!()
  rings[2]!()
  expect(told).toEqual(['a', 'b', 'c'])
})
it('a timer that gets lost does not silence what comes later', () => {
  const heard: string[] = []
  const later = inOneGo()
  later(() => heard.push('first'))
  vi.clearAllTimers()
  later(() => heard.push('second'))
  vi.runOnlyPendingTimers()
  expect(heard).toEqual(['first', 'second'])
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
  vi.advanceTimersToNextTimer()
  expect(seen).toEqual(['tasks', 'habits'])
})

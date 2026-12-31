import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SOURCES } from '@lifetrack/core/globalSearch'
import { LIMIT, TIMEOUT_MS, detailsOf, groupResults, labelOf, routeOf, runSearch, withoutLocked } from '../src/features/search/search'
import { MAX_RECENT, createRecentSearches } from '../src/features/search/recentSearches'

const row = (kind: string, id: string, title: string, rank: number, o: object = {}) => ({ kind, id, title, snippet: '', status: null, category: null, priority: null, day: null, updated_at: null, rank, ...o })
const answer = (...rows: object[]) => vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({ total: rows.length, rows }))

describe('runSearch', () => {
  it('asks the shared database function with the shared reading of the query', async () => {
    const rpc = answer()
    await runSearch(rpc, '  Tea "green  cup" tea ')
    expect(rpc).toHaveBeenCalledWith('global_search', expect.objectContaining({ p_terms: ['tea', 'green cup'], p_modules: null, p_sort: 'relevance', p_limit: LIMIT, p_offset: 0 }))
  })
  it('keeps the ranking: the type with the best match first, and rank order inside each type', async () => {
    const page = await runSearch(answer(row('note', 'n1', 'Tea', 100), row('task', 't1', 'Tea time', 85), row('note', 'n2', 'Green tea', 70), row('task', 't2', 'Buy cup', 20)), 'tea')
    expect(groupResults(page.rows).map((g) => [g.title, g.data.map((r) => r.id)])).toEqual([['Notes', ['n1', 'n2']], ['Tasks', ['t1', 't2']]])
  })
  it('leaves out locked modules, both in the question and in the answer', async () => {
    const rpc = answer(row('transaction', 'x', 'Tea', 100), row('journal', 'j', 'Journal', 20), row('task', 't', 'Tea', 100))
    const page = await runSearch(rpc, 'tea', ['finance', 'notes'])
    expect(page.rows.map((r) => r.id)).toEqual(['t'])
    expect(page.total).toBe(1)
    const asked = rpc.mock.calls[0][1].p_modules as string[]
    expect(asked).toContain('planner')
    expect(asked).not.toContain('finance')
    expect(asked).not.toContain('notes')
  })
  it('a lock that closes later hides rows that had already arrived', async () => {
    const page = await runSearch(answer(row('workout', 'w', 'Legs', 100)), 'legs')
    expect(withoutLocked(page, [])).toBe(page)
    expect(withoutLocked(page, ['fitness'])).toMatchObject({ total: 0, rows: [] })
  })
  it('ignores kinds this version does not know, and an empty answer', async () => {
    expect((await runSearch(answer(row('hologram', 'h', 'Tea', 100)), 'tea')).rows).toEqual([])
    expect(await runSearch(async () => null, 'tea')).toMatchObject({ total: 0, rows: [] })
  })
  it('passes a failure on, and gives up on a request that never answers', async () => {
    await expect(runSearch(async () => { throw new Error('boom') }, 'tea')).rejects.toThrow('boom')
    vi.useFakeTimers()
    const hung = expect(runSearch(() => new Promise(() => {}), 'tea')).rejects.toThrow(/took too long/)
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS)
    await hung
    vi.useRealTimers()
  })
})

describe('a result', () => {
  it('every kind that can be found opens its screen, with the record named', async () => {
    const ID = '3f2a9c14-7d5e-4b1a-9c3d-0a1b2c3d4e5f'
    const page = await runSearch(answer(...SOURCES.map((s: { kind: string }) => row(s.kind, ID, s.kind, 20, { day: '2026-12-24' }))), 'x')
    expect(Object.fromEntries(page.rows.map((r) => [r.kind, routeOf(r).replace(`${r.kind}:${ID}`, 'IT')]))).toEqual({
      task: '/planner?open=IT', goal: '/module/goals?open=IT', habit: '/habits?open=IT', transaction: '/finance?open=IT', workout: '/module/fitness?open=IT', study: '/module/learning?open=IT',
      event: '/module/calendar?date=2026-12-24&open=IT', note: '/module/notes?open=IT', journal: '/module/notes?date=2026-12-24&open=IT', application: '/module/jobs?open=IT',
      reminder: '/module/notifications?tab=reminders&open=IT', food: '/module/nutrition?open=IT', topic: '/module/learning?open=IT',
    })
  })
  it('is described in words', async () => {
    const [r] = (await runSearch(answer(row('task', 't', 'Buy tea', 85, { status: 'in_progress', category: 'Personal', priority: 'high', day: '2026-12-24' })), 'tea')).rows
    expect(detailsOf(r)).toEqual(['24 Dec 2026', 'In progress', 'Personal', 'High priority'])
    expect(labelOf(r)).toBe('Task: Buy tea, 24 Dec 2026, In progress, Personal, High priority')
  })
})

describe('recent searches', () => {
  let data: Map<string, string>
  let recents: ReturnType<typeof createRecentSearches>
  beforeEach(() => {
    data = new Map([['other', 'keep']])
    recents = createRecentSearches({
      getItem: async (k) => data.get(k) ?? null, setItem: async (k, v) => { data.set(k, v) }, removeItem: async (k) => { data.delete(k) }, getAllKeys: async () => [...data.keys()],
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('newest first, no repeats, a limited number, nothing too short', async () => {
    for (let i = 0; i < 10; i++) void recents.remember('a', `word ${i}`)
    expect(await recents.remember('a', ' WORD 5 ')).toEqual(['WORD 5', 'word 9', 'word 8', 'word 7', 'word 6', 'word 4', 'word 3', 'word 2'])
    expect(await recents.remember('a', 'x')).toHaveLength(MAX_RECENT)
    expect(await recents.forget('a', 'word 9')).not.toContain('word 9')
    expect(await recents.clear('a')).toEqual([])
  })
  it('each account has its own, and signing out wipes them all but nothing else', async () => {
    await recents.remember('a', 'salary')
    expect(await recents.read('b')).toEqual([])
    expect(await recents.read('a')).toEqual(['salary'])
    void recents.remember('a', 'late') // still being written when the person signs out
    await recents.wipe()
    expect(await recents.read('a')).toEqual([])
    expect([...data.keys()]).toEqual(['other'])
  })
  it('works without an account and with broken storage', async () => {
    expect(await recents.remember(null, 'tea')).toEqual([])
    data.set('lifetrack:search:queries:a', '{oops')
    expect(await recents.read('a')).toEqual([])
    const no = async () => { throw new Error('disk') }
    const broken = createRecentSearches({ getItem: no, setItem: no, removeItem: no, getAllKeys: no })
    expect(await broken.remember('a', 'tea')).toEqual([])
    await expect(broken.wipe()).resolves.toBeUndefined()
  })
})

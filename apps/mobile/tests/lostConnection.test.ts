import { afterEach, describe, expect, it } from 'vitest'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { toAppError } from '@lifetrack/data'
import { UNREACHABLE, errorToShow, failedTables, staleSince } from '../src/data/lostConnection'

const offline = new Error('Network request failed')
const failed = new Error('Something went wrong')
const refused = Object.assign(new Error('No permission'), { code: '42501' })

describe('errorToShow', () => {
  it.each([
    ['nothing went wrong', { data: [], error: null }, null],
    ['a first load that failed', { data: undefined, error: failed }, failed],
    ['a first load without a connection', { data: undefined, error: offline }, UNREACHABLE],
    ['the same, already in words that are meant for a save', { data: undefined, error: toAppError(offline) }, UNREACHABLE],
    ['a refresh that failed for lack of a connection: the rows stay', { data: [], error: offline }, null],
    ['a table the server refuses, also when there were rows', { data: [], error: refused }, refused],
  ])('%s', (_name, q, want) => expect(errorToShow(q)).toBe(want))
})

describe('staleSince', () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const open: (() => void)[] = []
  afterEach(() => { open.splice(0).forEach((close) => close()); qc.clear() })
  /** A table loaded at `at`, whose last refresh failed with `error`; `used` = a screen is showing it. */
  async function table(name: string, at: number, error: Error | null, { used = true, key = 'table' } = {}) {
    const queryKey = [key, name]
    if (at) qc.setQueryData(queryKey, [], { updatedAt: at })
    if (used) open.push(new QueryObserver(qc, { queryKey, queryFn: async () => { if (error) throw error; return [] }, refetchOnMount: false }).subscribe(() => {}))
    if (error) await qc.fetchQuery({ queryKey, queryFn: async () => { throw error }, staleTime: 0 }).catch(() => {})
  }

  it('is null while everything in use is up to date', async () => {
    await table('tasks', 5, null)
    expect(staleSince(qc)).toBeNull()
  })
  it('is when the oldest of the rows that could not be refreshed were loaded', async () => {
    await table('tasks', 30, offline)
    await table('habits', 20, offline)
    await table('notes', 40, offline)
    await table('goals', 1, null)
    expect(staleSince(qc)).toBe(20)
  })
  it('leaves out what no screen is showing, what never loaded, what the server refused, and queries that are not tables', async () => {
    await table('tasks', 5, offline, { used: false })
    await table('habits', 0, offline)
    await table('notes', 5, refused)
    await table('search', 5, offline, { key: 'other' })
    expect(staleSince(qc)).toBeNull()
  })
  it('what is asked for again when the server answers: every table that got no answer, shown or not, but not one that was refused or is on its way', async () => {
    await table('tasks', 5, offline, { used: false })
    await table('habits', 0, offline)
    await table('notes', 5, refused)
    await table('goals', 5, null)
    await table('search', 5, offline, { key: 'other' })
    await table('budgets', 5, offline)
    void qc.fetchQuery({ queryKey: ['table', 'budgets'], queryFn: () => new Promise(() => {}), staleTime: 0 }).catch(() => {}) // cancelled at the end
    expect(failedTables(qc)).toEqual([['table', 'tasks'], ['table', 'habits']])
  })
})

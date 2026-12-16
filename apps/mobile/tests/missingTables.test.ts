import { describe, expect, it, vi } from 'vitest'
import { RECHECK_MS, createTableLister, isMissingTable, shouldRetry } from '../src/data/missingTables'

const missing = (table = 'notifications') => Object.assign(new Error(`Could not find the table 'public.${table}'`), { code: 'PGRST205' })

describe('missing tables', () => {
  it('knows the two ways a database says "no such table"', () => {
    expect(isMissingTable(missing())).toBe(true)
    expect(isMissingTable({ code: '42P01' })).toBe(true)
    expect(isMissingTable({ code: '42501' })).toBe(false)
    expect(isMissingTable(new Error('offline'))).toBe(false)
    expect(isMissingTable(null)).toBe(false)
  })

  it('retries a flaky request once, but never an answer that cannot change', () => {
    expect(shouldRetry(0, new Error('network'))).toBe(true)
    expect(shouldRetry(1, new Error('network'))).toBe(false)
    expect(shouldRetry(0, missing())).toBe(false)
  })

  it('asks the database once, then repeats the same error without a request, until the recheck time', async () => {
    let t = 1_000
    const list = vi.fn(async (table: string) => { if (table === 'notifications') throw missing(); return [{ id: table }] })
    const lister = createTableLister(list, () => t)
    await expect(lister('notifications')).rejects.toMatchObject({ code: 'PGRST205' })
    await expect(lister('notifications')).rejects.toMatchObject({ code: 'PGRST205' })
    await expect(lister('notifications')).rejects.toMatchObject({ code: 'PGRST205' })
    expect(list).toHaveBeenCalledTimes(1)
    expect(lister.missing()).toEqual(['notifications'])
    // Other tables are untouched.
    expect(await lister('tasks')).toEqual([{ id: 'tasks' }])
    // Ten minutes on, it asks again (the owner may have run the migration meanwhile).
    t += RECHECK_MS
    expect(lister.missing()).toEqual([])
    await expect(lister('notifications')).rejects.toBeTruthy()
    expect(list).toHaveBeenCalledTimes(3)
  })

  it('forgets a table as soon as it answers, and does not remember other failures', async () => {
    let t = 0
    let exists = false
    let offline = true
    const list = vi.fn(async () => {
      if (offline) throw new Error('Network request failed')
      if (!exists) throw missing('sleep_sessions')
      return [{ id: 'a' }]
    })
    const lister = createTableLister(list, () => t)
    await expect(lister('sleep_sessions')).rejects.toThrow('Network')
    offline = false
    await expect(lister('sleep_sessions')).rejects.toMatchObject({ code: 'PGRST205' })
    exists = true
    t += RECHECK_MS
    expect(await lister('sleep_sessions')).toEqual([{ id: 'a' }])
    expect(lister.missing()).toEqual([])
  })
})

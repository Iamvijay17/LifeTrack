import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useAutomationRunner } from '@/features/automation/useAutomation'

// The in-app half of the routines: when it checks, and what it tells the executor about module locks.
const api = vi.hoisted(() => ({ runAutomations: vi.fn(async () => ({ ran: 0 })) }))
const locks = vi.hoisted(() => ({ closed: [] }))
vi.mock('@/services/automationApi', () => api)
vi.mock('@/features/security/useModuleLocks', () => ({ useModuleLocks: () => ({ closed: locks.closed }) }))
vi.mock('@/hooks/useSettings', () => {
  const value = { settings: { timezone: 'Asia/Kolkata', week_starts_on: 1, currency: 'INR' }, row: { id: 's' } }
  return { useSettings: () => value }
})

const online = (value) => vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(value)

beforeEach(() => {
  vi.useFakeTimers()
  api.runAutomations.mockClear()
  locks.closed = []
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the routine runner', () => {
  it('names the tables a module lock is hiding', async () => {
    locks.closed = ['finance']
    renderHook(() => useAutomationRunner())
    await vi.advanceTimersByTimeAsync(5_000)
    expect(api.runAutomations.mock.calls[0][0].closedTables).toEqual(expect.arrayContaining(['transactions', 'budgets']))
  })
  it('names none without a lock', async () => {
    renderHook(() => useAutomationRunner())
    await vi.advanceTimersByTimeAsync(5_000)
    expect(api.runAutomations.mock.calls[0][0].closedTables).toEqual([])
  })
  it('does not check while offline, and does once the connection is back', async () => {
    const spy = online(false)
    renderHook(() => useAutomationRunner())
    await vi.advanceTimersByTimeAsync(5_000)
    expect(api.runAutomations).not.toHaveBeenCalled()
    spy.mockReturnValue(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(api.runAutomations).toHaveBeenCalled()
  })
})

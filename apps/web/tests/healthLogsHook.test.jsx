import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

const state = vi.hoisted(() => ({ closed: [], drinks: [] }))
vi.mock('@/hooks/store', () => ({ useTable: () => ({ rows: state.drinks }) }))
vi.mock('@/features/security/useModuleLocks', () => ({ useModuleLocks: () => ({ closed: state.closed }) }))
import { useHealthLogs } from '@/features/health/useHealthLogs'

const LOGS = [{ id: 'h1', log_date: '2026-11-10', water_ml: 200, sleep_minutes: 420 }]
const DRINKS = [
  { id: 'w1', log_date: '2026-11-10', amount_ml: 500 },
  { id: 'w2', log_date: '2026-11-09', amount_ml: 250 },
]
const read = (closed) => {
  state.closed = closed
  state.drinks = DRINKS
  return renderHook(() => useHealthLogs(LOGS)).result.current.map((h) => [h.log_date, h.water_ml])
}

describe('useHealthLogs', () => {
  it("raises a day's water to its logged drinks, and adds days that only have drinks", () => {
    expect(read([])).toEqual([
      ['2026-11-10', 500],
      ['2026-11-09', 250],
    ])
  })
  it('keeps drinks out while Food & nutrition is locked', () => {
    expect(read(['nutrition'])).toEqual([['2026-11-10', 200]])
  })
  it('gives nothing at all while Health is locked', () => {
    expect(read(['health'])).toEqual([])
  })
})

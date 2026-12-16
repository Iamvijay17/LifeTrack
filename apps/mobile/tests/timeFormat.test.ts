import { describe, expect, it } from 'vitest'
import { clock, clockAt, columnsOf, elapsedClock, fieldValue, hoursOf, mins } from '../src/features/time/format'

describe('Time Audit formatting on the phone', () => {
  it('shows a clock time in the person’s own time zone', () => {
    const ms = Date.parse('2026-12-16T04:00:00Z')
    expect(clock(ms, 'Asia/Kolkata')).toBe('09:30')
    expect(clock(ms, 'UTC')).toBe('04:00')
  })
  it('finds the wall-clock time a number of minutes into a local day', () => {
    expect(clockAt('2026-12-16', 0, 'Asia/Kolkata')).toBe('00:00')
    expect(clockAt('2026-12-16', 9 * 60 + 30, 'Asia/Kolkata')).toBe('09:30')
  })
  it('writes a missing figure as a dash, never as 0m', () => {
    expect(mins(null)).toBe('—')
    expect(mins(undefined)).toBe('—')
    expect(mins(0)).not.toBe('—')
    expect(mins(90)).toMatch(/1h/)
  })
  it('turns minutes into hours to one decimal, and keeps no data as null', () => {
    expect(hoursOf(null)).toBeNull()
    expect(hoursOf(90)).toBe(1.5)
    expect(hoursOf(0)).toBe(0)
  })
  it('counts a running timer as m:ss, and h:mm:ss from the first hour', () => {
    expect(elapsedClock(0)).toBe('0:00')
    expect(elapsedClock(65_000)).toBe('1:05')
    expect(elapsedClock(3_725_000)).toBe('1:02:05')
    expect(elapsedClock(-5000)).toBe('0:00')
  })
  it('round-trips a built-in or custom category through a picker value', () => {
    expect(fieldValue({ category: 'work' })).toBe('work')
    expect(fieldValue({})).toBe('other')
    expect(fieldValue({ category: 'custom', custom_category_id: 'abc' })).toBe('custom:abc')
    expect(fieldValue({ category: 'custom', custom_category_id: null })).toBe('custom')
    expect(columnsOf('work')).toEqual({ category: 'work', custom_category_id: null })
    expect(columnsOf('custom:abc')).toEqual({ category: 'custom', custom_category_id: 'abc' })
  })
})

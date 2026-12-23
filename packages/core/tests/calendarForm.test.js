import { describe, expect, it } from 'vitest'
import { buildCalendarItems } from '../src/calendar'
import { blankValues, moveStart, ruleChanged, toPayload, valuesFromItem } from '../src/calendarForm'

// The conversions themselves are covered by apps/web/tests/calendarForm.test.js; this covers what the phone added.
const prefs = { timezone: 'Asia/Kolkata', default_duration: 60, default_alert: null }
const timed = (o = {}) => ({ ...blankValues({ at: { date: '2026-12-23', startMin: 600, endMin: 690 }, prefs, today: '2026-12-23' }), ...o })
const ends = (v) => [v.end_date, v.end_time]

describe('moveStart keeps the length of an item', () => {
  it('a later time carries the end, past midnight too', () => {
    expect(ends(moveStart(timed(), { start_time: '14:00' }))).toEqual(['2026-12-23', '15:30'])
    expect(ends(moveStart(timed(), { start_time: '23:00' }))).toEqual(['2026-12-24', '00:30'])
  })
  it('another day carries the end day, across a month end', () => {
    expect(ends(moveStart(timed(), { start_date: '2026-12-31' }))).toEqual(['2026-12-31', '11:30'])
    expect(ends(moveStart(timed({ all_day: true, end_date: '2026-12-25' }), { start_date: '2026-12-30' }))[0]).toBe('2027-01-01')
  })
  it('an end that was already before the start falls back to an hour', () => {
    expect(ends(moveStart(timed({ end_time: '08:00' }), { start_time: '09:00' }))).toEqual(['2026-12-23', '10:00'])
  })
  it('a task never leaves its day, and clearing its date changes nothing else', () => {
    const task = timed({ kind: 'task', timed: true })
    expect(ends(moveStart(task, { start_time: '23:00' }))).toEqual(['2026-12-23', '23:59'])
    expect(moveStart(task, { start_date: '' })).toEqual({ ...task, start_date: '' })
    expect(ends(moveStart({ ...task, start_date: '', end_date: '' }, { start_date: '2026-12-28' }))).toEqual(['2026-12-28', '11:30'])
  })
})

describe('ruleChanged', () => {
  const event = { id: 'e', title: 'Standup', all_day: false, starts_at: '2026-12-21T03:30:00Z', ends_at: '2026-12-21T04:00:00Z', timezone: 'Asia/Kolkata', rrule: { freq: 'weekly' }, category: 'personal' }
  const [item] = buildCalendarItems({ events: [event] }, { from: '2026-12-28', to: '2026-12-28', tz: 'Asia/Kolkata', today: '2026-12-23' })
  it('is about the meaning of the rule, not how it was written', () => {
    expect(ruleChanged(item, { freq: 'weekly', interval: 1 })).toBe(false)
    expect(ruleChanged(item, { freq: 'weekly', interval: 2 })).toBe(true)
    expect(ruleChanged(item, null)).toBe(true)
  })
  it('moving one event to another weekday is not a new rule', () => {
    expect(ruleChanged(item, { freq: 'weekly', byWeekday: [2] }, '2026-12-29')).toBe(false)
    expect(ruleChanged(item, { freq: 'weekly', byWeekday: [2] }, '2026-12-28')).toBe(true)
    expect(ruleChanged(item, { freq: 'weekly', byWeekday: [2], count: 4 }, '2026-12-29')).toBe(true)
  })
  it('an event that ends at midnight still does after a save', () => {
    const late = { ...event, description: '', location: '', rrule: null, starts_at: '2026-12-28T16:30:00.000Z', ends_at: '2026-12-28T18:30:00.000Z' } // 22:00 - 24:00
    const [i] = buildCalendarItems({ events: [late] }, { from: '2026-12-28', to: '2026-12-28', tz: 'Asia/Kolkata', today: '2026-12-23' })
    expect(toPayload(valuesFromItem(i), { tz: 'Asia/Kolkata' }).values).toMatchObject({ starts_at: late.starts_at, ends_at: late.ends_at })
  })
  it('an occurrence loads its own date', () => expect(valuesFromItem(item)).toMatchObject({ start_date: '2026-12-28', start_time: '09:00', repeat: 'weekly' }))
})

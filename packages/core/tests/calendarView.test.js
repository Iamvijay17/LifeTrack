import { describe, expect, it } from 'vitest'
import { buildCalendarItems } from '../src/calendar'
import { calendarPrefs, eventsNear, stepDate, timeText, viewRange } from '../src/calendarView'
import { dashboardData } from '../src/dashboard'
import { SETTINGS, TABLES, TODAY, toInput } from './fixtures/dataset'

const event = (id, starts_at, ends_at, o = {}) => ({ id, title: id, all_day: false, starts_at, ends_at, timezone: 'Asia/Kolkata', rrule: null, category: 'personal', ...o })

describe('settings and ranges', () => {
  it('fills the defaults and takes the clock, the week start and the timezone from the app', () => {
    expect(calendarPrefs({ timezone: 'UTC', week_starts_on: 0, calendar_prefs: { time_format: '24h' } })).toMatchObject({ time_format: '24h', default_duration: 60, week_starts_on: 0, timezone: 'UTC' })
    expect(calendarPrefs({ timezone: 'UTC', week_starts_on: '1' })).toMatchObject({ week_starts_on: 1, time_format: '12h' })
    expect(calendarPrefs({ timezone: 'UTC', appearance_prefs: { time_format: '24h' } }).time_format).toBe('24h')
  })
  it('a month is whole weeks from the chosen week start', () => {
    expect(viewRange('month', '2026-12-01', 1)).toMatchObject({ from: '2026-11-30', to: '2027-01-03' })
    expect(viewRange('month', '2026-12-01', 0)).toMatchObject({ from: '2026-11-29', to: '2027-01-02' })
  })
  it('stepping a month clamps to its last day', () => expect(stepDate('month', '2026-01-31', 1)).toBe('2026-02-28'))
  it('times follow the 12 or 24 hour choice', () => {
    const [i] = buildCalendarItems({ events: [event('a', '2026-12-23T03:30:00Z', '2026-12-23T04:30:00Z')] }, { from: '2026-12-23', to: '2026-12-23', tz: 'Asia/Kolkata', today: '2026-12-23' })
    expect([timeText(i, { time_format: '12h' }), timeText(i, { time_format: '24h' })]).toEqual(['9:00 AM – 10:00 AM', '09:00 – 10:00'])
  })
})

describe('eventsNear', () => {
  const events = [
    event('long ago', '2025-01-01T10:00:00Z', '2025-01-01T11:00:00Z'),
    event('moved in', '2025-01-02T10:00:00Z', '2025-01-02T11:00:00Z'),
    event('series', '2025-01-01T10:00:00Z', '2025-01-01T11:00:00Z', { rrule: { freq: 'daily' } }),
    event('spanning', '2026-11-01T10:00:00Z', '2027-02-01T10:00:00Z'),
    event('first minute, far east', '2026-11-30T10:00:00Z', '2026-11-30T10:30:00Z', { timezone: 'Pacific/Kiritimati' }),
    event('last minute, far west', '2027-01-01T10:30:00Z', '2027-01-01T11:00:00Z', { timezone: 'Pacific/Pago_Pago' }),
    event('far off', '2027-06-01T10:00:00Z', '2027-06-01T11:00:00Z'),
  ]
  const exceptions = [{ id: 'x', event_id: 'moved in', occurrence_date: '2025-01-02', status: 'modified', starts_at: '2026-12-10T10:00:00Z', ends_at: '2026-12-10T11:00:00Z' }]
  it('drops only what expanding would drop anyway', () => {
    const near = eventsNear(events, exceptions, '2026-12-01', '2026-12-31')
    expect(near.map((e) => e.id)).not.toContain('long ago')
    expect(near.map((e) => e.id)).not.toContain('far off')
    const range = { from: '2026-12-01', to: '2026-12-31', tz: 'Asia/Kolkata', today: '2026-12-23', nowMs: 0 }
    const keys = (list) => buildCalendarItems({ events: list, exceptions }, range).map((i) => i.key)
    expect(keys(near)).toEqual(keys(events))
    expect(new Set(keys(near).map((k) => k.split(/[:@]/)[1])).size).toBe(5)
  })
  it('copes with tables that are not there', () => expect(eventsNear(undefined, undefined, TODAY, TODAY)).toEqual([]))
})

describe('dashboardData with calendar events', () => {
  it('lists them in the agenda and Upcoming, and leaves every count and the score alone', () => {
    const opts = { settings: SETTINGS, today: TODAY, nowMs: Date.parse('2026-11-02T06:30:00Z') }
    const input = toInput(TABLES)
    const before = dashboardData(input, opts)
    const after = dashboardData({ ...input, events: [event('Dentist', '2026-11-02T09:30:00Z', '2026-11-02T10:30:00Z')], exceptions: [] }, opts)
    expect(after.agenda.timed.find((i) => i.kind === 'event')).toMatchObject({ title: 'Dentist', time: '15:00', done: false })
    expect([after.agenda.total, after.agenda.doneCount]).toEqual([before.agenda.total, before.agenda.doneCount])
    expect([after.progress, after.score]).toEqual([before.progress, before.score])
    expect(after.upcoming.items.map((i) => i.kind)).toContain('event')
  })
})

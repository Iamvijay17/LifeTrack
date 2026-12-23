import { describe, expect, it } from 'vitest'
import { zonedToMs } from '@lifetrack/utils'
import { ALERT_CLIENT_GRACE_MS, ALERT_LATE_MS, alertHorizonDays, alertNotification, calendarAlertSchedule, dueCalendarAlerts } from '../src/calendarAlerts'
import { ALERT_CHOICES, dueAlerts } from '../src/calendar'

const IST = 'Asia/Kolkata'
const NY = 'America/New_York'
const at = (d, t, tz = IST) => zonedToMs(d, t, tz)
const iso = (d, t, tz = IST) => new Date(at(d, t, tz)).toISOString()
const event = (o = {}) => ({ id: 'e1', title: 'Standup', category: 'personal', priority: 'medium', all_day: false, starts_at: iso('2026-11-10', '10:00'), ends_at: iso('2026-11-10', '10:30'), timezone: IST, rrule: null, alert_minutes: [10], ...o })
const task = (o = {}) => ({ id: 't1', title: 'Submit form', category: 'Personal', priority: 'medium', status: 'pending', due_date: '2026-11-10', start_time: '10:00:00', end_time: '10:30:00', alert_minutes: [10], ...o })
const change = (o = {}) => ({ id: 'x1', event_id: 'e1', occurrence_date: '2026-11-10', status: 'modified', title: null, category: null, priority: null, all_day: null, starts_at: null, ends_at: null, alert_minutes: null, ...o })
const due = (d, nowMs, tz = IST) => dueCalendarAlerts(d, { tz, nowMs })
const keys = (d, nowMs, tz) => due(d, nowMs, tz).map((a) => a.key)

describe('when an alert is due', () => {
  it('an event alert is due from its time until 15 minutes later, and never after that', () => {
    const d = { events: [event()] }
    expect(due(d, at('2026-11-10', '09:50') - 1)).toEqual([])
    expect(due(d, at('2026-11-10', '09:50'))).toHaveLength(1)
    expect(due(d, at('2026-11-10', '10:04'))).toHaveLength(1)
    expect(due(d, at('2026-11-10', '09:50') + ALERT_LATE_MS)).toEqual([])
  })
  it('a timed task alerts the same way, in the person’s timezone', () => {
    const d = { tasks: [task()] }
    expect(keys(d, at('2026-11-10', '09:50'))).toEqual(['cal:task:t1:2026-11-10:10@2026-11-10T04:30Z'])
    expect(due(d, at('2026-11-10', '09:50', NY), NY)).toHaveLength(1)
    expect(due(d, at('2026-11-10', '09:50'), NY)).toEqual([]) // 09:50 in India is the night before in New York
  })
  it('finished, cancelled and skipped tasks do not alert', () => {
    for (const status of ['done', 'cancelled', 'skipped']) expect(due({ tasks: [task({ status })] }, at('2026-11-10', '09:50'))).toEqual([])
  })
  it('several alerts on one event are separate, each at its own time', () => {
    const d = { events: [event({ alert_minutes: [0, 10, 60] })] }
    expect(due(d, at('2026-11-10', '09:00')).map((a) => a.offset)).toEqual([60])
    expect(due(d, at('2026-11-10', '09:50')).map((a) => a.offset)).toEqual([10])
    expect(due(d, at('2026-11-10', '10:06')).map((a) => a.offset)).toEqual([0]) // the 10 minute one is 16 minutes old
  })
  it('every alert the app offers is found, up to the four weeks the database allows', () => {
    for (const m of [...ALERT_CHOICES.map((c) => c.value), 40320])
      for (const rrule of [null, { freq: 'monthly' }])
        expect(due({ events: [event({ alert_minutes: [m], rrule })] }, at('2026-11-10', '10:00') - m * 60000), String(m)).toHaveLength(1)
  })
  it('looks only as far ahead as the longest alert needs', () => {
    expect(alertHorizonDays({ events: [event({ alert_minutes: [10] })] })).toBe(2)
    expect(alertHorizonDays({ tasks: [task({ alert_minutes: [1440] })], exceptions: [change({ alert_minutes: [2880] })] })).toBe(3)
    expect(calendarAlertSchedule({ events: [event({ rrule: { freq: 'daily' } })] }, { tz: IST, nowMs: at('2026-12-01', '12:00') }).length).toBeLessThan(8)
  })
  it('an open app waits so the server can go first, inside the same 15 minutes', () => {
    const s = calendarAlertSchedule({ events: [event()] }, { tz: IST, nowMs: at('2026-11-10', '09:50') })
    expect(dueAlerts(s, at('2026-11-10', '09:51'), ALERT_LATE_MS, ALERT_CLIENT_GRACE_MS)).toEqual([])
    expect(dueAlerts(s, at('2026-11-10', '09:52'), ALERT_LATE_MS, ALERT_CLIENT_GRACE_MS)).toHaveLength(1)
    expect(dueAlerts(s, at('2026-11-10', '10:05'), ALERT_LATE_MS, ALERT_CLIENT_GRACE_MS)).toEqual([])
  })
})

describe('all-day events', () => {
  const days = (o = {}) => event({ all_day: true, starts_at: iso('2026-11-10', '00:00'), ends_at: iso('2026-11-11', '00:00'), alert_minutes: [1440], ...o })
  it('are alerted relative to 09:00 where the person is, not midnight', () => {
    expect(due({ events: [days()] }, at('2026-11-09', '09:00'))).toHaveLength(1)
    expect(due({ events: [days()] }, at('2026-11-09', '00:00'))).toEqual([])
  })
  it('keep their date when made in another timezone', () => {
    // An event on 10 November in New York starts on 10 November at 10:30 in India: it is still the 10th, alerted at the person’s own 09:00.
    const d = { events: [days({ timezone: NY, starts_at: iso('2026-11-10', '00:00', NY), ends_at: iso('2026-11-11', '00:00', NY), alert_minutes: [0] })] }
    expect(due(d, at('2026-11-10', '09:00'))).toHaveLength(1)
    // and the other way round, for a person in New York
    expect(due({ events: [days({ alert_minutes: [0] })] }, at('2026-11-10', '09:00', NY), NY)).toHaveLength(1)
  })
})

describe('repeating events', () => {
  const daily = (o = {}) => event({ rrule: { freq: 'daily' }, starts_at: iso('2026-11-02', '10:00'), ends_at: iso('2026-11-02', '10:30'), ...o })
  const NOW = at('2026-11-10', '09:50')
  it('alert for each occurrence, under its own key', () => {
    expect(keys({ events: [daily()] }, NOW)).toEqual(['cal:event:e1:2026-11-10:10@2026-11-10T04:30Z'])
    expect(keys({ events: [daily()] }, at('2026-11-11', '09:50'))).toEqual(['cal:event:e1:2026-11-11:10@2026-11-11T04:30Z'])
  })
  it('stop when the series has ended', () => {
    expect(due({ events: [daily({ rrule: { freq: 'daily', until: '2026-11-09' } })] }, NOW)).toEqual([])
    expect(due({ events: [daily({ rrule: { freq: 'daily', count: 8 } })] }, NOW)).toEqual([])
    expect(due({ events: [daily({ rrule: { freq: 'daily', count: 9 } })] }, NOW)).toHaveLength(1)
  })
  it('a cancelled occurrence does not alert; the next one does', () => {
    const d = { events: [daily()], exceptions: [change({ status: 'cancelled' })] }
    expect(due(d, NOW)).toEqual([])
    expect(due(d, at('2026-11-11', '09:50'))).toHaveLength(1)
  })
  it('a moved occurrence alerts at its new time only', () => {
    const d = { events: [daily()], exceptions: [change({ starts_at: iso('2026-11-10', '15:00'), ends_at: iso('2026-11-10', '15:30') })] }
    expect(due(d, NOW)).toEqual([])
    expect(keys(d, at('2026-11-10', '14:50'))).toEqual(['cal:event:e1:2026-11-10:10@2026-11-10T09:30Z'])
  })
  it('an occurrence can have its own title and alerts, even when the series has none', () => {
    const d = { events: [daily({ alert_minutes: [] })], exceptions: [change({ title: 'Demo', alert_minutes: [60] })] }
    const [a] = due(d, at('2026-11-10', '09:00'))
    expect(alertNotification(a, at('2026-11-10', '09:00')).title).toBe('Demo starts in 1 hour')
    expect(due({ events: [daily()], exceptions: [change({ alert_minutes: [] })] }, NOW)).toEqual([]) // or have them removed
  })
  it('stay at the same wall-clock time across a daylight-saving change', () => {
    const d = { events: [event({ timezone: NY, rrule: { freq: 'daily' }, starts_at: iso('2026-10-30', '09:00', NY), ends_at: iso('2026-10-30', '09:30', NY) })] }
    expect(due(d, Date.parse('2026-10-31T12:50:00Z'), NY)).toHaveLength(1) // UTC-4
    expect(due(d, Date.parse('2026-11-02T13:50:00Z'), NY)).toHaveLength(1) // UTC-5
    expect(due(d, Date.parse('2026-11-02T12:50:00Z'), NY)).toEqual([])
  })
})

describe('moved items', () => {
  it('something moved after its alert is a new alert; moved back, it is the old one again', () => {
    const first = keys({ events: [event()] }, at('2026-11-10', '09:50'))
    const moved = event({ starts_at: iso('2026-11-10', '15:00'), ends_at: iso('2026-11-10', '15:30') })
    expect(due({ events: [moved] }, at('2026-11-10', '09:51'))).toEqual([])
    expect(keys({ events: [moved] }, at('2026-11-10', '14:50'))).not.toEqual(first)
    expect(keys({ events: [event()] }, at('2026-11-10', '09:55'))).toEqual(first)
    expect(keys({ tasks: [task({ start_time: '15:00:00', end_time: '15:30:00' })] }, at('2026-11-10', '14:50'))).not.toEqual(keys({ tasks: [task()] }, at('2026-11-10', '09:50')))
  })
})

describe('the notification', () => {
  it('says what and when, links to the day, and records when it was meant to go off', () => {
    const now = at('2026-11-10', '09:51')
    const [a] = due({ events: [event({ priority: 'urgent' })] }, now)
    expect(alertNotification(a, now)).toEqual({
      kind: 'event', title: 'Standup starts in 9 minutes', body: '', link: '/calendar?view=day&date=2026-11-10', priority: 'urgent',
      due_at: '2026-11-10T04:20:00.000Z', dedupe_key: 'cal:event:e1:2026-11-10:10@2026-11-10T04:30Z',
    })
  })
  it('fits the database limits and maps a medium priority to normal', () => {
    const now = at('2026-11-10', '09:50')
    const n = alertNotification(due({ tasks: [task({ title: 'x'.repeat(200) })] }, now)[0], now)
    expect(n.title).toHaveLength(200)
    expect(n.priority).toBe('normal')
  })
})

import { describe, it, expect } from 'vitest'
import { todayAgenda } from '../src/agenda'
import { upcomingItems } from '../src/upcoming'

const D = '2026-11-04'
const tz = 'Asia/Kolkata'
const event = (o) => ({
  id: 'e1',
  title: 'Mock interview',
  all_day: false,
  starts_at: '2026-11-04T14:30:00Z', // 20:00 IST
  ends_at: '2026-11-04T15:30:00Z',
  timezone: tz,
  rrule: null,
  category: 'personal',
  ...o,
})
const nowMs = Date.parse('2026-11-04T14:00:00Z') // 19:30 IST
const opts = { today: D, tz, nowMs }

describe('calendar events in todayAgenda', () => {
  it('puts a timed event on the rail without counting it as work to finish', () => {
    const a = todayAgenda({ events: [event()] }, opts)
    expect(a.timed.map((i) => [i.kind, i.time, i.title])).toEqual([['event', '20:00', 'Mock interview']])
    expect(a).toMatchObject({ total: 0, doneCount: 0 })
  })
  it('lists an all-day or already running event without a time, and leaves out other days', () => {
    const a = todayAgenda(
      {
        events: [
          event({ id: 'trip', title: 'Trip', all_day: true, starts_at: '2026-11-02T18:30:00Z', ends_at: '2026-11-05T18:30:00Z' }),
          event({ id: 'later', starts_at: '2026-11-06T14:30:00Z', ends_at: '2026-11-06T15:30:00Z' }),
        ],
      },
      opts,
    )
    expect(a.anytime.map((i) => i.title)).toEqual(['Trip'])
    expect(a.timed).toEqual([])
  })
  it('drops a cancelled occurrence of a repeating event', () => {
    const events = [event({ starts_at: '2026-11-01T14:30:00Z', ends_at: '2026-11-01T15:30:00Z', rrule: { freq: 'daily' } })]
    expect(todayAgenda({ events }, opts).timed).toHaveLength(1)
    const exceptions = [{ event_id: 'e1', occurrence_date: D, status: 'cancelled' }]
    expect(todayAgenda({ events, exceptions }, opts).timed).toEqual([])
  })
  it('puts a task with a time on the rail too', () => {
    const task = { id: 't', title: 'Call', status: 'pending', priority: 'medium', due_date: D, start_time: '09:15:00' }
    expect(todayAgenda({ tasks: [task] }, opts).timed.map((i) => i.time)).toEqual(['09:15'])
  })
})

describe('calendar events in upcomingItems', () => {
  it('shows an event later today', () => {
    expect(upcomingItems({ events: [event()] }, opts).items).toMatchObject([{ kind: 'event', date: D, time: '20:00' }])
  })
  it('leaves out an event that has ended or starts after the window', () => {
    const events = [
      event({ id: 'past', starts_at: '2026-11-04T03:00:00Z', ends_at: '2026-11-04T04:00:00Z' }),
      event({ id: 'far', starts_at: '2026-11-20T03:00:00Z', ends_at: '2026-11-20T04:00:00Z' }),
    ]
    expect(upcomingItems({ events }, opts).items).toEqual([])
  })
  it('shows only the next occurrence of a repeating event', () => {
    const events = [event({ starts_at: '2026-11-01T03:00:00Z', ends_at: '2026-11-01T04:00:00Z', rrule: { freq: 'daily' } })]
    expect(upcomingItems({ events }, opts).items).toMatchObject([{ date: '2026-11-05', time: '08:30' }])
  })
})

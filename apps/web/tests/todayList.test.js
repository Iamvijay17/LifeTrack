import { describe, expect, it } from 'vitest'
import { todayList } from '@lifetrack/core/agenda'

const opts = { today: '2026-12-16', tz: 'Asia/Kolkata' }
const task = (id, due_date, extra = {}) => ({
  id,
  title: id,
  due_date,
  status: 'pending',
  priority: 'medium',
  created_at: '2026-12-01',
  ...extra,
})

describe('todayList', () => {
  it('lists overdue tasks and reminders oldest first, apart from today', () => {
    const list = todayList(
      {
        tasks: [
          task('late', '2026-12-15'),
          task('now', '2026-12-16'),
          task('later', '2026-12-17'),
          task('dropped', '2026-12-10', { status: 'cancelled' }),
        ],
        reminders: [
          { id: 'r1', title: 'Pay rent', active: true, remind_date: '2026-12-01', remind_time: '09:00:00' },
          { id: 'r2', title: 'Paused', active: false, remind_date: '2026-12-01', remind_time: '09:00:00' },
        ],
      },
      opts,
    )
    expect(list.overdue.map((i) => i.id)).toEqual(['r1', 'late'])
    expect(list.anytime.map((i) => i.id)).toEqual(['now'])
    expect(list.total).toBe(3)
    expect(list.doneCount).toBe(0)
  })

  it('keeps an overdue task in done on the day it is finished, by the person’s timezone', () => {
    const list = todayList(
      {
        tasks: [
          // 20:00 UTC on the 15th is already the 16th in Chennai.
          task('just', '2026-12-10', { status: 'done', completed_at: '2026-12-15T20:00:00Z' }),
          task('earlier', '2026-12-10', { status: 'done', completed_at: '2026-12-15T10:00:00Z' }),
        ],
      },
      opts,
    )
    expect(list.done.map((i) => i.id)).toEqual(['just'])
    expect(list.overdue).toEqual([])
    expect([list.doneCount, list.total]).toEqual([1, 1])
  })

  it('hands reminders their row, so they can be ticked off', () => {
    const r = { id: 'r', title: 'Call', active: true, remind_date: '2026-12-16', remind_time: '18:00:00' }
    expect(todayList({ reminders: [r] }, opts).timed[0].source).toBe(r)
  })
})

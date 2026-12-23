import { beforeEach, describe, expect, it } from 'vitest'
import { buildCalendarItems } from '@lifetrack/core/calendar'
import { blankValues, toPayload, valuesFromItem } from '@lifetrack/core/calendarForm'
import { calendarItemFormSchema } from '@lifetrack/schemas'
import { setup } from './helpers'

// The phone's calendar against the shared rules: form values → payload → the same api calls the screen makes → what the month then shows.
const IST = 'Asia/Kolkata'
const prefs = { timezone: IST, default_duration: 60, default_alert: null }
let ctx: ReturnType<typeof setup>
beforeEach(() => { ctx = setup() })

const items = (from = '2026-12-01', to = '2026-12-31'): any[] =>
  buildCalendarItems({ events: ctx.store.peek('calendar_events'), exceptions: ctx.store.peek('calendar_event_exceptions'), tasks: ctx.store.peek('tasks') }, { from, to, tz: IST, today: '2026-12-23' })
const shown = () => items().map((i) => `${i.date} ${i.title} ${i.startMin / 60}`)
const payload = (v: any, tz = IST): any => (toPayload(calendarItemFormSchema.parse(v), { tz }) as any).values
const create = (o = {}) => ctx.api.createCalendarEvent(payload({ ...blankValues({ at: { date: '2026-12-21', startMin: 540 }, prefs, today: '2026-12-23' }), title: 'Standup', repeat: 'daily', ends: 'after', ends_after: 4, ...o }))
const edit = (item: any, scope: string, o: any, tz = IST) => ctx.api.saveCalendarEvent(item.row, payload({ ...valuesFromItem(item), ...o }, tz), { scope, occurrenceDate: item.occurrenceDate } as any)

describe('repeating events', () => {
  beforeEach(async () => { await create() })
  it('this event: one day changes', async () => {
    await edit(items()[1], 'this', { title: 'Retro' })
    expect(shown()).toEqual(['2026-12-21 Standup 9', '2026-12-22 Retro 9', '2026-12-23 Standup 9', '2026-12-24 Standup 9'])
  })
  it('this and following: earlier ones stay', async () => {
    await edit(items()[2], 'following', { start_time: '11:00', end_time: '12:00' })
    expect(shown()).toEqual(['2026-12-21 Standup 9', '2026-12-22 Standup 9', '2026-12-23 Standup 11', '2026-12-24 Standup 11'])
  })
  it('all events', async () => {
    await edit(items()[2], 'all', { title: 'Sync' })
    expect(shown().every((s) => s.includes('Sync'))).toBe(true)
    expect(items()).toHaveLength(4)
  })
  it('deletes in the same three scopes', async () => {
    const del = (n: number, scope: string) => ctx.api.deleteCalendarEvent(items()[n].row, { scope, occurrenceDate: items()[n].occurrenceDate } as any)
    await del(1, 'this')
    expect(items().map((i) => i.date)).toEqual(['2026-12-21', '2026-12-23', '2026-12-24'])
    await del(1, 'following')
    expect(items().map((i) => i.date)).toEqual(['2026-12-21'])
    await del(0, 'all')
    expect(items()).toEqual([])
  })
  it('an event planned in another zone keeps its time when one occurrence is edited after the user moved', async () => {
    const item = items()[1]
    await edit(item, 'this', { title: 'Retro' }, item.row.timezone) // the form reads times back in the event's own zone, not the new one in Settings
    expect(shown()[1]).toBe('2026-12-22 Retro 9')
    expect(ctx.tables.calendar_event_exceptions[0].starts_at).toBeNull()
  })
})

it('a timed task lands in tasks and shows on its day', async () => {
  const v = { ...blankValues({ kind: 'task', at: { date: '2026-12-24', startMin: 600 }, prefs, today: '2026-12-23' }), title: 'Pack' }
  await ctx.api.createTask(payload(v))
  expect(shown()).toEqual(['2026-12-24 Pack 10'])
  expect(ctx.store.peek('calendar_events')).toEqual([])
})

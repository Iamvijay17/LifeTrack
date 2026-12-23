import { describe, expect, it } from 'vitest'
import { calendarItemFormSchema, type CalendarItemForm } from '../src/calendarForm'

const form = (over: Partial<CalendarItemForm> = {}): CalendarItemForm => ({
  kind: 'event', title: 'Dentist', all_day: false, timed: false, start_date: '2026-12-23', start_time: '09:00', end_date: '2026-12-23', end_time: '10:00',
  category: 'personal', category_label: '', priority: 'medium', color: '', location: '', description: '', repeat: 'none', r_freq: 'weekly', r_interval: 1,
  r_weekdays: [], r_monthly: 'date', ends: 'never', ends_on: '', ends_after: 10, alerts: [], link_type: '', link_id: '', ...over,
})
const task = (over: Partial<CalendarItemForm> = {}) => form({ kind: 'task', start_date: '', start_time: '', end_date: '', end_time: '', ...over })
/** The messages a form is refused with, by field. */
const errors = (f: CalendarItemForm) => {
  const r = calendarItemFormSchema.safeParse(f)
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]))
}

describe('calendarItemFormSchema', () => {
  it.each<[string, CalendarItemForm]>([
    ['a timed event', form()],
    ['an all-day event over several days, without times', form({ all_day: true, start_time: '', end_time: '', end_date: '2026-12-25' })],
    ['an event that ends after midnight', form({ start_time: '23:00', end_date: '2026-12-24', end_time: '01:00' })],
    ['a task with no date', task()],
    ['a timed task', task({ timed: true, start_date: '2026-12-23', start_time: '09:00', end_time: '09:30' })],
    ['a custom weekly repeat that ends on its first day', form({ repeat: 'custom', r_weekdays: [3], ends: 'on', ends_on: '2026-12-23' })],
    ['a linked item', form({ link_type: 'goal', link_id: 'g1' })],
    ['a half-typed interval that is no longer shown', form({ repeat: 'weekly', r_interval: '', ends_after: '' })],
    ['a task after a link was started on the event side', task({ link_type: 'goal' })],
    ['a task after a custom repeat was started on the event side', task({ repeat: 'custom', r_interval: '' })],
    ['a repeating task after "ends after" was emptied on the event side', task({ start_date: '2026-12-23', repeat: 'daily', ends: 'after', ends_after: '' })],
  ])('accepts %s', (_name, f) => expect(errors(f)).toEqual({}))

  it.each<[string, CalendarItemForm, Record<string, string>]>([
    ['a blank title', form({ title: '  ' }), { title: 'Give it a title' }],
    ['a day that does not exist', form({ all_day: true, start_date: '2026-02-30' }), { start_date: 'Enter a valid date' }],
    ['an event without dates', form({ start_date: '', end_date: '' }), { start_date: 'Pick a date', end_date: 'Pick an end date' }],
    ['a timed event without times', form({ start_time: '', end_time: '' }), { start_time: 'Pick a start time', end_time: 'Pick an end time' }],
    ['an event that ends on an earlier day', form({ end_date: '2026-12-22' }), { end_date: 'It cannot end before it starts' }],
    ['an event that ends when it starts', form({ end_time: '09:00' }), { end_time: 'End time must be after the start' }],
    ['a timed task without a date', task({ timed: true, start_time: '09:00', end_time: '10:00' }), { start_date: 'Pick a date' }],
    ['a timed task that ends before it starts', task({ timed: true, start_date: '2026-12-23', start_time: '09:00', end_time: '08:00' }), { end_time: 'End time must be after the start' }],
    ['a repeating task without a date', task({ repeat: 'daily' }), { start_date: 'Repeating tasks need a date' }],
    ['a custom weekly repeat without days', form({ repeat: 'custom' }), { r_weekdays: 'Choose at least one day' }],
    ['a repeat that ends on no date', form({ repeat: 'daily', ends: 'on' }), { ends_on: 'Pick an end date' }],
    ['a repeat that ends before it starts', form({ repeat: 'daily', ends: 'on', ends_on: '2026-12-22' }), { ends_on: 'Must be on or after the start date' }],
    ['an empty custom interval', form({ repeat: 'custom', r_freq: 'daily', r_interval: '' }), { r_interval: 'At least 1' }],
    ['a link to nothing', form({ link_type: 'goal' }), { link_id: 'Choose which one' }],
    ['a sixth alert', form({ alerts: [0, 5, 10, 15, 30, 60] }), { alerts: 'At most 5 alerts' }],
  ])('refuses %s', (_name, f, want) => expect(errors(f)).toEqual(want))
})

import { z } from 'zod'
import { isValidDay } from '@lifetrack/utils'
import { CALENDAR_CATEGORIES } from './tables'

const day = z.string().refine((v) => v === '' || isValidDay(v), 'Enter a valid date')
const hhmm = z.string().regex(/^(\d{2}:\d{2})?$/, 'Pick a time')
/** Create / edit form of a calendar event or task. The conversions to and from rows are in @lifetrack/core/calendarForm. */
const itemForm = z
  .object({
    kind: z.enum(['event', 'task']),
    title: z.string().trim().min(1, 'Give it a title').max(200, 'Keep it under 200 characters'),
    all_day: z.boolean(),
    timed: z.boolean(), // tasks only: has a time of day
    start_date: day,
    start_time: hhmm,
    end_date: day,
    end_time: hhmm,
    category: z.enum(CALENDAR_CATEGORIES),
    category_label: z.string().trim().max(40, 'Keep it under 40 characters'),
    priority: z.enum(['low', 'medium', 'high', 'urgent']),
    color: z.string().regex(/^(#[0-9A-Fa-f]{6})?$/),
    location: z.string().trim().max(200, 'Keep it under 200 characters'),
    description: z.string().max(4000, 'Keep it under 4000 characters'),
    repeat: z.enum(['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly', 'custom']),
    r_freq: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
    r_interval: z.coerce.number({ error: 'Enter a number' }).int('Whole numbers only').min(1, 'At least 1').max(99, 'At most 99'),
    r_weekdays: z.array(z.number().int().min(0).max(6)),
    r_monthly: z.enum(['date', 'weekday']),
    ends: z.enum(['never', 'on', 'after']),
    ends_on: day,
    ends_after: z.coerce.number({ error: 'Enter a number' }).int('Whole numbers only').min(1, 'At least 1').max(999, 'At most 999'),
    alerts: z.array(z.number().int().min(0).max(40320)).max(5, 'At most 5 alerts'),
    link_type: z.enum(['', 'goal', 'topic', 'application', 'routine']),
    link_id: z.string(),
  })
  .superRefine((v, ctx) => {
    const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
    const needsDate = v.kind === 'event' || v.timed || v.repeat !== 'none'
    if (needsDate && !v.start_date)
      bad('start_date', v.repeat !== 'none' && v.kind === 'task' ? 'Repeating tasks need a date' : 'Pick a date')
    const timedItem = v.kind === 'event' ? !v.all_day : v.timed
    if (timedItem) {
      if (!v.start_time) bad('start_time', 'Pick a start time')
      if (!v.end_time) bad('end_time', 'Pick an end time')
    }
    if (v.kind === 'event') {
      if (!v.end_date) bad('end_date', 'Pick an end date')
      else if (v.start_date && v.end_date < v.start_date) bad('end_date', 'It cannot end before it starts')
      else if (!v.all_day && v.start_date && v.start_time && v.end_time && v.end_date === v.start_date && v.end_time <= v.start_time)
        bad('end_time', 'End time must be after the start')
    } else if (v.timed && v.start_time && v.end_time && v.end_time <= v.start_time) bad('end_time', 'End time must be after the start')
    if (v.repeat === 'custom' && v.r_freq === 'weekly' && v.r_weekdays.length === 0) bad('r_weekdays', 'Choose at least one day')
    if (v.repeat !== 'none' && v.ends === 'on') {
      if (!v.ends_on) bad('ends_on', 'Pick an end date')
      else if (v.start_date && v.ends_on < v.start_date) bad('ends_on', 'Must be on or after the start date')
    }
    if (v.link_type && !v.link_id) bad('link_id', 'Choose which one')
  })
/** Fields the form is not showing go back to a valid value, or something half-typed there would block saving with an error nobody can see. */
const withoutHidden = (v: unknown) => {
  if (typeof v !== 'object' || v === null) return v
  const f = v as z.input<typeof itemForm>
  const task = f.kind === 'task'
  // A task can repeat in fewer ways than an event. What was chosen on the event side and is not offered here counts as not chosen, as the form shows it.
  const repeat = task && f.repeat === 'custom' ? 'none' : f.repeat
  const ends = task && f.ends === 'after' ? 'never' : f.ends
  return {
    ...f,
    repeat,
    ends,
    ...(repeat === 'custom' ? {} : { r_interval: 1 }),
    ...(repeat !== 'none' && ends === 'after' ? {} : { ends_after: 10 }),
    ...(task ? { link_type: '', link_id: '' } : {}),
  }
}
export const calendarItemFormSchema = z.preprocess(withoutHidden, itemForm) as unknown as typeof itemForm
export type CalendarItemForm = z.input<typeof itemForm>

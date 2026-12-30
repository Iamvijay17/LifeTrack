// The calendar's create/edit form as plain data, shared by web and mobile: a form edits a flat object of strings and numbers, and these functions
// turn it into what the database stores (instants, a recurrence rule, alert offsets) and back. Validation is `calendarItemFormSchema` in @lifetrack/schemas.
import { addDays, diffDays, localDayMinutes, minutesToTime, timeToMinutes, zonedToMs } from '@lifetrack/utils'
import { DEFAULT_DURATION, categoryMeta, categoryOfTask, taskCategoryOf } from './calendar'
import { normalizeRule, presetOf, ruleFromPreset } from './calendarRecurrence'

const LINKS = { goal: 'goal_id', topic: 'topic_id', application: 'application_id', routine: 'routine_id' }
export const LINK_TYPES = [
  { value: '', label: 'Nothing' },
  { value: 'goal', label: 'A goal' },
  { value: 'topic', label: 'A learning topic' },
  { value: 'application', label: 'A job application' },
  { value: 'routine', label: 'A workout routine' },
]

const RULE_BLANK = { r_freq: 'weekly', r_interval: 1, r_weekdays: [], r_monthly: 'date', ends: 'never', ends_on: '', ends_after: 10 }

/**
 * Defaults for a brand new item. `at` carries what was clicked or dragged out: { date, startMin, endMin, allDay }.
 * @param {{ kind?: string, at?: { date?: string, startMin?: number | null, endMin?: number | null, allDay?: boolean, title?: string, noDate?: boolean, category?: string }, prefs: any, today: string }} opts
 */
export function blankValues({ kind = 'event', at = {}, prefs, today }) {
  const date = at.date ?? today
  const dur = prefs.default_duration ?? DEFAULT_DURATION
  const hasTime = at.startMin != null
  const startMin = hasTime ? at.startMin : null
  const endMin = hasTime ? (at.endMin ?? Math.min(1439, at.startMin + dur)) : null
  // All-day only when asked for (the + on a month cell). Everything else starts a timed event, at the next hour if no time was clicked.
  const allDay = kind === 'event' && !hasTime && at.allDay === true
  return {
    kind,
    title: at.title ?? '',
    all_day: allDay,
    timed: kind === 'task' && hasTime,
    start_date: at.noDate ? '' : date,
    start_time: hasTime ? minutesToTime(startMin) : kind === 'event' && !allDay ? nextHour(prefs) : '09:00',
    end_date: date,
    end_time: hasTime
      ? minutesToTime(endMin >= 1440 ? 1439 : endMin)
      : kind === 'event' && !allDay
        ? minutesToTime(Math.min(1439, timeToMinutes(nextHour(prefs)) + dur))
        : '10:00',
    category: at.category ?? 'personal',
    category_label: '',
    priority: 'medium',
    color: '',
    location: '',
    description: '',
    repeat: 'none',
    ...RULE_BLANK,
    alerts: prefs.default_alert != null ? [prefs.default_alert] : [],
    link_type: '',
    link_id: '',
  }
}
function nextHour(prefs) {
  const m = localDayMinutes(Date.now(), prefs.timezone).minutes
  return minutesToTime(Math.min(22 * 60, (Math.floor(m / 60) + 1) * 60))
}

function ruleFields(rule, start, until) {
  if (!rule) return { repeat: 'none', ...RULE_BLANK }
  const r = normalizeRule(rule, start)
  const preset = presetOf(rule, start)
  return {
    repeat: preset,
    r_freq: r.freq,
    r_interval: r.interval,
    r_weekdays: r.freq === 'weekly' ? r.byWeekday : [],
    r_monthly: r.monthlyBy ?? 'date',
    ends: r.until ? 'on' : r.count ? 'after' : 'never',
    ends_on: r.until ?? until ?? '',
    ends_after: r.count ?? 10,
  }
}

/** The form for an item already on the calendar. For an occurrence of a repeating event the dates are that occurrence's, the rule is the series'. */
export function valuesFromItem(item) {
  const row = item.row
  if (item.kind === 'task') {
    const timed = !!row.start_time
    return {
      ...blankValuesShell(),
      kind: 'task',
      title: row.title,
      timed,
      start_date: row.due_date ?? '',
      start_time: timed ? row.start_time.slice(0, 5) : '09:00',
      end_date: row.due_date ?? '',
      end_time: timed ? row.end_time.slice(0, 5) : '10:00',
      category: categoryOfTask(row),
      priority: row.priority,
      color: row.color ?? '',
      location: row.location ?? '',
      description: row.notes ?? '',
      alerts: [...(row.alert_minutes ?? [])],
      ...(row.recurrence !== 'none'
        ? { repeat: row.recurrence, ends: row.recurrence_until ? 'on' : 'never', ends_on: row.recurrence_until ?? '' }
        : {}),
    }
  }
  const link = Object.entries(LINKS).find(([, col]) => row[col])
  const midnight = !item.allDay && item.endMin >= 1440 // ends at 24:00 of its last day: 00:00 of the next one in the form
  return {
    ...blankValuesShell(),
    kind: 'event',
    title: item.title,
    all_day: item.allDay,
    start_date: item.date,
    start_time: item.allDay ? '09:00' : minutesToTime(item.startMin),
    end_date: midnight ? addDays(item.endDate, 1) : item.endDate,
    end_time: item.allDay ? '10:00' : midnight ? '00:00' : minutesToTime(item.endMin),
    category: item.category,
    category_label: row.category_label ?? '',
    priority: item.priority ?? 'medium',
    color: item.occurrence?.color ?? row.color ?? '',
    location: item.location,
    description: item.description,
    alerts: [...(item.alertMinutes ?? [])],
    link_type: link?.[0] ?? '',
    link_id: link ? row[link[1]] : '',
    ...ruleFields(row.rrule, localDayMinutes(row.starts_at, row.timezone).date),
  }
}
const blankValuesShell = () => ({
  kind: 'event',
  title: '',
  all_day: false,
  timed: false,
  start_date: '',
  start_time: '09:00',
  end_date: '',
  end_time: '10:00',
  category: 'personal',
  category_label: '',
  priority: 'medium',
  color: '',
  location: '',
  description: '',
  repeat: 'none',
  ...RULE_BLANK,
  alerts: [],
  link_type: '',
  link_id: '',
})

/** The recurrence rule a form describes, or null. `start` is the first occurrence's date. */
export function ruleFromValues(v, start) {
  if (v.repeat === 'none') return null
  let rule
  if (v.repeat === 'custom') {
    rule = { freq: v.r_freq, interval: Number(v.r_interval) || 1 }
    if (v.r_freq === 'weekly') rule.byWeekday = [...v.r_weekdays].sort((a, b) => a - b)
    if (v.r_freq === 'monthly') rule.monthlyBy = v.r_monthly
  } else rule = ruleFromPreset(v.repeat, start)
  if (v.ends === 'on') rule.until = v.ends_on
  else if (v.ends === 'after') rule.count = Number(v.ends_after)
  return rule
}

const at = (date, time, tz) => zonedToMs(date, time, tz)

/**
 * What to save. Events become instants in the user's timezone (an all-day event runs from local midnight to local midnight after its last day);
 * tasks keep their date and optional time of day, and map the calendar category back to the task categories.
 */
export function toPayload(v, { tz }) {
  const links = Object.fromEntries(Object.values(LINKS).map((c) => [c, null]))
  if (v.kind === 'event') {
    const startMs = v.all_day ? at(v.start_date, '00:00', tz) : at(v.start_date, v.start_time, tz)
    const endMs = v.all_day ? at(addDays(v.end_date, 1), '00:00', tz) : at(v.end_date, v.end_time, tz)
    return {
      kind: 'event',
      values: {
        title: v.title.trim(),
        description: v.description.trim(),
        location: v.location.trim(),
        category: v.category,
        category_label: v.category === 'custom' ? v.category_label.trim() : '',
        priority: v.priority,
        color: v.color || null,
        all_day: v.all_day,
        starts_at: new Date(startMs).toISOString(),
        ends_at: new Date(endMs).toISOString(),
        timezone: tz,
        rrule: ruleFromValues(v, v.start_date),
        alert_minutes: [...v.alerts].sort((a, b) => a - b),
        ...links,
        ...(v.link_type ? { [LINKS[v.link_type]]: v.link_id } : {}),
      },
    }
  }
  const repeats = v.repeat !== 'none' && v.repeat !== 'custom'
  return {
    kind: 'task',
    values: {
      title: v.title.trim(),
      notes: v.description.trim(),
      category: taskCategoryOf(v.category),
      priority: v.priority,
      color: v.color || null,
      location: v.location.trim(),
      due_date: v.start_date || null,
      start_time: v.timed && v.start_date ? v.start_time : null,
      end_time: v.timed && v.start_date ? v.end_time : null,
      alert_minutes: [...v.alerts].sort((a, b) => a - b),
      recurrence: repeats ? v.repeat : 'none',
      recurrence_until: repeats && v.ends === 'on' ? v.ends_on : null,
    },
  }
}

export const categoryColor = (key) => categoryMeta(key).color
/** How many days after the start date an event ends (0 = same day). */
export const spanDays = (v) => (v.end_date && v.start_date ? diffDays(v.end_date, v.start_date) : 0)

/**
 * True when a form's rule differs from the series' own: a new repeat rule applies to a series, never to one event of it. "Every week" follows the
 * event's day, so moving one event from Monday to Tuesday (`start` = the form's start date) is a move, not a new rule.
 */
export function ruleChanged(item, rrule, start = item.date) {
  const same = (a, b) => JSON.stringify(normalizeRule(a, item.occurrenceDate)) === JSON.stringify(normalizeRule(b, item.occurrenceDate))
  return !same(item.row.rrule, rrule) && !same(ruleFromValues(valuesFromItem(item), start), rrule)
}

/** The form after its start moved to `patch` ({ start_date?, start_time? }): the end moves with it, so the item keeps its length. A task never leaves its day. */
export function moveStart(v, patch) {
  const next = { ...v, ...patch }
  if (!next.start_date) return next
  if (v.kind === 'event' && v.all_day) return { ...next, end_date: addDays(next.start_date, Math.max(0, v.start_date && v.end_date ? diffDays(v.end_date, v.start_date) : 0)) }
  const wall = (date, time) => Date.parse(`${date}T${time || '00:00'}:00Z`) // wall-clock arithmetic only, no zone involved
  const from = v.start_date || next.start_date
  const length = wall(v.kind === 'event' ? v.end_date || from : from, v.end_time) - wall(from, v.start_time)
  const end = new Date(wall(next.start_date, next.start_time) + (length > 0 ? length : DEFAULT_DURATION * 60000)).toISOString()
  if (v.kind === 'event') return { ...next, end_date: end.slice(0, 10), end_time: end.slice(11, 16) }
  return { ...next, end_date: next.start_date, end_time: end.slice(0, 10) > next.start_date ? '23:59' : end.slice(11, 16) }
}

// GENERATED from packages/core/src/recurrence.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
import { addDays, addMonths, weekday, monthEnd } from '@lifetrack/utils'

export const RECURRENCES = [
  { value: 'none', label: 'Does not repeat' },
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Weekdays (Mon–Fri)' },
  { value: 'weekly', label: 'Every week' },
  { value: 'monthly', label: 'Every month' },
  { value: 'yearly', label: 'Every year' },
]
export const recurrenceLabel = (value) => RECURRENCES.find((r) => r.value === value)?.label ?? 'Repeats'

/**
 * The day of the month a monthly / yearly occurrence aims for: its own day, unless a shorter month cut it short (31st → 28 Feb), in which case the
 * series' original day (`anchorDay`) is aimed for again, so Jan 31 → Feb 28 → Mar 31 rather than staying on the 28th.
 */
const aimDay = (due, anchorDay) => {
  const day = Number(due.slice(8))
  return anchorDay > day && day === Number(monthEnd(due).slice(8)) ? anchorDay : day
}

/** `anchorDay` (optional) is the day of the month the series started on; see aimDay. */
export function nextDueDate(due, recurrence, anchorDay) {
  switch (recurrence) {
    case 'daily':
      return addDays(due, 1)
    case 'weekly':
      return addDays(due, 7)
    case 'weekdays': {
      let n = addDays(due, 1)
      while ([0, 6].includes(weekday(n))) n = addDays(n, 1)
      return n
    }
    case 'monthly': {
      const day = aimDay(due, anchorDay)
      const first = addMonths(due, 1)
      const last = Number(monthEnd(first).slice(8))
      return first.slice(0, 8) + String(Math.min(day, last)).padStart(2, '0')
    }
    case 'yearly': {
      // 29 Feb falls on 28 Feb in years without one, and returns to the 29th in the next leap year when the series' anchor day is known.
      const y = Number(due.slice(0, 4)) + 1
      const m = due.slice(5, 7)
      const last = Number(monthEnd(`${y}-${m}-01`).slice(8))
      return `${y}-${m}-${String(Math.min(aimDay(due, anchorDay), last)).padStart(2, '0')}`
    }
    default:
      return null
  }
}

/** The next occurrence of a recurring task, or null if it does not repeat / is past its end date. `anchorDay`: see nextDueDate. */
export function nextOccurrence(task, anchorDay) {
  if (!task.recurrence || task.recurrence === 'none' || !task.due_date) return null
  const next = nextDueDate(task.due_date, task.recurrence, anchorDay)
  if (!next) return null
  if (task.recurrence_until && next > task.recurrence_until) return null
  return next
}

/**
 * The occurrence that follows a recurring task once it is done, as a new row, or null when the series ends there. Never one in the past, so a late completion
 * does not spawn a pile of overdue copies.
 * Tasks keep no anchor column: the series' earliest occurrence still on record (`tasks`) gives the day it aims for, so a series on the 31st returns to the
 * 31st after a short month instead of staying on the 28th. Without the other occurrences it falls back to the task's own day.
 * @param {any} task
 * @param {any[]} tasks
 * @param {string} [today]
 */
export function followingTask(task, tasks, today) {
  const first = tasks.reduce((m, t) => (task.series_id && t.series_id === task.series_id && t.due_date && t.due_date < m ? t.due_date : m), task.due_date ?? '')
  const anchorDay = first ? Number(first.slice(8)) : undefined
  let next = nextOccurrence(task, anchorDay)
  while (next && today && next < today) next = nextDueDate(next, task.recurrence, anchorDay)
  if (!next || (task.recurrence_until && next > task.recurrence_until)) return null
  const { id, created_at, updated_at, ...rest } = task
  return { ...rest, due_date: next, status: 'pending', started_at: null, completed_at: null }
}

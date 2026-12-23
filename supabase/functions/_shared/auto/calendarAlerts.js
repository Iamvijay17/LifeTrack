// GENERATED from packages/core/src/calendarAlerts.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Which calendar alerts are due right now, and the notification each one becomes. Pure. The web app (useCalendarAlerts) and the send-reminders Edge
// Function (see scripts/sync-function-core.mjs) both use this file, so an alert has the same time, words and dedupe key whichever of them raises it.
// The rules themselves (when an alert goes off, repeats, exceptions, the 15 minute limit) stay in calendar.js and calendarRecurrence.js.
import { addDays, dateStrInTz } from '@lifetrack/utils'
import { alertSchedule, alertText, buildCalendarItems, dueAlerts } from './calendar.js'
import { fromItemPriority } from './notifications.js'
import { CLIENT_GRACE_MINUTES } from './reminders.js'

/** The longest alert the database accepts: four weeks before. */
export const MAX_ALERT_MINUTES = 40320
/** An alert is raised at most this long after its time. Later than that it is skipped, never replayed. */
export const ALERT_LATE_MS = 15 * 60_000
/** An open app waits this long, so that the server (which also pushes to the phone) goes first. The app is only the fallback. */
export const ALERT_CLIENT_GRACE_MS = CLIENT_GRACE_MINUTES * 60_000

/** How many days ahead items have to be looked at: as far as the longest alert among these rows reaches. */
export function alertHorizonDays({ tasks, events, exceptions }) {
  let max = 0
  for (const list of [tasks, events, exceptions]) for (const r of list ?? []) for (const m of r.alert_minutes ?? []) if (m > max) max = m
  return Math.ceil(Math.min(max, MAX_ALERT_MINUTES) / 1440) + 1
}

/** Every alert of these rows around now, soonest first. `d` is { tasks, events, exceptions } of ONE person, `tz` their timezone. */
export function calendarAlertSchedule(d, { tz, nowMs }) {
  const today = dateStrInTz(nowMs, tz)
  // An event is dated in its own timezone, which can be a day away from the person's: two days back covers that and an alert raised late.
  const range = { from: addDays(today, -2), to: addDays(today, alertHorizonDays(d) + 1) }
  return alertSchedule(buildCalendarItems({ tasks: d.tasks, events: d.events, exceptions: d.exceptions }, { ...range, tz, today, nowMs }), { tz })
}

/** The alerts to raise now. */
export const dueCalendarAlerts = (d, { tz, nowMs }) => dueAlerts(calendarAlertSchedule(d, { tz, nowMs }), nowMs, ALERT_LATE_MS)

/** The notification an alert becomes. `due_at` is when the alert was meant to go off. */
export const alertNotification = (alert, nowMs) => ({
  kind: 'event',
  title: alertText(alert, nowMs).slice(0, 200),
  body: '',
  link: `/calendar?view=day&date=${alert.item.date}`,
  priority: fromItemPriority(alert.item.priority),
  due_at: new Date(alert.fireAtMs).toISOString(),
  dedupe_key: alert.key,
})

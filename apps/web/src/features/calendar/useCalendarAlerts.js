import { useEffect, useRef } from 'react'
import { ALERT_CLIENT_GRACE_MS, ALERT_LATE_MS, alertNotification, calendarAlertSchedule } from '@lifetrack/core/calendarAlerts'
import { dueAlerts } from '@/domain/calendar'
import { isKindEnabled } from '@/domain/reminders'
import { useTables } from '@/hooks/store'
import { useSettings } from '@/hooks/useSettings'
import { useToday } from '@/hooks/useToday'
import { raiseCalendarAlert } from '@/services/calendarApi'

// Calendar settings used to define this; it now lives with the rest of the notification centre. Kept here so the calendar's settings keep importing it.
export { useBrowserNotifications } from '@/features/notifications/browserNotifications'

const TICK_MS = 30_000

/**
 * While LifeTrack is open: turns the alerts you set on events and tasks into notifications when their time comes.
 *  - Each alert has a key (which item, which occurrence, which offset). The key is the notification's dedupe_key, which is unique per user in the
 *    database, so with LifeTrack open on a phone and a laptop (or in two tabs) only the first insert wins and you are told once.
 *  - Showing it (a toast in the app, a browser notification when the page is in the background) is not done here: the notification centre announces
 *    every new notification the same way, so quiet hours, priority and the browser-notification switch apply to calendar alerts too.
 *  - An alert that is more than 15 minutes late (a laptop that was asleep) is skipped rather than replayed.
 *  - The send-reminders Edge Function raises the same alerts with the same keys, and pushes them to the phone. It goes first: this waits two minutes
 *    after an alert's time and is only the fallback for when the server job is not running.
 */
export function useCalendarAlerts() {
  const { settings, row } = useSettings()
  const { data } = useTables('tasks', 'calendar_events', 'calendar_event_exceptions')
  const tz = settings.timezone
  const raised = useRef(new Set()) // keys this tab has already handled, so a minute tick never retries a lost race
  const notify = useRef(true)
  notify.current = isKindEnabled(settings.notification_prefs, 'event')

  const schedule = useRef([])
  // Recomputed when your data changes (and when the day turns), not on every tick.
  const day = useToday()
  useEffect(() => {
    if (!row) return
    schedule.current = calendarAlertSchedule(
      { tasks: data.tasks, events: data.calendar_events, exceptions: data.calendar_event_exceptions },
      { tz, nowMs: Date.now() },
    )
  }, [row, data.tasks, data.calendar_events, data.calendar_event_exceptions, tz, day])

  useEffect(() => {
    if (!row) return undefined
    let busy = false
    const run = async () => {
      if (busy || !notify.current) return
      busy = true
      try {
        const now = Date.now()
        for (const a of dueAlerts(schedule.current, now, ALERT_LATE_MS, ALERT_CLIENT_GRACE_MS)) {
          if (raised.current.has(a.key)) continue
          raised.current.add(a.key)
          try {
            const { dedupe_key: key, due_at: dueAt, title, body, link, priority } = alertNotification(a, now)
            await raiseCalendarAlert({ key, title, body, link, priority, dueAt })
          } catch {
            raised.current.delete(a.key) // a failed save is retried on the next tick
          }
        }
      } finally {
        busy = false
      }
    }
    run()
    const id = setInterval(run, TICK_MS)
    window.addEventListener('focus', run)
    return () => {
      clearInterval(id)
      window.removeEventListener('focus', run)
    }
  }, [row])
}

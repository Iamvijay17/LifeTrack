import { useEffect } from 'react'
import { sourceCandidates, SOURCE_TABLES, staleSources } from '@lifetrack/core/notificationSources'
import { categoryEnabled, notificationSettings } from '@lifetrack/core/notifications'
import { todayStr } from '@lifetrack/utils'
import { api, queryClient } from '../../data/client'
import { useTable } from '../../data/useTable'
import { tableKey } from '../../data/queryStore'
import { useSettings } from '../../hooks/useSettings'

// The kinds whose notifications say how things stand, and can be checked from tables the phone already holds.
const KINDS = ['task', 'habit', 'workout'] as const
// Marked read once: a notification you mark unread again stays unread. Outside the component, which is mounted again after every unlock.
const settled = new Set<string>()

/**
 * Brings "3 overdue tasks" and the like up to date as you finish things on the phone, or marks them read when nothing is left (the web app does the
 * same while it is open). The phone does not raise these; it only stops them saying what is no longer true.
 */
export function useSettleSources() {
  const { settings, row } = useSettings()
  const notifications = useTable('notifications')
  const tasks = useTable('tasks')
  const habits = useTable('habits')
  const habitLogs = useTable('habit_logs')
  const habitPauses = useTable('habit_pauses')
  const workouts = useTable('workouts')
  const routines = useTable('routines')

  useEffect(() => {
    if (!row) return // wait until the real timezone has loaded
    const options = notificationSettings(settings.notification_settings)
    if (!options.smart) return
    const prefs: Record<string, boolean> = { ...settings.notification_prefs }
    const asOf: Record<string, number> = {}
    const kinds = KINDS.filter((kind) => {
      const states = (SOURCE_TABLES as Record<string, string[]>)[kind]!.map((t) => queryClient.getQueryState(tableKey(t)))
      // A table that has not arrived, or whose last fetch failed, says nothing about what is left.
      const known = categoryEnabled(prefs, kind) && states.every((s) => s?.status === 'success')
      if (known) asOf[kind] = Math.max(...states.map((s) => s!.dataUpdatedAt))
      else prefs[kind] = false
      return known
    })
    const nowMs = Date.now()
    const candidates = sourceCandidates(
      {
        tasks: tasks.rows, habits: habits.rows, habitLogs: habitLogs.rows, habitPauses: habitPauses.rows,
        workouts: workouts.rows, routines: routines.rows,
      },
      { nowMs, tz: settings.timezone, settings: options, prefs, user: settings },
    )
    const { done, changed } = staleSources(notifications.rows, candidates, { today: todayStr(settings.timezone), kinds, asOf })
    for (const { row: n, patch } of changed) api.refreshNotification(n, patch).catch(() => {})
    for (const n of done) {
      if (settled.has(n.id)) continue
      settled.add(n.id)
      api.markNotificationRead(n).catch(() => settled.delete(n.id))
    }
  }, [row, settings, notifications.rows, tasks.rows, habits.rows, habitLogs.rows, habitPauses.rows, workouts.rows, routines.rows])
}

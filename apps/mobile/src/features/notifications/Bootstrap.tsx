import { useContext, useEffect, useMemo, useRef } from 'react'
import { AppState } from 'react-native'
import * as Notifications from 'expo-notifications'
import { useRouter } from 'expo-router'
import { clientNowTime } from '@lifetrack/core/reminders'
import { healthCandidates, healthReminders } from '@lifetrack/core/healthWellness'
import { healthRecapCandidates, healthRecapPrefs } from '@lifetrack/core/healthInsights'
import { coveredModules } from '@lifetrack/core/moduleLocks'
import { dueCandidates, SOURCE_CLIENT_GRACE_MS } from '@lifetrack/core/notificationSources'
import { categoryEnabled, countUnread } from '@lifetrack/core/notifications'
import { timeStrInTz, todayStr } from '@lifetrack/utils'
import { api, queryClient, store } from '../../data/client'
import { healthLogsWithDrinks } from '@lifetrack/core/nutrition'
import { useTable } from '../../data/useTable'
import { tableKey } from '../../data/queryStore'
import { useNow } from '../../hooks/useNow'
import { useSettings } from '../../hooks/useSettings'
import { useAuth } from '../../providers/AuthProvider'
import { SecurityContext } from '../security/SecurityContext'
import { showSmartToast } from '../smart/SmartToast'
import { ensureChannels, pushService, snoozeAlerts } from './index'
import { notificationIdFromData, routeFromNotificationData } from './payload'
import { isSnoozeAlert } from './snoozeAlerts'
import { presentationFor } from './timerNotifier'
import { useSettleSources } from './useSettleSources'

// Whether NotificationsBootstrap is mounted, so also: signed in and not locked. Then the app itself says that a snooze has ended.
let inApp = false

// While the app is open, show incoming notifications as banners (and in the notification list) with sound.
Notifications.setNotificationHandler({
  handleNotification: async (n) => presentationFor(n.request.content.data, AppState.currentState ?? 'active', inApp),
})

// Taps already acted on. useLastNotificationResponse keeps returning the SAME last response for as long as the process lives, and this component is mounted
// again every time the app lock opens (nothing is mounted while it is locked), so the memory must outlive the component: otherwise every unlock would
// re-open the screen of a notification tapped hours ago.
const handled = new Set<string>()

const markRead = (data: unknown) => {
  const nid = notificationIdFromData(data)
  if (nid) store.update('notifications', nid, { read_at: new Date().toISOString() }).catch(() => {})
}

/** Mounted for the signed-in, unlocked app: channels, token refresh, tap routing, unread badge and the reminder fallback runner. */
export function NotificationsBootstrap() {
  const router = useRouter()
  const { settings, row } = useSettings()
  const { rows, loading, error } = useTable('notifications')
  const prefs = useRef(settings.notification_prefs)
  prefs.current = settings.notification_prefs
  useSettleSources()

  // Channels + keep this device's push token fresh (never prompts) + react to token rotation.
  useEffect(() => {
    ensureChannels().catch(() => {})
    pushService.refresh().catch(() => {})
    const sub = Notifications.addPushTokenListener(() => { pushService.refresh().catch(() => {}) })
    return () => sub.remove()
  }, [])

  // Tapping a notification — from a cold start, background or foreground — opens the right screen and marks it read.
  const last = Notifications.useLastNotificationResponse()
  useEffect(() => {
    if (!last) return
    const id = last.notification.request.identifier
    if (handled.has(id) || last.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return
    handled.add(id)
    const data = last.notification.request.content.data
    markRead(data)
    // A timer belongs to the screen it was started on. If that is still the one in front, stay there: a second copy on top would hide a half-filled workout.
    const go = data?.kind === 'timer' ? router.navigate : router.push
    setTimeout(() => go(routeFromNotificationData(data) as never), 0) // let the navigator mount first on a cold start
  }, [last, router])

  // The end of a snooze (see snoozeAlerts.ts): scheduled on this phone, and kept in step with the notifications and the settings.
  const userId = useAuth().session?.user?.id
  const lock = useContext(SecurityContext)?.state
  const covered = useMemo(() => coveredModules(lock), [lock])
  useEffect(() => { if (userId) snoozeAlerts.start(userId).catch(() => {}) }, [userId])
  useEffect(() => {
    // Only from the server's own answer: before it, "no rows" would cancel everything.
    if (!userId || !row || queryClient.getQueryData(tableKey('notifications')) === undefined) return
    snoozeAlerts.sync({ rows, tz: settings.timezone, prefs: settings.notification_prefs, notificationSettings: settings.notification_settings, covered }).catch(() => {})
  }, [userId, row, rows, settings.timezone, settings.notification_prefs, settings.notification_settings, covered])
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') snoozeAlerts.resync().catch(() => {}) }) // the permission may have changed
    return () => sub.remove()
  }, [])
  useEffect(() => {
    inApp = true
    const sub = Notifications.addNotificationReceivedListener((n) => {
      const { content, identifier } = n.request
      const { data } = content
      if (!isSnoozeAlert(data) || AppState.currentState !== 'active') return
      const open = () => { markRead(data); router.push(routeFromNotificationData(data) as never) }
      // In the open app it can say everything, also when the alert itself says little because of a lock.
      const { title, body } = store.peek('notifications').find((x) => x.id === notificationIdFromData(data)) ?? content
      showSmartToast({ id: identifier, title: title ?? '', description: body || undefined, duration: 10_000, action: { label: 'Open', onPress: open } })
    })
    return () => { inApp = false; sub.remove() }
  }, [router])

  // App icon badge = what is unread in the inbox: a snoozed or dismissed one does not count, and a snoozed one counts again when it is due.
  // Until the inbox has been loaded, which needs a connection, it stays as it is.
  const unread = countUnread(rows, useNow(30_000))
  const known = !loading && !error
  useEffect(() => { if (known) Notifications.setBadgeCountAsync(unread).catch(() => {}) }, [known, unread])

  // Fallback: if the server job is not running, turn due reminders into notifications from the app. It waits a short grace
  // period so the server (which also sends the push) always goes first. Idempotent via the notification dedupe key.
  useEffect(() => {
    if (!row) return // wait until the real timezone has loaded
    const tz = settings.timezone
    let busy = false
    const run = async () => {
      if (busy) return
      busy = true
      try { await api.fireDueReminders(todayStr(tz), clientNowTime(timeStrInTz(new Date(), tz)), prefs.current, { tz }) } catch { /* retried on the next tick */ } finally { busy = false }
    }
    run()
    const id = setInterval(run, 60_000)
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') run() })
    return () => { clearInterval(id); sub.remove() }
  }, [row, settings.timezone])

  // Health reminders (off unless switched on). The server job goes first here too: it raises the same ones and also reaches a closed app. The dedupe key is
  // unique, so whichever is second makes no second copy.
  const latest = useRef(settings)
  latest.current = settings
  const wantsHealth = !!row && (healthRecapPrefs(settings).on || Object.values(healthReminders(settings)).some((r) => r.on))
  useEffect(() => {
    if (!wantsHealth) return
    const tried = new Set<string>()
    let busy = false
    const run = async () => {
      if (busy || !categoryEnabled(prefs.current, 'health')) return
      busy = true
      try {
        await Promise.all([store.load('health_logs'), store.load('notifications'), store.load('water_logs').catch(() => {})]) // drinks are optional (migration 0009)
        const nowMs = Date.now()
        const existing = new Set(store.peek('notifications').map((n) => n.dedupe_key))
        const ctx = { nowMs, tz: latest.current.timezone, user: latest.current }
        const data = { healthLogs: healthLogsWithDrinks(store.peek('health_logs'), store.peek('water_logs')) }
        const all = [...healthCandidates(data, ctx), ...healthRecapCandidates(data, ctx)]
        for (const c of dueCandidates(all, nowMs, SOURCE_CLIENT_GRACE_MS)) {
          if (tried.has(c.key) || existing.has(c.key)) continue
          await api.raiseNotification({ key: c.key, kind: c.kind, title: c.title, body: c.body, link: c.link, priority: c.priority })
          tried.add(c.key)
        }
      } catch { /* retried on the next tick */ } finally { busy = false }
    }
    run()
    const id = setInterval(run, 60_000)
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') run() })
    return () => { clearInterval(id); sub.remove() }
  }, [wantsHealth])

  return null
}

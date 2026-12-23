import { useMemo } from 'react'
import { Alert } from 'react-native'
import { toAppError } from '@lifetrack/data'
import { calendarPrefs } from '@lifetrack/core/calendarView'
import { notificationSettings } from '@lifetrack/core/notifications'
import { api, store } from '../../data/client'
import { useSettings } from '../../hooks/useSettings'
import { showSmartToast } from '../smart/SmartToast'
import { createNotificationActions, whenText } from './actions'
import { createSettingsWriter, type NotificationSettings } from './settingsWriter'

const writer = createSettingsWriter(store as any)
const fail = (e: unknown) => Alert.alert('Could not save', toAppError(e).message)

/** The notification settings (with defaults), the category switches, how to say a time, and everything you can do to a notification. */
export function useNotificationCenter() {
  const { settings: user } = useSettings()
  const tz = user.timezone
  const hour12 = calendarPrefs(user).time_format === '12h'
  const settings = useMemo(() => notificationSettings(user.notification_settings) as NotificationSettings, [user.notification_settings])
  const when = useMemo(() => (ms: number, nowMs = Date.now()) => whenText(ms, tz, nowMs, hour12), [tz, hour12])
  const actions = useMemo(
    () => createNotificationActions({ api, store: store as any, when, fail, say: (t) => { showSmartToast({ ...t, dedupeMs: 0 }) } }),
    [when],
  )
  return { tz, settings, prefs: user.notification_prefs, when, actions, update: writer.update, setCategory: writer.setCategory }
}

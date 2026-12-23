import { useMemo } from 'react'
import { notificationSettings } from '@lifetrack/core/notifications'
import { useSettings } from '@/hooks/useSettings'
import { saveCategory, saveNotificationSettings } from './settingsWriter'

/**
 * The notification centre's settings (user_settings.notification_settings, with defaults), the per-category switches that already existed
 * (notification_prefs) and the timezone every time in them is read in.
 */
export function useNotificationSettings() {
  const { settings, row } = useSettings()
  const stored = settings.notification_settings
  const value = useMemo(() => notificationSettings(stored), [stored])
  return {
    settings: value,
    prefs: settings.notification_prefs,
    calendarBrowser: settings.calendar_prefs?.browser_notifications === true,
    tz: settings.timezone,
    userId: row?.user_id ?? null,
    loaded: !!row,
    update: saveNotificationSettings,
    setCategory: saveCategory,
    userSettings: settings,
  }
}

// Runs when a quick-log button is tapped and LifeTrack is closed or in the background (Android). expo-notifications starts the app's JavaScript
// in the background and calls this task; it logs the answer without opening any screen. It is imported from app/_layout.tsx so it exists
// as soon as the app's JavaScript loads, which is what a background start needs (the task must be defined at module level).
import { Platform } from 'react-native'
import * as Notifications from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import { quickLogs } from './index'
import { widget } from '../widget'

export const QUICK_LOG_TASK = 'lifetrack-quick-log-action'

TaskManager.defineTask(QUICK_LOG_TASK, async ({ data, error }: TaskManager.TaskManagerTaskBody<unknown>) => {
  // Also called for every other notification the app gets; only our own buttons ("ql:water:250", "ql:skip") do anything.
  if (error || !data || typeof data !== 'object' || !('actionIdentifier' in data)) return
  try {
    if ((await quickLogs.handleResponse(data as Notifications.NotificationResponse)) === 'logged') await widget.refresh({ force: true }) // the drink shows on the home screen widget too
  } catch { /* nothing to tell: the notification stays as it was */ }
})

if (Platform.OS === 'android') Notifications.registerTaskAsync(QUICK_LOG_TASK).catch(() => {})

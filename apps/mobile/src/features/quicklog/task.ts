// What happens when a button of a quick-log reminder is tapped (Android). With LifeTrack closed or in the background, expo-notifications starts the app's
// JavaScript and calls the task here; it logs the answer without opening any screen. With LifeTrack on the screen, only the listener here is told.
// Imported from the entry file (index.ts), not from app/_layout.tsx: Expo Router loads its screens only when the first one is drawn, which never happens in a
// background start. Without the task, the tap is lost and expo-task-manager also removes the registration. The listener is here and not in a component, because
// no component of the signed-in app exists while the app lock is closed.
import { AppState } from 'react-native'
import * as Notifications from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import { store } from '../../data/client'
import { quickLogs } from './index'
import { widget } from '../widget'

export const QUICK_LOG_TASK = 'lifetrack-quick-log-action'

TaskManager.defineTask(QUICK_LOG_TASK, async ({ data, error }: TaskManager.TaskManagerTaskBody<unknown>) => {
  // Also called for every other notification the app gets; only our own buttons ("ql:water:250", "ql:skip") log anything.
  const tapped = !error && !!data && typeof data === 'object' && 'actionIdentifier' in data
  await Promise.allSettled([
    tapped ? quickLogs.handleResponse(data as Notifications.NotificationResponse, () => widget.refresh({ force: true })) : null, // the drink shows on the home screen widget too
    quickLogs.planAhead(), // the days after, while the confirmation is still there
  ])
})
Notifications.registerTaskAsync(QUICK_LOG_TASK).catch(() => {})

Notifications.addNotificationResponseReceivedListener((r) => {
  if (AppState.currentState !== 'active') return // the task has it
  quickLogs.handleResponse(r, () => Promise.all(['water_logs', 'health_logs'].map((t) => store.refetch(t)))).catch(() => {})
})

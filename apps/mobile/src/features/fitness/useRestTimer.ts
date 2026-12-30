import { useSyncExternalStore } from 'react'
import { AccessibilityInfo, AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Notifications from 'expo-notifications'
import { createRestTimer, restLeft, restWords } from '@lifetrack/core/restTimer'
import { useNow } from '../../hooks/useNow'
import { haptics } from '../../lib/haptics'
import { createRestNotifier, type Rest } from './restNotifier'

const REST_KEY = 'lifetrack:rest-timer'
const LENGTH_KEY = 'lifetrack:rest-length'
const FRESH_MS = 3000 // later than this the notification already told them

const save = (key: string, value: string | null) => { (value == null ? AsyncStorage.removeItem(key) : AsyncStorage.setItem(key, value)).catch(() => { /* the timer still works without storage */ }) }
const inFront = () => AppState.currentState === 'active'

const notifier = createRestNotifier({
  schedule: (content, seconds) => Notifications.scheduleNotificationAsync({
    content: { ...content, sound: 'default' },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds, channelId: 'timers' },
  }),
  cancel: (id) => Notifications.cancelScheduledNotificationAsync(id),
  storage: AsyncStorage,
  canNotify: async () => (await Notifications.getPermissionsAsync()).granted,
})

/** One rest timer for the app, kept outside React so it carries on when the workout sheet closes, the screen changes or the app is in the background. */
export const restTimer = createRestTimer({
  onChange: (rest, reason) => {
    save(REST_KEY, rest && JSON.stringify(rest))
    // Ended in the background: this code can run a moment before the OS shows the alert, so cancelling now would swallow it.
    if (reason !== 'done' || inFront()) notifier.sync(rest)
    if (reason === 'start' && rest) AccessibilityInfo.announceForAccessibility(`Rest started, ${restWords(rest.seconds)}`)
  },
  onLength: (seconds) => save(LENGTH_KEY, String(seconds)),
  onDone: ({ lateMs }) => {
    if (!inFront() || lateMs > FRESH_MS) return
    haptics.success()
    AccessibilityInfo.announceForAccessibility('Rest over. Ready for your next set.')
  },
})
AsyncStorage.multiGet([REST_KEY, LENGTH_KEY]).then(([rest, length]) => {
  restTimer.restore({ rest: rest[1], length: length[1] })
  const running = restTimer.get().rest
  if (running) notifier.sync(running) // scheduled again: Android forgets alarms when an app is force-stopped
}).catch(() => {})
AppState.addEventListener('change', (s) => { if (s === 'active') restTimer.check() })

export function useRestTimer() {
  const state = useSyncExternalStore(restTimer.subscribe, restTimer.get) as { length: number; rest: Rest | null; done: boolean }
  const now = useNow(500, !!state.rest)
  return { ...state, left: restLeft(state.rest, now) }
}

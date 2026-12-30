import { useCallback, useEffect, useRef, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { getUserId } from '@lifetrack/data'
import { uid } from '@lifetrack/utils'
import { focusLeft, isFinished, isRunning, pauseFocus, resumeFocus, startFocus, stopFocus } from '@lifetrack/core/focusTimer'
import { askForTimerNotificationsOnce, timerNotifier } from '../features/notifications'
import { useNow } from './useNow'

/** Per person: on a shared phone, one must not find the other's timer, and certainly not have it saved to their own account. */
const keyFor = () => `lifetrack:focus-timer:${getUserId() ?? 'anon'}`
export interface FocusState {
  id: string; mode: 'focus' | 'short_break' | 'long_break'; plannedMinutes: number; endsAt: number | null; pausedLeft: number | null
  taskId: string | null; topicId: string | null; label: string; startedAt: number
  /** Seconds really spent, on a timer that was stopped early. */
  spent?: number
}

/**
 * Pomodoro countdown (same state machine as web). Driven by an absolute end time, persisted on this device so it
 * survives backgrounding and app restarts; a timer that ended while the app was closed finishes on next open.
 * A timer that has ended goes to `onFinish`, and is forgotten only when that says it is dealt with (true). Until then it stays on this phone and is tried
 * again with `retry`, or the next time this screen opens: without a connection a finished block must not be lost.
 * `canSave`: false while the account's settings, and so its time zone, are not known yet.
 */
export function useFocusTimer({ onFinish, canSave }: { onFinish: (t: FocusState) => Promise<boolean>; canSave: boolean }) {
  const [t, setT] = useState<FocusState | null>(null)
  const [ready, setReady] = useState(false)
  const [failedId, setFailedId] = useState<string | null>(null)
  const [key] = useState(keyFor)
  const finish = useRef(onFinish); finish.current = onFinish
  const given = useRef<string | null>(null) // the timer that has gone to onFinish
  const failed = !!t && failedId === t.id
  const now = useNow(500, isRunning(t) && !failed)

  useEffect(() => {
    AsyncStorage.getItem(key).then((raw) => { if (raw) try { setT(JSON.parse(raw)) } catch { /* ignore corrupt state */ } }).finally(() => setReady(true))
  }, [key])
  const update = useCallback((next: FocusState) => {
    setT(next)
    AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => { /* the timer still works without storage */ })
  }, [key])
  /** Not if another timer has taken its place: the screen may have been left and opened again while the save was on its way. */
  const forget = useCallback(async (id: string) => {
    setT((shown) => (shown?.id === id ? null : shown))
    const raw = await AsyncStorage.getItem(key).catch(() => null)
    if (raw?.includes(id)) await AsyncStorage.removeItem(key).catch(() => {})
  }, [key])

  // Keep one OS notification scheduled for the end of the running timer (cancelled on pause/stop/finish).
  useEffect(() => { if (ready) timerNotifier.sync(t).catch(() => {}) }, [ready, t?.endsAt, t?.mode, t?.plannedMinutes]) // eslint-disable-line react-hooks/exhaustive-deps -- the timer object is new on every change; these decide when it ends

  const over = !!t && (t.spent != null || isFinished(t, now))
  const complete = useCallback(async (done: FocusState) => {
    given.current = done.id
    setFailedId(null)
    if (await finish.current(done).catch(() => false)) await forget(done.id)
    else setFailedId(done.id)
  }, [forget])
  useEffect(() => { if (ready && canSave && t && over && given.current !== t.id) void complete(t) }, [ready, canSave, t, over, complete])

  return {
    ready, timer: t, left: focusLeft(t, now), running: isRunning(t) && !over, over, failed,
    start: async (cfg: Omit<FocusState, 'id' | 'endsAt' | 'pausedLeft' | 'startedAt' | 'spent'>) => { await askForTimerNotificationsOnce().catch(() => {}); update(startFocus({ ...cfg, id: uid() }, Date.now())) },
    pause: () => t && update(pauseFocus(t, Date.now())),
    resume: () => t && update(resumeFocus(t, Date.now())),
    /** Stop early and save the time spent. */
    stop: () => { if (t && !over) update(stopFocus(t, Date.now())) },
    retry: () => { if (t && failed) void complete(t) },
    /** Forget it without saving: a break, or a block nobody wants. */
    discard: () => { if (t) void forget(t.id) },
  }
}

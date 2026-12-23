import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { createRestTimer, restLeft } from '@lifetrack/core/restTimer'
import { useNow } from '@/hooks/useNow'
import { sound } from '@/lib/interaction/SoundManager'

// One rest timer per browser, kept outside React so it carries on when the workout form closes or the page changes.
const REST_KEY = 'lifetrack:rest-timer'
const LENGTH_KEY = 'lifetrack:rest-length'
const STALE_MS = 60_000 // the computer slept through the end: a cue now would be about a rest long gone

/** undefined when storage is blocked, null when nothing is saved. */
const read = (key) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return undefined
  }
}
const write = (key, value) => {
  try {
    value == null ? localStorage.removeItem(key) : localStorage.setItem(key, value)
  } catch {
    /* the timer still works without storage */
  }
}

export const restTimer = createRestTimer({
  onChange: (rest) => write(REST_KEY, rest && JSON.stringify(rest)),
  onLength: (seconds) => write(LENGTH_KEY, String(seconds)),
  // Several tabs count the same rest: the first to finish clears it, and the others then stay quiet.
  claim: (rest) => {
    const raw = read(REST_KEY)
    return raw === undefined || raw === JSON.stringify(rest)
  },
  onDone: ({ watched, lateMs }) => {
    if (lateMs > STALE_MS) return
    sound.play('notify')
    if (!watched) toast('Rest over', { description: 'Ready for your next set.' }) // the form says so itself when it is open
  },
})
restTimer.restore({ rest: read(REST_KEY), length: read(LENGTH_KEY) })
window.addEventListener('storage', (e) => {
  if (e.key === REST_KEY) restTimer.follow(e.newValue)
})

/** { length, rest, done, left }, re-rendering twice a second while a rest is running. */
export function useRestTimer() {
  const state = useSyncExternalStore(restTimer.subscribe, restTimer.get)
  const now = useNow(500, !!state.rest)
  return { ...state, left: restLeft(state.rest, now) }
}

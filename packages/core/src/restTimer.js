// Rest timer between sets, shared by web and mobile. Driven by an absolute end timestamp, so it stays correct in the background, across
// page changes and after a reload. The store lives outside React: a rest keeps running (and ends) with the workout form closed.
import { remainingSeconds } from './focus'

export const REST_PRESETS = [60, 90, 120, 180]
export const DEFAULT_REST_SECONDS = 90
export const REST_STEP_SECONDS = 15
export const MAX_REST_SECONDS = 3600

/** 90 → '1:30' */
export const restClock = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
/** 90 → '1 minute 30 seconds', for screen readers. */
export function restWords(secs) {
  const m = Math.floor(secs / 60), s = secs % 60
  const part = (n, unit) => (n ? `${n} ${unit}${n === 1 ? '' : 's'}` : '')
  return [part(m, 'minute'), part(s, 'second')].filter(Boolean).join(' ') || '0 seconds'
}

/** Seconds left in a rest { seconds, endsAt }; never more than its length, whatever the caller's clock says. */
export const restLeft = (rest, nowMs) => (rest ? Math.min(rest.seconds, remainingSeconds(rest.endsAt, nowMs)) : 0)

/** The remembered length, or the default when nothing valid was saved. */
export const parseRestLength = (raw) => (REST_PRESETS.includes(Number(raw)) ? Number(raw) : DEFAULT_REST_SECONDS)

/** A saved rest that is still running, or null: finished, corrupt, or ending later than its own length allows (the clock was changed). */
export function parseRest(raw, nowMs) {
  try {
    const { seconds, endsAt } = JSON.parse(raw)
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_REST_SECONDS || !Number.isFinite(endsAt)) return null
    return endsAt > nowMs && endsAt - nowMs <= seconds * 1000 ? { seconds, endsAt } : null
  } catch {
    return null
  }
}

/**
 * The timer itself. State: { length, rest: { seconds, endsAt } | null, done } where `done` means a rest ended while someone was watching.
 * - onChange(rest, reason): save it; reason is 'start' | 'add' | 'skip' | 'done'
 * - onLength(seconds): remember the chosen length
 * - onDone({ watched, lateMs }): the cue. `watched` = the timer is on screen; `lateMs` = how long ago it really ended (the app was asleep)
 * - claim(rest): false when another tab already gave the cue for this rest
 * @param {{
 *   onChange?: (rest: { seconds: number, endsAt: number } | null, reason: 'start' | 'add' | 'skip' | 'done') => void,
 *   onLength?: (seconds: number) => void,
 *   onDone?: (end: { watched: boolean, lateMs: number }) => void,
 *   claim?: (rest: { seconds: number, endsAt: number }) => boolean,
 *   now?: () => number,
 * }} [options]
 */
export function createRestTimer({ onChange = () => {}, onLength = () => {}, onDone = () => {}, claim = () => true, now = () => Date.now() } = {}) {
  let state = { length: DEFAULT_REST_SECONDS, rest: null, done: false }
  let timeout = null
  let touched = false
  const listeners = new Set()

  const set = (patch) => {
    state = { ...state, ...patch }
    clearTimeout(timeout)
    timeout = state.rest ? setTimeout(check, Math.max(0, state.rest.endsAt - now())) : null
    listeners.forEach((l) => l())
  }
  const run = (rest, reason) => {
    touched = true
    set({ rest, done: false })
    onChange(rest, reason)
  }
  /** Ends the rest if its time is up. Runs by itself; call it too when the app comes back to the foreground. */
  function check() {
    const { rest } = state
    if (!rest) return
    const lateMs = now() - rest.endsAt
    if (lateMs < 0) return set({}) // woke up early: wait for the remainder
    const watched = listeners.size > 0
    const mine = claim(rest)
    set({ rest: null, done: watched })
    if (!mine) return
    onChange(null, 'done')
    onDone({ watched, lateMs })
  }

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (!listeners.size && state.done) state = { ...state, done: false } // seen: don't greet the next workout with it
      }
    },
    check,
    pick(length) {
      touched = true
      set({ length: parseRestLength(length) })
      onLength(state.length)
    },
    start: () => run({ seconds: state.length, endsAt: now() + state.length * 1000 }, 'start'),
    /** 15 more seconds; after a rest has ended, another 15 seconds. */
    add() {
      const left = state.rest ? Math.max(0, state.rest.endsAt - now()) : 0
      const seconds = Math.min(MAX_REST_SECONDS, (left ? state.rest.seconds : 0) + REST_STEP_SECONDS)
      run({ seconds, endsAt: now() + Math.min(MAX_REST_SECONDS * 1000, left + REST_STEP_SECONDS * 1000) }, 'add')
    },
    skip: () => run(null, 'skip'),
    /** What was saved on this device. Ignored once the person has used the timer (storage on the phone answers late). */
    restore({ rest, length }) {
      if (!touched) set({ rest: parseRest(rest, now()), length: parseRestLength(length) })
    },
    /** Another tab changed the saved rest. */
    follow(raw) {
      const rest = parseRest(raw, now())
      const ended = !rest && !!state.rest && state.rest.endsAt <= now() + 1000
      set({ rest, done: ended && listeners.size > 0 })
    },
  }
}

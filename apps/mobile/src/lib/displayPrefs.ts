import { useSyncExternalStore } from 'react'
import { clockOf } from '@lifetrack/core/clock'
import { fmtClock, getDisplayPrefs, setDisplayPrefs, timeToMinutes, type DateStyle, type TimeStyle } from '@lifetrack/utils'

// How dates and times are written: the choice made on the web (Settings → Appearance), kept in the account's appearance_prefs. fmtDay, fmtDateTime and
// fmtTimeOfDay read it from a plain variable, so this file also tells the screens that are already drawn when it changes.

const pick = <T extends string>(allowed: readonly T[], v: unknown): T | 'auto' => (allowed.includes(v as T) ? (v as T) : 'auto')
type Styled = { appearance_prefs?: Record<string, unknown> | null; calendar_prefs?: Record<string, unknown> | null }
/** The account's choice. An unknown date style is 'auto', each screen's own wording; the clock is the 12-hour one until the other is chosen. */
export const displayPrefsOf = (settings: Styled): { date: DateStyle; time: TimeStyle } => ({
  date: pick(['dmy', 'mdy', 'ymd'] as const, settings.appearance_prefs?.date_format),
  time: clockOf(settings),
})
/** A stored time in an account's own style, for code that runs without the app (the home screen widget). */
export const timeFor = (settings: Styled, t: string) => fmtClock(timeToMinutes(t)!, clockOf(settings) === '12h')

let version = 0
let copies = new WeakMap<object, unknown[]>()
const subs = new Set<() => void>()
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

export function applyDisplayPrefs(next: { date: DateStyle; time: TimeStyle }) {
  const now = getDisplayPrefs()
  if (now.date === next.date && now.time === next.time) return
  setDisplayPrefs(next)
  version++
  copies = new WeakMap()
  subs.forEach((f) => f())
}
/** Re-renders the caller when the format changes. The number is different after each change. */
export const useDisplayVersion = () => useSyncExternalStore(subscribe, () => version)
/**
 * The same rows in a new array once the format has changed (and only then), so that what a screen worked out from them and kept, such as a chart's day labels,
 * is worked out again. Ask for it after useDisplayVersion.
 */
export function redated<T>(rows: T[]): T[] {
  if (!version) return rows
  let copy = copies.get(rows) as T[] | undefined
  if (!copy) copies.set(rows, (copy = [...rows]))
  return copy
}

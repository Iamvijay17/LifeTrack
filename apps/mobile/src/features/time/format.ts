import { dayWindow } from '@lifetrack/core/timeAudit'
import { fmtDuration, fmtTimeOfDay } from '@lifetrack/utils'

/** "09:30" in the person's time zone: the form a time field holds. */
export const clock = (ms: number, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms))
/** The wall-clock time `minutes` after the start of a local day (right on a daylight-saving day too), written the way the person chose. */
export const clockAt = (date: string, minutes: number, tz: string) => fmtTimeOfDay(clock(dayWindow(date, tz).from + minutes * 60_000, tz))
/** A figure in minutes for people. `null` (no data) is a dash, never "0m". */
export const mins = (v: number | null | undefined) => (v == null ? '—' : fmtDuration(Math.round(v)))
export const hoursOf = (v: number | null | undefined) => (v == null ? null : Math.round((v / 60) * 10) / 10)

export function elapsedClock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

/** One value for a picker: a built-in key, or custom:<id>. */
export const fieldValue = (e: { category?: string; custom_category_id?: string | null }) => (e.category === 'custom' && e.custom_category_id ? `custom:${e.custom_category_id}` : (e.category ?? 'other'))
export const columnsOf = (v: string) => (v.startsWith('custom:') ? { category: 'custom', custom_category_id: v.slice(7) } : { category: v, custom_category_id: null })

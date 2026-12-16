import { dayWindow } from '@lifetrack/core/timeAudit'
import { fmtDuration } from '@/lib/dates'

/** "09:30" in the person's time zone. */
export const clock = (ms, tz) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms))

/** The wall-clock time `minutes` after the start of a local day (right on a daylight-saving day too). */
export const clockAt = (date, minutes, tz) => clock(dayWindow(date, tz).from + minutes * 60_000, tz)

/** Instants of a day segment, for prefilling the entry form. */
export const segmentRange = (date, seg, tz) => {
  const from = dayWindow(date, tz).from
  return { start_at: new Date(from + seg.startMin * 60_000).toISOString(), end_at: new Date(from + seg.endMin * 60_000).toISOString() }
}

/** A figure in minutes for people. `null` (no data) is a dash, never "0m". */
export const mins = (v) => (v == null ? '—' : fmtDuration(Math.round(v)))
export const hoursOf = (v) => (v == null ? null : Math.round((v / 60) * 10) / 10)

/** Where an elapsed timer is: 1:05:09 */
export function elapsedClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const pad = (n) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

/** One value for the select in the entry form and the timer: a built-in key, or custom:<id>. */
export const fieldValue = (e) =>
  e.category === 'custom' && e.custom_category_id ? `custom:${e.custom_category_id}` : (e.category ?? 'other')
/** The two columns a value stands for. */
export const columnsOf = (v) =>
  v.startsWith('custom:') ? { category: 'custom', custom_category_id: v.slice(7) } : { category: v, custom_category_id: null }

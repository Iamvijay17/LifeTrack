// GENERATED from packages/core/src/healthImport.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Importing steps, sleep and weight from the phone's health store (Android Health Connect) into the day's health log. Pure logic: no React, no native code.
//
// THE PRECEDENCE RULE. The day's row remembers what was last imported into it (`health_logs.imported`, 0042). An import may write a value only when
//   - nothing is there and nothing was ever imported there, or
//   - what is there is exactly what the last import wrote.
// Anything else was typed, changed or cleared by the person, so it stays. No save elsewhere has to know about imports: the moment a value differs from
// the remembered one it is the person's own. The database function `import_health` applies the same rule again, so an edit made on another device while
// a sync is running is safe too. An import also never erases: a source with no data for a day leaves that day alone.
import { addDays, diffDays, localDayMinutes, minutesToTime } from '@lifetrack/utils'
import { validateMainSleep, validateSession } from './healthWellness.js'

export const HEALTH_SOURCE = 'health_connect'
export const HEALTH_SOURCE_LABEL = 'Health Connect'
export const IMPORT_TYPES = [
  { key: 'steps', recordType: 'Steps', label: 'Steps', detail: 'Total steps per day' },
  { key: 'sleep', recordType: 'SleepSession', label: 'Sleep', detail: 'When you fell asleep and woke up, and naps' },
  { key: 'weight', recordType: 'Weight', label: 'Weight', detail: 'The last weigh-in of each day' },
]

/** Health Connect only shows an app the 30 days before permission was given, so that is the first import. */
export const FIRST_IMPORT_DAYS = 30
/** Later syncs look back this far again, because a watch can deliver its data days late. */
export const RECHECK_DAYS = 7

/**
 * The first day to read for one type. `lastDay` is the day of that type's last successful sync, or null.
 * @param {string} today
 * @param {string | null} [lastDay]
 */
export function importFrom(today, lastDay = null) {
  const oldest = addDays(today, 1 - FIRST_IMPORT_DAYS)
  if (!lastDay) return oldest
  const from = addDays(lastDay < today ? lastDay : today, 1 - RECHECK_DAYS)
  return from > oldest ? from : oldest
}

// -------------------------------------------------------------- provenance
const hhmm = (t) => (t ? String(t).slice(0, 5) : null)
const num = (v) => (v == null || v === '' ? null : Number(v))
const sleepOf = (h) => ({ bedtime: hhmm(h?.bedtime), wake_time: hhmm(h?.wake_time), sleep_minutes: num(h?.sleep_minutes) })
const sameSleep = (a, b) => a.bedtime === b.bedtime && a.wake_time === b.wake_time && a.sleep_minutes === b.sleep_minutes

const FIELDS = {
  steps: { of: (h) => num(h?.steps) || null, mark: (m) => num(m.steps), same: (a, b) => a === b },
  weight: { of: (h) => num(h?.weight_kg), mark: (m) => num(m.weight_kg), same: (a, b) => a === b },
  sleep: {
    of: (h) => (Object.values(sleepOf(h)).some((v) => v != null) ? sleepOf(h) : null),
    mark: (m) => (m.sleep ? sleepOf(m.sleep) : null),
    same: sameSleep,
  },
}

/** Where a day's value came from: 'empty', 'imported', 'manual' (typed or changed by the person) or 'cleared' (imported, then removed by the person). */
export function valueOrigin(log, field) {
  const f = FIELDS[field]
  const value = f.of(log)
  const mark = f.mark(log?.imported ?? {})
  if (value == null) return mark == null ? 'empty' : 'cleared'
  return mark != null && f.same(value, mark) ? 'imported' : 'manual'
}
export const isImported = (log, field) => valueOrigin(log, field) === 'imported'
const mayWrite = (log, field) => ['empty', 'imported'].includes(valueOrigin(log, field))

/** "Steps and sleep from Health Connect", or null when the day has nothing imported. */
export function importedNote(log) {
  const names = IMPORT_TYPES.filter((t) => isImported(log, t.key)).map((t) => t.label.toLowerCase())
  if (!names.length) return null
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
  return `${list[0].toUpperCase()}${list.slice(1)} from ${HEALTH_SOURCE_LABEL}`
}

/** An imported nap whose date and times are still what the import wrote. */
export const isImportedSession = (s) =>
  !!s?.imported?.id && s.imported.log_date === s.log_date && hhmm(s.imported.start_time) === hhmm(s.start_time) && hhmm(s.imported.end_time) === hhmm(s.end_time)

// ------------------------------------------------------------------- sleep
/** Two sleeps closer together than this are one sleep with a break in it. */
export const MERGE_GAP_MINUTES = 60
const MIN_SLEEP_MINUTES = 10
const MAIN_MINUTES = 180
const SHORT_NIGHT_MINUTES = 90
const MIN = 60_000
const covered = (list) => list.reduce((n, r) => n + r.end - r.start, 0)

/** Overlapping intervals joined; `gap` also joins those at most that far apart. Input sorted by start. */
function join(list, gap = 0) {
  const out = []
  for (const r of list) {
    const last = out.at(-1)
    if (last && r.start <= last.end + gap) last.end = Math.max(last.end, r.end)
    else out.push({ id: r.id, start: r.start, end: r.end })
  }
  return out
}

/**
 * Sleep records -> separate sleeps, oldest first. Several apps often report the same night: where records from different apps overlap, one app is
 * believed for that stretch (one that recorded sleep stages before one that only has start and end, then the one that covers most), so a night is never
 * counted twice nor stretched to the widest guess.
 * @param {{ id: string, start: number, end: number, source: string, stages?: number }[]} records
 */
export function sleepBlocks(records) {
  const sorted = records.filter((r) => r.id && r.end > r.start && r.end - r.start < 1440 * MIN).sort((a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : 1))
  const clusters = []
  let until = -Infinity
  for (const r of sorted) {
    if (r.start < until) clusters.at(-1).push(r)
    else clusters.push([r])
    until = Math.max(until, r.end)
  }
  const chosen = clusters.flatMap((cluster) => {
    const bySource = new Map()
    for (const r of cluster) bySource.set(r.source, [...(bySource.get(r.source) ?? []), r])
    const ranked = [...bySource].map(([source, list]) => ({ source, pieces: join(list), staged: list.some((r) => (r.stages ?? 0) > 0) }))
    ranked.sort((a, b) => Number(b.staged) - Number(a.staged) || covered(b.pieces) - covered(a.pieces) || (a.source < b.source ? -1 : 1))
    return ranked[0].pieces
  })
  return join(chosen, MERGE_GAP_MINUTES * MIN)
}

/** One sleep on the wall clock of `tz`, filed under the day it ended. Null when it cannot be stored (too short, or a whole day long). */
function placeSleep(block, tz) {
  const start = localDayMinutes(block.start, tz)
  const end = localDayMinutes(block.end, tz)
  // Real elapsed time, so the night the clocks change is not an hour out.
  const minutes = Math.floor(block.end / MIN) - Math.floor(block.start / MIN)
  if (minutes < MIN_SLEEP_MINUTES || minutes >= 1440 || start.minutes === end.minutes) return null
  const middle = localDayMinutes((block.start + block.end) / 2, tz).minutes
  return { id: block.id, log_date: end.date, start_time: minutesToTime(start.minutes), end_time: minutesToTime(end.minutes), minutes, middle }
}
const isMain = (s) => s.minutes >= MAIN_MINUTES || (s.minutes >= SHORT_NIGHT_MINUTES && (s.middle >= 21 * 60 || s.middle < 9 * 60))
const napKind = (s) => (s.middle >= 11 * 60 && s.middle < 19 * 60 ? (s.minutes <= 30 ? 'short_nap' : 'nap') : 'custom')

/** Map day -> { main, naps }. The main sleep is the longest one of at least three hours (or 90 minutes at night); everything else is a nap or other sleep. */
export function sleepByDay(records, tz) {
  const days = new Map()
  for (const block of sleepBlocks(records)) {
    const s = placeSleep(block, tz)
    if (!s) continue
    if (!days.has(s.log_date)) days.set(s.log_date, { main: null, naps: [] })
    days.get(s.log_date).naps.push(s)
  }
  for (const day of days.values()) {
    for (const s of day.naps) if (isMain(s) && (!day.main || s.minutes > day.main.minutes)) day.main = s
    day.naps = day.naps.filter((s) => s !== day.main)
  }
  return days
}

/** Map day -> kilograms: the last weigh-in of each day, to the two decimals the log keeps. The same reading from two apps is still one value. */
export function weightByDay(records, tz) {
  const last = new Map()
  for (const r of [...records].sort((a, b) => a.time - b.time)) {
    const kg = Math.round(Number(r.kg) * 100) / 100
    if (kg >= 20 && kg <= 500) last.set(localDayMinutes(r.time, tz).date, kg)
  }
  return last
}

// -------------------------------------------------------------------- plan
const tryCheck = (check) => {
  try {
    check()
    return true
  } catch {
    return false
  }
}

/**
 * What an import should write. `read` holds what the phone returned, a type that could not be read being null:
 * { steps: [{ date, count }], sleep: records for sleepBlocks, weight: [{ time, kg }] }. `from` is the first day per type.
 * `seen` ({ days: { [date]: fields }, naps: { [id]: date } }) is what this phone imported before: a day or nap that is in there but no longer in the
 * account was deleted by the person, and stays deleted.
 * Returns { days, sessions: { save, remove }, kept, counts }: the arguments of `import_health`, the person's own values that differ and were left alone.
 * @param {{ today: string, tz: string, from: Record<string, string>, read: Record<string, any[] | null | undefined>, logs?: any[], sessions?: any[], seen?: any }} input
 */
export function planImport({ today, tz, from, read, logs = [], sessions = [], seen = {} }) {
  const byDate = new Map(logs.map((h) => [h.log_date, h]))
  const deleted = (date, field) => !byDate.has(date) && (seen.days?.[date] ?? []).includes(field)
  const days = new Map()
  const kept = []
  const counts = { steps: 0, sleep: 0, weight: 0, naps: 0 }
  const inWindow = (date, field) => date >= from[field] && date <= today
  /** Queues a value if the rule allows it and it changes something. Returns whether the day will show it. */
  const offer = (date, field, value, patch, matches) => {
    if (!inWindow(date, field) || deleted(date, field)) return false
    const log = byDate.get(date)
    if (matches(log)) return true
    if (!mayWrite(log, field)) {
      if (valueOrigin(log, field) === 'manual') kept.push({ date, field })
      return false
    }
    days.set(date, { ...(days.get(date) ?? { date }), ...patch })
    counts[field]++
    return true
  }

  for (const { date, count } of read.steps ?? []) {
    const steps = Math.round(count)
    if (!(steps > 0 && steps <= 200_000)) continue
    // Imported steps only go up: a second phone that saw half the day must not undo what the first one counted.
    offer(date, 'steps', steps, { steps }, (h) => h?.steps === steps || (isImported(h, 'steps') && h.steps > steps))
  }
  for (const [date, kg] of read.weight ? weightByDay(read.weight, tz) : []) offer(date, 'weight', kg, { weight_kg: kg }, (h) => num(h?.weight_kg) === kg)

  const save = []
  const remove = []
  if (read.sleep) {
    const slept = [...sleepByDay(read.sleep, tz)].filter(([date]) => inWindow(date, 'sleep')).sort(([a], [b]) => (a < b ? -1 : 1))
    const wanted = new Set(slept.flatMap(([, d]) => d.naps.map((n) => n.id)))
    // An untouched imported nap that is no longer a nap (its record grew into the night, or joined another) gives way; any other stays.
    const stale = (s) => isImportedSession(s) && !wanted.has(s.imported.id)
    let logsAfter = [...logs]
    let sessionsAfter = [...sessions]
    for (const [date, { main }] of slept) {
      if (!main) continue
      const sleep = { bedtime: main.start_time, wake_time: main.end_time, sleep_minutes: main.minutes }
      const row = { log_date: date, bedtime: sleep.bedtime, wake_time: sleep.wake_time }
      const firm = sessionsAfter.filter((s) => !isImportedSession(s))
      const h = byDate.get(date)
      const known = h && sameSleep(sleepOf(h), sleep)
      if (!known && !tryCheck(() => validateMainSleep(row, firm))) {
        kept.push({ date, field: 'sleep' }) // a nap the person logged covers part of it
        continue
      }
      if (!offer(date, 'sleep', sleep, { sleep }, () => !!known)) continue
      logsAfter = [...logsAfter.filter((x) => x.log_date !== date), { ...h, ...row, ...sleep }]
      for (const s of sessionsAfter.filter(isImportedSession)) {
        if (!stale(s) || tryCheck(() => validateMainSleep(row, [s]))) continue
        remove.push(s.imported.id)
        sessionsAfter = sessionsAfter.filter((x) => x !== s)
      }
    }
    for (const nap of slept.flatMap(([, d]) => d.naps)) {
      const { id, log_date, start_time, end_time, minutes } = nap
      const current = sessionsAfter.find((s) => s.imported?.id === id)
      if (current ? !isImportedSession(current) : seen.naps?.[id]) continue // changed or deleted by the person
      if (current && current.log_date === log_date && hhmm(current.start_time) === start_time && hhmm(current.end_time) === end_time) continue
      const row = { log_date, kind: current?.kind ?? napKind(nap), start_time, end_time }
      if (!tryCheck(() => validateSession(row, { logs: logsAfter, sessions: sessionsAfter, id: current?.id ?? null }))) continue
      save.push({ id, ...row, duration_minutes: minutes })
      counts.naps++
      sessionsAfter = [...sessionsAfter.filter((s) => s !== current), { id: current?.id ?? `new:${id}`, ...row, imported: { id, ...row } }]
    }
  }
  return { days: [...days.values()], sessions: { save, remove }, kept, counts }
}

/**
 * What this phone has imported so far, from the account's rows after a sync; only days a later sync can still reach are remembered.
 * @param {any} seen what was remembered before
 * @param {{ logs: any[], sessions: any[], today: string }} rows
 */
export function rememberImported(seen = {}, { logs, sessions, today }) {
  const oldest = addDays(today, 1 - FIRST_IMPORT_DAYS)
  const recent = (date) => diffDays(date, oldest) >= 0
  const days = Object.fromEntries(Object.entries(seen.days ?? {}).filter(([d]) => recent(d)))
  const naps = Object.fromEntries(Object.entries(seen.naps ?? {}).filter(([, d]) => recent(d)))
  for (const h of logs) {
    const fields = IMPORT_TYPES.map((t) => t.key).filter((k) => FIELDS[k].mark(h.imported ?? {}) != null)
    if (recent(h.log_date) && fields.length) days[h.log_date] = fields
  }
  for (const s of sessions) if (s.imported?.id && recent(s.log_date)) naps[s.imported.id] = s.log_date
  return { days, naps }
}

/** "3 days of steps, 2 nights, 1 weigh-in and 1 nap", or "Nothing new". */
export function importSummary({ steps = 0, sleep = 0, weight = 0, naps = 0 } = {}) {
  const n = (count, one, many) => (count ? `${count} ${count === 1 ? one : many}` : null)
  const parts = [n(steps, 'day of steps', 'days of steps'), n(sleep, 'night', 'nights'), n(weight, 'weigh-in', 'weigh-ins'), n(naps, 'nap', 'naps')].filter(Boolean)
  if (!parts.length) return 'Nothing new'
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]
}

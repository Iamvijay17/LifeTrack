// GENERATED from packages/core/src/timeAudit.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Time Audit: the rules for a 24-hour time log. Pure functions over already-loaded rows; nothing here reads the database or the clock
// (callers pass `nowMs`), so the web app, the phone app, the exports and the tests all add up the same minutes.
//
// Three ideas run through everything:
//   * An entry is an absolute block of time (start_at .. end_at, end null while its timer runs). A day is a LOCAL day in the person's time
//     zone, 23 to 25 hours long on a daylight-saving change. A block that crosses midnight is cut at midnight for each day it touches, so
//     no minute is counted twice or lost.
//   * TRACKED time is what was logged. UNTRACKED time is the rest of the day so far. It is never called wasted, never counted as
//     "non-productive", and never guessed: it is shown on its own, and a day with nothing logged says "nothing logged", not "0 productive".
//   * A comparison needs data on BOTH sides. A period with no entries at all is "not available", not zero.
import { addDays, dateStrInTz, eachDay, zonedToMs } from '@lifetrack/utils'

const MIN = 60_000
export const MAX_ENTRY_MINUTES = 24 * 60
const round2 = (n) => Math.round(n * 100) / 100
const sum = (xs) => xs.reduce((a, b) => a + b, 0)

// ------------------------------------------------------------------------------------------------------------ categories
/**
 * The built-in categories. `productive` says whether the time counts towards "productive hours"; `rest` marks sleep, which is shown on its own
 * (it is neither productive nor "non-productive": sleeping is not a failure). `study` marks the ones that make up "study hours".
 */
export const BUILTIN_CATEGORIES = [
  { key: 'work', label: 'Work', color: '#4f7cff', productive: true },
  { key: 'learning', label: 'Learning / Study', color: '#7c5cff', productive: true, study: true },
  { key: 'dsa', label: 'DSA Practice', color: '#14b8a6', productive: true, study: true },
  { key: 'exercise', label: 'Gym / Exercise', color: '#f97316', productive: true },
  { key: 'sleep', label: 'Sleep', color: '#6366f1', productive: false, rest: true },
  { key: 'personal', label: 'Personal', color: '#ec4899', productive: false },
  { key: 'entertainment', label: 'Entertainment', color: '#eab308', productive: false },
  { key: 'travel', label: 'Travel', color: '#0ea5e9', productive: false },
  { key: 'other', label: 'Other', color: '#94a3b8', productive: false },
]
export const CATEGORY_KEYS = BUILTIN_CATEGORIES.map((c) => c.key)
export const CUSTOM_COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#06b6d4', '#8b5cf6', '#d946ef', '#64748b', '#84cc16']

/** The key an entry is counted under: a built-in key, or `custom:<id>`. */
export const entryKey = (e) => (e.category === 'custom' && e.custom_category_id ? `custom:${e.custom_category_id}` : e.category || 'other')

/**
 * Every category an entry can point at, by key. A custom category that no longer exists (or is archived) still resolves, so old entries keep
 * their colour and name instead of vanishing.
 */
export function categoryIndex(customRows = []) {
  const m = new Map(BUILTIN_CATEGORIES.map((c) => [c.key, { ...c, custom: false }]))
  for (const c of customRows) m.set(`custom:${c.id}`, { key: `custom:${c.id}`, id: c.id, label: c.name, color: c.color || '#7c5cff', productive: !!c.productive, archived: !!c.archived, custom: true })
  return m
}
export const categoryOf = (index, key) => index.get(key) ?? { key, label: key.startsWith('custom:') ? 'Removed category' : 'Other', color: '#94a3b8', productive: false, custom: key.startsWith('custom:') }

/** Problems with a custom category the person is about to save, as sentences. */
export function categoryProblems(values, existing = [], selfId = null) {
  const out = []
  const name = String(values?.name ?? '').trim()
  if (!name) out.push('Give the category a name.')
  else if (name.length > 40) out.push('The name can be at most 40 characters.')
  else if ([...BUILTIN_CATEGORIES.map((c) => c.label), ...existing.filter((c) => c.id !== selfId).map((c) => c.name)].some((n) => n.trim().toLowerCase() === name.toLowerCase())) out.push('A category with that name already exists.')
  if (values?.color && !/^#[0-9a-fA-F]{6}$/.test(values.color)) out.push('Pick a colour from the list.')
  return out
}

// -------------------------------------------------------------------------------------------------------------- instants
export const startMs = (e) => Date.parse(e.start_at)
/** Where an entry ends: its end, or "now" while its timer runs (never before it started, and a forgotten timer counts at most 24 hours, as stopping it would). */
export const endMs = (e, nowMs) => (e.end_at ? Date.parse(e.end_at) : Math.min(Math.max(Date.parse(e.start_at), nowMs), Date.parse(e.start_at) + MAX_ENTRY_MINUTES * MIN))
export const isRunning = (e) => !e.end_at
export const entryMinutes = (e, nowMs) => (endMs(e, nowMs) - startMs(e)) / MIN
export const runningEntry = (entries) => (entries ?? []).find(isRunning) ?? null

/**
 * A block from what a form collects: the local date and times it was lived in. When the end time is not after the start the block runs
 * past midnight into the next day (23:00 to 01:00), unless an explicit `endDate` is given.
 * @param {{ date: string, startTime: string, endTime: string, endDate?: string }} form
 * @param {string} tz
 * @returns {{ start_at: string, end_at: string } | null} null when a time is missing or not a time
 */
export function entryFromLocal({ date, startTime, endTime, endDate }, tz) {
  const ok = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !ok(startTime) || !ok(endTime)) return null
  const s = zonedToMs(date, startTime, tz)
  let e = zonedToMs(endDate || date, endTime, tz)
  if (!endDate && e <= s) e = zonedToMs(addDays(date, 1), endTime, tz) // past midnight
  return { start_at: new Date(s).toISOString(), end_at: new Date(e).toISOString() }
}

/**
 * The times to save from a form that was prefilled from `original` (the entry being edited, or the gap being filled). The form only has
 * minutes, so a side that was not changed keeps its exact instant: editing a note must not move a timer's seconds into the entry beside it.
 * @param {{ start_at: string, end_at?: string | null }|null} original
 * @param {{ date: string, startTime: string, endTime: string }} form  `endTime` is ignored while the original is still running
 */
export function timesFromForm(original, form, tz) {
  if (!original) return entryFromLocal(form, tz)
  const was = localParts(original, tz)
  const running = !original.end_at
  const sameStart = form.date === was.date && form.startTime === was.startTime
  const sameEnd = !running && form.date === was.date && form.endTime === was.endTime
  if (sameStart && (sameEnd || running)) return { start_at: original.start_at, end_at: original.end_at ?? null }
  const next = entryFromLocal(running ? { ...form, endTime: form.startTime } : form, tz)
  if (!next) return null
  const start_at = sameStart ? original.start_at : next.start_at
  if (running) return { start_at, end_at: null }
  // The old end stands only while the form still means that very minute: moving the start can put the same clock time on another day.
  const keepEnd = sameEnd && Math.floor(Date.parse(original.end_at) / MIN) === Math.floor(Date.parse(next.end_at) / MIN) && Date.parse(original.end_at) > Date.parse(start_at)
  return { start_at, end_at: keepEnd ? original.end_at : next.end_at }
}

/** Splits an entry back into the local date and times a form shows. */
export function localParts(e, tz) {
  const part = (ms) => {
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms))
    return f
  }
  return { date: dateStrInTz(startMs(e), tz), startTime: part(startMs(e)), endTime: e.end_at ? part(Date.parse(e.end_at)) : '', endDate: e.end_at ? dateStrInTz(Date.parse(e.end_at), tz) : '' }
}

// ----------------------------------------------------------------------------------------------------------------- days
/** The instants a local day starts and ends (the next midnight), so a daylight-saving day is 23 or 25 hours long, not 24. */
export function dayWindow(date, tz) {
  const from = zonedToMs(date, '00:00', tz)
  const to = zonedToMs(addDays(date, 1), '00:00', tz)
  return { from, to, minutes: Math.round((to - from) / MIN) }
}

/** The part of an entry inside one local day: { from, to } in ms, or null when it does not touch the day. */
export function clipToDay(e, date, tz, nowMs) {
  const w = dayWindow(date, tz)
  const from = Math.max(startMs(e), w.from)
  const to = Math.min(endMs(e, nowMs), w.to)
  return to > from ? { from, to } : null
}

/** The local dates an entry touches (two or more when it crosses midnight). */
export function datesTouched(e, tz, nowMs) {
  const a = dateStrInTz(startMs(e), tz)
  const last = endMs(e, nowMs)
  const b = dateStrInTz(last > startMs(e) ? last - 1 : last, tz) // an end exactly at midnight belongs to the day before
  return a === b ? [a] : eachDay(a, b)
}
export const crossesMidnight = (e, tz, nowMs) => datesTouched(e, tz, nowMs).length > 1

// ------------------------------------------------------------------------------------------------------------ validation
/**
 * Problems with a block before it is saved (sentences for the form). Running blocks (no `end_at`) are only checked for their start.
 * A block may not start in the future: the log records what happened, it is not a planner.
 */
export function entryProblems(e, { nowMs, custom = [] } = {}) {
  const out = []
  const s = e.start_at ? Date.parse(e.start_at) : NaN
  const f = e.end_at ? Date.parse(e.end_at) : null
  if (!Number.isFinite(s)) return ['Pick when it started.']
  if (nowMs != null && s > nowMs + MIN) out.push('It cannot start in the future.')
  if (e.end_at) {
    if (!Number.isFinite(f)) out.push('Pick when it ended.')
    else if (f <= s) out.push('It has to end after it starts.')
    else {
      if ((f - s) / MIN > MAX_ENTRY_MINUTES) out.push('One entry can be at most 24 hours. Split it into two.')
      if (nowMs != null && f > nowMs + MIN) out.push('It cannot end in the future. Start a timer instead, or end it now.')
    }
  }
  const cat = e.category || 'other'
  if (cat === 'custom') {
    if (!e.custom_category_id) out.push('Pick a category.')
    else if (!custom.some((c) => c.id === e.custom_category_id)) out.push('That category no longer exists.')
  } else if (!CATEGORY_KEYS.includes(cat)) out.push('Pick a category.')
  if (String(e.note ?? '').length > 500) out.push('The note can be at most 500 characters.')
  return out
}

// ------------------------------------------------------------------------------------------------------------- overlaps
/** The other entries that share any time with `cand` (a running entry counts up to now). The entry being edited is ignored by id. */
export function findOverlaps(entries, cand, nowMs) {
  const cs = Date.parse(cand.start_at)
  const ce = cand.end_at ? Date.parse(cand.end_at) : Math.max(cs, nowMs) + 1
  return (entries ?? [])
    .filter((o) => o.id !== cand.id && startMs(o) < ce && cs < (o.end_at ? Date.parse(o.end_at) : Math.max(startMs(o), nowMs) + 1))
    .sort((a, b) => startMs(a) - startMs(b))
}

/**
 * The part of `cand` that is free: the longest stretch of it not covered by another entry, or null when none is left. This is how a clash is
 * "clearly resolved": the form offers to shorten the new block to the time that is really free instead of silently changing anything else.
 */
export function fitToFreeTime(entries, cand, nowMs) {
  const cs = Date.parse(cand.start_at)
  const ce = cand.end_at ? Date.parse(cand.end_at) : Math.max(cs, nowMs)
  // A running entry blocks up to now here (not the 24 hour counting cap): the database treats it as still open.
  const busy = findOverlaps(entries, { ...cand, end_at: new Date(ce).toISOString() }, nowMs).map((o) => [Math.max(startMs(o), cs), Math.min(o.end_at ? Date.parse(o.end_at) : Math.max(startMs(o), nowMs), ce)])
  let best = null
  let cursor = cs
  for (const [bs, be] of [...busy, [ce, ce]]) {
    if (bs - cursor > (best ? best.to - best.from : 0)) best = { from: cursor, to: bs }
    cursor = Math.max(cursor, be)
  }
  return best && best.to - best.from >= MIN ? { start_at: new Date(best.from).toISOString(), end_at: new Date(best.to).toISOString() } : null
}

/** A readable sentence about a clash, for the form: "That overlaps Work (09:00 to 11:30)." */
export function overlapMessage(overlaps, index, tz, nowMs) {
  if (!overlaps.length) return ''
  const t = (ms) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms))
  const one = (o) => `${categoryOf(index, entryKey(o)).label} (${t(startMs(o))} to ${o.end_at ? t(Date.parse(o.end_at)) : 'now'})`
  return overlaps.length === 1 ? `That time is already logged as ${one(overlaps[0])}.` : `That time is already logged: ${overlaps.slice(0, 3).map(one).join(', ')}${overlaps.length > 3 ? ` and ${overlaps.length - 3} more` : ''}.`
}

/**
 * Where a running timer should end if it is stopped at `nowMs`: now, but never into the next entry (a block logged by hand after the timer
 * started) and never more than 24 hours after it started (a forgotten timer is cut at the limit instead of being refused).
 * @returns {{ endMs: number, limitedBy: 'next' | 'max' | null }}
 */
export function stopTimeFor(entries, running, nowMs) {
  const s = startMs(running)
  let end = nowMs
  let limitedBy = null
  const next = (entries ?? []).filter((o) => o.id !== running.id && startMs(o) > s).reduce((m, o) => Math.min(m, startMs(o)), Infinity)
  if (next < end) { end = next; limitedBy = 'next' }
  const cap = s + MAX_ENTRY_MINUTES * MIN
  if (cap < end) { end = cap; limitedBy = 'max' }
  return { endMs: end, limitedBy }
}

// ------------------------------------------------------------------------------------------------------------ one day
const bucket = (def) => (def.rest ? 'sleep' : def.productive ? 'productive' : 'other')

/**
 * Everything the day view shows, from the entries that touch the date.
 * `nowMs` decides how much of the day has passed: a past day has all of it, today only up to now, a future day none.
 * @returns {{
 *   date, tracked: number, productive: number, nonProductive: number, sleep: number, work: number, study: number,
 *   elapsed: number, untracked: number, remaining: number, dayMinutes: number, coverage: number | null, productivityPct: number | null,
 *   hasData: boolean, byCategory: {key,label,color,minutes,productive}[], segments: object[]
 * }} minutes everywhere. `nonProductive` is tracked time that is neither productive nor sleep.
 */
export function daySummary(entries, date, tz, categories, { nowMs }) {
  const index = categories instanceof Map ? categories : categoryIndex(categories)
  const w = dayWindow(date, tz)
  const upto = Math.max(w.from, Math.min(w.to, nowMs)) // how far into the day we can say anything
  const blocks = []
  for (const e of entries ?? []) {
    const c = clipToDay(e, date, tz, nowMs)
    if (!c) continue
    blocks.push({ entry: e, key: entryKey(e), from: c.from, to: c.to, running: isRunning(e), continued: startMs(e) < w.from, continues: e.end_at ? Date.parse(e.end_at) > w.to : false })
  }
  blocks.sort((a, b) => a.from - b.from)
  const byKey = new Map()
  for (const b of blocks) byKey.set(b.key, (byKey.get(b.key) ?? 0) + (b.to - b.from) / MIN)
  const rows = [...byKey].map(([key, minutes]) => {
    const def = categoryOf(index, key)
    return { key, label: def.label, color: def.color, productive: !!def.productive, rest: !!def.rest, study: !!def.study, minutes: round2(minutes) }
  }).sort((a, b) => b.minutes - a.minutes)
  const by = (pred) => round2(sum(rows.filter(pred).map((r) => r.minutes)))
  const tracked = by(() => true)
  const sleep = by((r) => r.rest)
  const productive = by((r) => r.productive && !r.rest)
  const elapsed = Math.round((upto - w.from) / MIN)
  const awake = tracked - sleep

  // Timeline: logged blocks, the gaps between them (untracked) up to now, and what is still to come today.
  const segments = []
  let cursor = w.from
  const gap = (a, b, kind) => { if (b - a >= MIN / 2) segments.push({ kind, fromMs: a, toMs: b, startMin: round2((a - w.from) / MIN), endMin: round2((b - w.from) / MIN), minutes: round2((b - a) / MIN) }) }
  for (const b of blocks) {
    const from = Math.max(b.from, cursor)
    if (b.to <= cursor) continue
    gap(cursor, Math.min(from, upto), 'untracked')
    const def = categoryOf(index, b.key)
    segments.push({ kind: 'entry', id: b.entry.id, key: b.key, label: def.label, color: def.color, note: b.entry.note ?? '', running: b.running, continued: b.continued, continues: b.continues, startMin: round2((from - w.from) / MIN), endMin: round2((b.to - w.from) / MIN), minutes: round2((b.to - from) / MIN) })
    cursor = Math.max(cursor, b.to)
  }
  gap(cursor, upto, 'untracked')
  gap(Math.max(cursor, upto), w.to, 'upcoming')

  const trackedSoFar = Math.min(tracked, elapsed) // a running timer is counted only up to now, so this never exceeds the time that has passed
  return {
    date,
    hasData: blocks.length > 0,
    dayMinutes: w.minutes,
    elapsed,
    remaining: Math.max(0, w.minutes - elapsed),
    tracked,
    productive,
    sleep,
    nonProductive: round2(Math.max(0, tracked - sleep - productive)),
    work: by((r) => r.key === 'work'),
    study: by((r) => r.study),
    untracked: Math.max(0, elapsed - trackedSoFar),
    coverage: elapsed > 0 ? round2(Math.min(1, trackedSoFar / elapsed)) : null,
    productivityPct: awake > 0 ? Math.round((productive / awake) * 100) : null, // productive share of the AWAKE time that was logged; null when nothing awake was logged
    byCategory: rows,
    segments,
  }
}

// --------------------------------------------------------------------------------------------------------- a range of days
/**
 * One row per day plus totals for a range, cut at today (the future is never counted).
 * Averages are per TRACKED day (a day with at least one entry): a week in which you logged two days is averaged over two, not seven.
 */
export function rangeSummary(entries, range, tz, categories, { nowMs, today }) {
  const index = categories instanceof Map ? categories : categoryIndex(categories)
  const to = range.to > today ? today : range.to
  const days = to < range.from ? [] : eachDay(range.from, to)
  // Index the entries by the days they touch once, so a year of rows is not rescanned for every day.
  const byDay = new Map()
  for (const e of entries ?? []) for (const d of datesTouched(e, tz, nowMs)) { if (d < range.from || d > to) continue; (byDay.get(d) ?? byDay.set(d, []).get(d)).push(e) }
  const rows = days.map((date) => daySummary(byDay.get(date) ?? [], date, tz, index, { nowMs }))
  const logged = rows.filter((r) => r.hasData)
  const total = (k) => round2(sum(rows.map((r) => r[k])))
  const cat = new Map()
  for (const r of rows) for (const c of r.byCategory) cat.set(c.key, { ...c, minutes: round2((cat.get(c.key)?.minutes ?? 0) + c.minutes) })
  const tracked = total('tracked')
  const productive = total('productive')
  const sleep = total('sleep')
  const awake = tracked - sleep
  const avgOver = (k) => (logged.length ? round2(total(k) / logged.length) : null)
  return {
    range: { from: range.from, to },
    days: rows.length,
    trackedDays: logged.length,
    hasData: logged.length > 0,
    rows,
    totals: { tracked, productive, sleep, nonProductive: total('nonProductive'), work: total('work'), study: total('study'), untracked: total('untracked'), elapsed: total('elapsed') },
    avgPerTrackedDay: { tracked: avgOver('tracked'), productive: avgOver('productive'), sleep: avgOver('sleep'), work: avgOver('work'), study: avgOver('study') },
    productivityPct: awake > 0 ? Math.round((productive / awake) * 100) : null,
    byCategory: [...cat.values()].sort((a, b) => b.minutes - a.minutes),
  }
}

/** Groups day rows into weeks or months for a trend chart. A bucket with no logged day is a gap (null), not a zero. */
export function trendBuckets(rows, unit, weekStartsOn = 1) {
  const keyOf = (date) => {
    if (unit === 'day') return date
    if (unit === 'month') return `${date.slice(0, 7)}-01`
    const d = new Date(`${date}T00:00:00Z`)
    const back = (d.getUTCDay() - weekStartsOn + 7) % 7
    return addDays(date, -back)
  }
  const map = new Map()
  for (const r of rows) (map.get(keyOf(r.date)) ?? map.set(keyOf(r.date), []).get(keyOf(r.date))).push(r)
  return [...map].map(([key, list]) => {
    const logged = list.filter((r) => r.hasData)
    const avg = (k) => (logged.length ? round2(sum(logged.map((r) => r[k])) / logged.length) : null)
    return { key, days: list.length, trackedDays: logged.length, tracked: avg('tracked'), productive: avg('productive'), sleep: avg('sleep'), work: avg('work'), study: avg('study'), total: round2(sum(logged.map((r) => r.tracked))) }
  })
}

// ----------------------------------------------------------------------------------------------------------- comparisons
/** Headline figures that can be compared between two periods (`good`: which direction is better, null when neither is). */
export const TIME_METRICS = [
  { key: 'tracked', label: 'Tracked time', good: null },
  { key: 'productive', label: 'Productive time', good: 'up' },
  { key: 'work', label: 'Work', good: null },
  { key: 'study', label: 'Study', good: 'up' },
  { key: 'sleep', label: 'Sleep', good: null },
]

/**
 * Compares two range summaries. Figures are per tracked day (so a short or half-logged period is not "down"); a side with no entries is
 * not available, and no change is reported against it. Uses the same verdict rules as Insights.
 * @param {(cur, prev, good, kind) => object} compareValue  passed in so this file stays free of the insights module
 */
export function compareRanges(cur, prev, compareValue) {
  const metrics = TIME_METRICS.map((m) => ({ ...m, ...compareValue(cur.hasData ? cur.avgPerTrackedDay[m.key] : null, prev.hasData ? prev.avgPerTrackedDay[m.key] : null, m.good, 'minutes') }))
  const productivity = { key: 'productivityPct', label: 'Productivity', good: 'up', ...compareValue(cur.productivityPct, prev.productivityPct, 'up', 'rate') }
  const keys = new Set([...cur.byCategory, ...prev.byCategory].map((c) => c.key))
  const perDay = (r, key) => (r.hasData ? round2((r.byCategory.find((c) => c.key === key)?.minutes ?? 0) / r.trackedDays) : null)
  const categories = [...keys].map((key) => {
    const def = cur.byCategory.find((c) => c.key === key) ?? prev.byCategory.find((c) => c.key === key)
    return { key, label: def.label, color: def.color, productive: def.productive, ...compareValue(perDay(cur, key), perDay(prev, key), null, 'minutes') }
  }).sort((a, b) => (b.cur ?? 0) - (a.cur ?? 0))
  return { metrics, productivity, categories, comparable: cur.hasData && prev.hasData }
}

// ----------------------------------------------------------------------------------------------------------------- export
/** Rows for the CSV export of the log itself: one line per entry, with local dates so a spreadsheet sorts and sums them. */
export function entriesToRows(entries, tz, categories, nowMs) {
  const index = categories instanceof Map ? categories : categoryIndex(categories)
  const header = ['Date', 'Start', 'End', 'Minutes', 'Hours', 'Category', 'Productive', 'Crosses midnight', 'Note', 'Source']
  const rows = [...(entries ?? [])].sort((a, b) => startMs(a) - startMs(b)).map((e) => {
    const p = localParts(e, tz)
    const def = categoryOf(index, entryKey(e))
    const min = round2(entryMinutes(e, nowMs))
    return [p.date, p.startTime, e.end_at ? p.endTime : 'running', min, round2(min / 60), def.label, def.rest ? 'Sleep' : def.productive ? 'Yes' : 'No', crossesMidnight(e, tz, nowMs) ? 'Yes' : 'No', e.note ?? '', e.source ?? 'manual']
  })
  return [header, ...rows]
}

/** Rows for the CSV export of a range summary: one line per day, minutes per kind of time, with untracked kept in its own column. */
export function summaryToRows(summary) {
  const header = ['Date', 'Tracked min', 'Productive min', 'Other tracked min', 'Sleep min', 'Work min', 'Study min', 'Untracked min', 'Productivity %']
  return [header, ...summary.rows.map((r) => [r.date, r.tracked, r.productive, r.nonProductive, r.sleep, r.work, r.study, r.hasData ? r.untracked : '', r.productivityPct ?? ''])]
}

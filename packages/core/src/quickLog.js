// Quick-log reminders: a notification that asks one question ("How much water did you drink?") with answer buttons ("+250 ml", "+500 ml", Skip).
// Tapping a button logs the answer in the background. The person defines the list (what it logs, the question, the buttons and their values, when
// it asks, which days) on the web or the phone; it is saved with the account (`user_settings.habit_prefs.quick_logs`), so both show the same list.
// This file holds the shared rules and nothing else: defaults, validation, editing, the amounts to offer, when the next reminders fire, what a tap
// means and what it writes. Pure, so the web editor and the phone's scheduler run the same code.
import { addDays, compareText, dateStrInTz, fmtMl, fmtTimeOfDay, weekday, zonedToMs } from '@lifetrack/utils'
import { categoryEnabled, inQuietHours, notificationSettings } from './notifications'

// ------------------------------------------------------------------- types
/**
 * What a reminder can log. Only things that already have a one-tap log in the data model are here: water (the `log_water` function, with a fallback
 * to the day's total), mood and sleep (a column on that day's health log). `values` are the suggested buttons.
 */
export const QUICK_TYPES = [
  { value: 'water', label: 'Water', category: 'health', unit: 'ml', min: 1, max: 5000, step: 1, question: 'How much water did you drink?', values: [250, 500], suggested: [100, 150, 200, 250, 300, 500, 750, 1000], schedule: { mode: 'every', every: 60, from: '09:00', to: '21:00', times: ['12:00'] }, link: '/nutrition' },
  { value: 'mood', label: 'Mood', category: 'health', unit: '', min: 1, max: 5, step: 1, question: 'How are you feeling?', values: [3, 5], suggested: [1, 2, 3, 4, 5], schedule: { mode: 'times', every: 120, from: '09:00', to: '21:00', times: ['20:00'] }, link: '/health' },
  { value: 'sleep', label: 'Sleep', category: 'health', unit: 'h', min: 1, max: 16, step: 0.5, question: 'How long did you sleep last night?', values: [6.5, 7.5], suggested: [5, 6, 6.5, 7, 7.5, 8, 9], schedule: { mode: 'times', every: 120, from: '09:00', to: '21:00', times: ['08:00'] }, link: '/health' },
]
export const quickType = (value) => QUICK_TYPES.find((t) => t.value === value) ?? null
export const MOOD_WORDS = { 1: 'Very low', 2: 'Low', 3: 'Okay', 4: 'Good', 5: 'Great' }

/** Android shows at most three buttons on a notification; Skip takes one of them. */
export const MAX_BUTTONS = 3
export const MAX_ITEMS = 8
export const MAX_TIMES = 6
export const QUICK_INTERVALS = [30, 45, 60, 90, 120, 180, 240]
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]
export const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const QUESTION_MAX = 80
/** Reminders are scheduled this many days ahead, so they keep coming when the app is not opened for a while. A tap on one of them plans on from there. */
export const HORIZON_DAYS = 7
/** The most reminders kept scheduled on the phone at once, over all items. The soonest ones are kept. */
export const MAX_SCHEDULED = 100

const isTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const num = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN)

/** Whether `v` is a value this type can log (inside its range, on its step). */
export function valueOk(type, v) {
  const t = quickType(type)
  const n = num(v)
  if (!t || !Number.isFinite(n) || n < t.min || n > t.max) return false
  return Math.abs(n / t.step - Math.round(n / t.step)) < 1e-9
}
/** The text on a button, and in the confirmation. */
export function valueLabel(type, v) {
  if (type === 'water') return `+${fmtMl(v)}`
  if (type === 'mood') return `${MOOD_WORDS[v] ?? 'Mood'} (${v})`
  if (type === 'sleep') return `${v} h`
  return String(v)
}
/** How many answer buttons fit next to (or without) Skip. */
export const valueSlots = (item) => (item?.skip === false ? MAX_BUTTONS : MAX_BUTTONS - 1)

// ------------------------------------------------------------ the item
/** A new item of a type, switched off, with that type's suggested question, buttons and schedule. `id` is a short lowercase code. */
export function defaultQuickLog(type, id) {
  const t = quickType(type)
  if (!t) throw new Error(`Unknown quick-log type: ${type}`)
  return { id, type, on: false, question: t.question, values: [...t.values], auto: false, skip: true, schedule: { ...t.schedule, times: [...t.schedule.times] }, days: [...ALL_DAYS] }
}
/** A fresh id that no other item has. `random` is injected for tests. */
export function newQuickLogId(items, random = Math.random) {
  const used = new Set(items.map((i) => i.id))
  for (;;) {
    const id = Array.from({ length: 6 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(random() * 31)]).join('')
    if (!used.has(id)) return id
  }
}

function cleanSchedule(raw, t) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const times = [...new Set((Array.isArray(s.times) ? s.times : []).filter(isTime))].sort().slice(0, MAX_TIMES)
  return {
    mode: s.mode === 'every' || s.mode === 'times' ? s.mode : t.schedule.mode,
    every: QUICK_INTERVALS.includes(s.every) ? s.every : t.schedule.every,
    from: isTime(s.from) ? s.from : t.schedule.from,
    to: isTime(s.to) ? s.to : t.schedule.to,
    times: times.length ? times : [...t.schedule.times],
  }
}
/** One stored item with every missing or malformed field replaced. Returns null when it cannot be an item (no known type, no usable id). */
export function normalizeQuickLog(raw) {
  if (!raw || typeof raw !== 'object') return null
  const t = quickType(raw.type)
  if (!t || typeof raw.id !== 'string' || !/^[a-z0-9]{4,16}$/.test(raw.id)) return null
  const skip = raw.skip !== false
  const slots = skip ? MAX_BUTTONS - 1 : MAX_BUTTONS
  const seen = []
  for (const v of Array.isArray(raw.values) ? raw.values : []) { const n = num(v); if (valueOk(t.value, n) && !seen.includes(n)) seen.push(n) }
  const question = typeof raw.question === 'string' ? raw.question.trim().slice(0, QUESTION_MAX) : ''
  const days = [...new Set((Array.isArray(raw.days) ? raw.days : []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
  return {
    id: raw.id,
    type: t.value,
    on: raw.on === true,
    question: question || t.question,
    values: (seen.length ? seen : [...t.values]).slice(0, slots),
    auto: t.value === 'water' && raw.auto === true,
    skip,
    schedule: cleanSchedule(raw.schedule, t),
    days: days.length ? days : [...ALL_DAYS],
  }
}
/** The list in the account: bad entries dropped, ids made unique, at most MAX_ITEMS. */
export function normalizeQuickLogs(raw) {
  const out = []
  for (const r of Array.isArray(raw) ? raw : []) {
    const item = normalizeQuickLog(r)
    if (item && !out.some((o) => o.id === item.id)) out.push(item)
    if (out.length >= MAX_ITEMS) break
  }
  return out
}
/** The quick-log list out of a user_settings row. */
export const quickLogsOf = (user) => normalizeQuickLogs(user?.habit_prefs?.quick_logs)

/**
 * Problems with an item a person is about to save, as { field: message }. Empty means it can be saved.
 * @param {any} item
 * @returns {Record<string, string>}
 */
export function validateQuickLog(item) {
  const e = {}
  const t = quickType(item?.type)
  if (!t) return { type: 'Pick what to log' }
  const q = String(item.question ?? '').trim()
  if (!q) e.question = 'Write the question to ask'
  else if (q.length > QUESTION_MAX) e.question = `Keep it under ${QUESTION_MAX} characters`
  const values = Array.isArray(item.values) ? item.values : []
  if (!(item.type === 'water' && item.auto) && !values.length) e.values = 'Add at least one button'
  else if (values.length > valueSlots(item)) e.values = `At most ${valueSlots(item)} buttons${item.skip === false ? '' : ' (and Skip)'}`
  else if (values.some((v) => !valueOk(item.type, v))) e.values = `Use ${t.min} to ${t.max}${t.unit ? ' ' + t.unit : ''}${t.step !== 1 ? ` in steps of ${t.step}` : ''}`
  else if (new Set(values).size !== values.length) e.values = 'Each button needs a different value'
  const s = item.schedule ?? {}
  if (s.mode === 'times') {
    if (!Array.isArray(s.times) || !s.times.length) e.times = 'Add a time'
    else if (!s.times.every(isTime)) e.times = 'Pick valid times'
    else if (s.times.length > MAX_TIMES) e.times = `At most ${MAX_TIMES} times a day`
  } else {
    if (!QUICK_INTERVALS.includes(s.every)) e.every = 'Choose how often'
    if (!isTime(s.from)) e.from = 'Pick a start time'
    if (!isTime(s.to)) e.to = 'Pick an end time'
    if (isTime(s.from) && isTime(s.to) && toMin(s.from) >= toMin(s.to)) e.to = 'The end has to be after the start'
  }
  if (!Array.isArray(item.days) || !item.days.length) e.days = 'Pick at least one day'
  return e
}

// --------------------------------------------------------- editing (pure)
// Each returns a new item, or the same one when the change is not allowed (a duplicate, one too many, out of range): the editor just shows the result.
export function addValue(item, v) {
  const n = num(v)
  if (!valueOk(item.type, n) || item.values.includes(n) || item.values.length >= valueSlots(item)) return item
  return { ...item, values: [...item.values, n] }
}
export const removeValue = (item, i) => (i >= 0 && i < item.values.length ? { ...item, values: item.values.filter((_, k) => k !== i) } : item)
/** Moves the button at `i` one place earlier (dir -1) or later (+1). */
export function moveValue(item, i, dir) {
  const j = i + dir
  if (i < 0 || j < 0 || i >= item.values.length || j >= item.values.length) return item
  const values = [...item.values]
  ;[values[i], values[j]] = [values[j], values[i]]
  return { ...item, values }
}
/** Turning Skip off allows a third value; turning it on again drops the third one. */
export const setSkip = (item, skip) => ({ ...item, skip, values: item.values.slice(0, skip ? MAX_BUTTONS - 1 : MAX_BUTTONS) })
export const toggleDay = (item, d) => {
  const days = item.days.includes(d) ? item.days.filter((x) => x !== d) : [...item.days, d].sort()
  return days.length ? { ...item, days } : item // never none: that would be a reminder that never fires
}
export function addTime(item, time) {
  const times = item.schedule.times
  if (!isTime(time) || times.includes(time) || times.length >= MAX_TIMES) return item
  return { ...item, schedule: { ...item.schedule, times: [...times, time].sort() } }
}
export const removeTime = (item, time) => (item.schedule.times.length > 1 ? { ...item, schedule: { ...item.schedule, times: item.schedule.times.filter((x) => x !== time) } } : item)
/** Switching the type starts from that type's suggestions (the question, buttons and times belong to a type). Keeps id, on and days. */
export const changeType = (item, type) => (item.type === type ? item : { ...defaultQuickLog(type, item.id), on: item.on, days: item.days })
/** Replace the item with this id (or add it when it is new), keeping the order. */
export const upsertItem = (items, item) => (items.some((i) => i.id === item.id) ? items.map((i) => (i.id === item.id ? item : i)) : [...items, item].slice(0, MAX_ITEMS))
export const removeItem = (items, id) => items.filter((i) => i.id !== id)
/** One line for the list: "Every 60 min, 9:00 AM to 9:00 PM · +250 ml, +500 ml". */
export function summary(item) {
  const s = item.schedule
  const when = s.mode === 'times' ? s.times.map(fmtTimeOfDay).join(', ') : `Every ${s.every} min, ${fmtTimeOfDay(s.from)} to ${fmtTimeOfDay(s.to)}`
  const days = item.days.length === 7 ? '' : ` · ${item.days.map((d) => WEEKDAY_LABELS[d]).join(' ')}`
  const buttons = item.type === 'water' && item.auto ? 'your usual amounts' : item.values.map((v) => valueLabel(item.type, v)).join(', ')
  return `${when}${days} · ${buttons}`
}

// ------------------------------------------------------------ the buttons
export const AMOUNT_STEP = 50
export const HISTORY_DAYS = 30
export const DEFAULT_AMOUNTS = [250, 500, 100, 750, 1000]
const roundStep = (ml) => Math.round(ml / AMOUNT_STEP) * AMOUNT_STEP
const ceilStep = (ml) => Math.ceil(ml / AMOUNT_STEP) * AMOUNT_STEP
export const goalReached = (goalMl, totalMl) => goalMl > 0 && (totalMl ?? 0) >= goalMl

/**
 * "Your usual amounts" for water: the most used sizes of the last 30 days (rounded to 50 ml, ties to the more recent), filled from defaults. When only a
 * little is left of the day's goal, bigger amounts give way to exactly what is left, so one tap can finish the day. Smallest first.
 */
export function suggestAmounts(waterLogs, { today, goalMl = 0, totalMl = 0, count = MAX_BUTTONS - 1 }) {
  const from = addDays(today, 1 - HISTORY_DAYS)
  const seen = new Map()
  for (const w of Array.isArray(waterLogs) ? waterLogs : []) {
    if (!w || w.log_date < from || w.log_date > today) continue
    const ml = roundStep(Number(w.amount_ml))
    if (!Number.isFinite(ml) || ml < AMOUNT_STEP || ml > 1000) continue
    const when = `${w.log_date}${w.created_at ?? ''}`
    const s = seen.get(ml) ?? { ml, n: 0, last: '' }
    s.n += 1
    if (when > s.last) s.last = when
    seen.set(ml, s)
  }
  const ranked = [...seen.values()].sort((a, b) => b.n - a.n || compareText(b.last, a.last) || a.ml - b.ml).map((s) => s.ml)
  const remaining = goalMl > 0 ? goalMl - totalMl : Infinity
  const cap = remaining > 0 && remaining < Infinity ? Math.max(AMOUNT_STEP, ceilStep(remaining)) : Infinity
  const pick = []
  const add = (ml) => { if (pick.length < count && ml <= 1000 && !pick.includes(ml)) pick.push(ml) }
  for (const ml of [...ranked, ...DEFAULT_AMOUNTS]) if (ml <= cap) add(ml)
  if (cap < Infinity) add(Math.min(cap, 1000))
  return pick.sort((a, b) => a - b)
}
/**
 * The values to put on the buttons now: the person's own list, or for water with "usual amounts" on, taken from their history.
 * @param {any} item
 * @param {{ waterLogs?: any[], today?: string, goalMl?: number, totalMl?: number }} [o]
 * @returns {number[]}
 */
export function buttonValues(item, { waterLogs = [], today = '', goalMl = 0, totalMl = 0 } = {}) {
  if (item.type === 'water' && item.auto) return suggestAmounts(waterLogs, { today, goalMl, totalMl, count: valueSlots(item) })
  return item.values.slice(0, valueSlots(item))
}

// -------------------------------------------------------- when they fire
/** Whether the day's answer is already in, so there is no point asking again today. Water counts as done at the goal. */
export function doneToday(type, { goalMl = 0, waterMl = 0, healthLog = null } = {}) {
  if (type === 'water') return goalReached(goalMl, waterMl)
  if (type === 'mood') return healthLog?.mood != null
  if (type === 'sleep') return healthLog?.sleep_minutes != null
  return false
}
/** The times of day an item asks, as "HH:MM". */
export function dayTimes(item) {
  const s = item.schedule
  if (s.mode === 'times') return [...s.times].sort()
  const out = []
  for (let m = toMin(s.from); m <= toMin(s.to); m += s.every) out.push(hhmm(m))
  return out
}
/**
 * The moments (ms) an item asks next. Nothing when it is off or its category is switched off in the notification preferences; only the chosen days;
 * quiet hours are skipped; nothing more today once today's answer is in (`done`). Past moments are never returned.
 * @param {{ nowMs: number, tz: string, item: any, user: any, done?: boolean, horizonDays?: number, max?: number }} o
 */
export function planItemSlots({ nowMs, tz, item, user, done = false, horizonDays = HORIZON_DAYS, max = MAX_SCHEDULED }) {
  const t = quickType(item?.type)
  if (!t || !item.on || !categoryEnabled(user?.notification_prefs, t.category)) return []
  const quiet = notificationSettings(user?.notification_settings)
  const today = dateStrInTz(nowMs, tz)
  const times = dayTimes(item)
  const out = []
  for (let d = 0; d < horizonDays; d++) {
    const day = addDays(today, d)
    if ((d === 0 && done) || !item.days.includes(weekday(day))) continue
    for (const time of times) {
      const ms = zonedToMs(day, time, tz)
      if (ms <= nowMs + 5_000 || inQuietHours(quiet, ms, tz)) continue
      out.push(ms)
      if (out.length >= max) return out
    }
  }
  return out
}
/**
 * Every item's next moments, soonest first, as { itemId, type, atMs }. `context` is today's state: { goalMl, waterMl, healthLog }.
 * At most MAX_SCHEDULED are returned (the soonest).
 * @param {{ nowMs: number, tz: string, user: any, items?: any[], context?: any, max?: number }} o
 * @returns {{ itemId: string, type: string, atMs: number }[]}
 */
export function planAll({ nowMs, tz, user, items = quickLogsOf(user), context = {}, max = MAX_SCHEDULED }) {
  const all = []
  for (const item of items) {
    const done = doneToday(item.type, { goalMl: user?.water_goal_ml ?? 0, ...context })
    for (const atMs of planItemSlots({ nowMs, tz, item, user, done })) all.push({ itemId: item.id, type: item.type, atMs })
  }
  return all.sort((a, b) => a.atMs - b.atMs || compareText(a.itemId, b.itemId)).slice(0, max)
}

// ------------------------------------------------------ the notification
export const QUICK_CHANNEL = 'quick-log'
export const SKIP_ACTION = 'ql:skip'
export const actionId = (type, value) => `ql:${type}:${value}`
/** A notification category holds its buttons, so each set of buttons is its own category. */
export const categoryIdFor = (type, values, skip = true) => `ql-${type}-${values.join('_')}-${skip ? 's' : 'n'}`
/** The buttons: the values, then Skip when it is on. None of them opens the app. */
export const quickActions = (type, values, skip = true) => [
  ...values.map((v) => ({ identifier: actionId(type, v), buttonTitle: valueLabel(type, v), options: { opensAppToForeground: false } })),
  ...(skip ? [{ identifier: SKIP_ACTION, buttonTitle: 'Skip', options: { opensAppToForeground: false } }] : []),
]

/** What the reminder says. It is written ahead of time, so it carries no running total (that would be out of date by the time it shows). */
export function notificationContent(item, { values, goalMl = 0 }) {
  const t = quickType(item.type)
  const body = item.type === 'water' && goalMl > 0 ? `Tap an amount to log it. Goal today: ${fmtMl(goalMl)}.` : 'Tap an answer to log it.'
  return { title: item.question, body, data: { kind: 'quicklog', quickType: item.type, itemId: item.id, link: t.link }, categoryIdentifier: categoryIdFor(item.type, values, item.skip !== false) }
}

/** A tapped button -> what to do. Anything that is not one of ours, or has a value the type cannot log, is null and ignored. */
export function parseQuickAction(identifier) {
  if (identifier === SKIP_ACTION) return { kind: 'skip' }
  const m = /^ql:([a-z]+):(\d{1,4}(?:\.\d)?)$/.exec(String(identifier ?? ''))
  if (!m || !valueOk(m[1], Number(m[2]))) return null
  return { kind: 'log', type: m[1], value: Number(m[2]) }
}

/** What logging a value writes: a database function, or one column of that day's health log (only the given column, so nothing else is touched). */
export function logOp(type, value, { date, time }) {
  if (type === 'water') return { kind: 'rpc', fn: 'log_water', args: { p_date: date, p_ml: value, p_time: time }, fallback: { fn: 'add_water', args: { p_date: date, p_ml: value } } }
  if (type === 'mood') return { kind: 'upsert', table: 'health_logs', row: { log_date: date, mood: value }, onConflict: 'user_id,log_date' }
  if (type === 'sleep') return { kind: 'upsert', table: 'health_logs', row: { log_date: date, sleep_minutes: Math.round(value * 60) }, onConflict: 'user_id,log_date' }
  throw new Error(`Cannot log ${type}`)
}

/**
 * The short message that replaces the reminder once an answer is logged. `totalMl` (water) may be null when it is not known.
 * @param {string} type
 * @param {number} value
 * @param {{ totalMl?: number | null, goalMl?: number }} [o]
 */
export function loggedText(type, value, { totalMl = null, goalMl = 0 } = {}) {
  if (type === 'water') {
    const title = `Logged ${fmtMl(value)}`
    if (totalMl == null) return { title, body: '' }
    if (goalReached(goalMl, totalMl)) return { title, body: `Goal of ${fmtMl(goalMl)} reached. No more reminders today.` }
    return { title, body: goalMl > 0 ? `${fmtMl(totalMl)} of ${fmtMl(goalMl)} today.` : `${fmtMl(totalMl)} today.` }
  }
  if (type === 'mood') return { title: `Mood logged: ${MOOD_WORDS[value] ?? value}`, body: '' }
  if (type === 'sleep') return { title: `Sleep logged: ${value} h`, body: '' }
  return { title: 'Logged', body: '' }
}

// GENERATED from packages/core/src/healthWellness.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Mood and energy, extra sleep sessions, estimated sleep debt, water history and health reminders. Pure logic shared by web and mobile.
// A day that was not logged is unknown: it is never counted as zero sleep, zero water or a bad mood.
import { addDays, compareText, dateStrInTz, diffDays, eachDay, fmtClock, fmtDay, fmtDuration, fmtMl, formatNumber, monthStart, sleepMinutes, startOfWeek, weekday, zonedToMs } from '@lifetrack/utils'
import { drinksStayNote } from './nutrition.js'
import { sleepGoalOf } from './sleep.js'

const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null)
const round = (n, dp = 1) => (n == null ? null : Math.round(n * 10 ** dp) / 10 ** dp)
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

// ------------------------------------------------------------------- forms
/** Refreshes a form from its stored record without losing typed text: a field still equal to `before` takes the value in `next`, any other is kept. */
export function keepTouched(current, before, next) {
  return Object.fromEntries(Object.keys(next).map((k) => [k, JSON.stringify(current[k]) === JSON.stringify(before[k]) ? next[k] : current[k]]))
}

// ---------------------------------------------------------- sleep sessions
export const SESSION_KINDS = [
  { value: 'nap', label: 'Afternoon nap' },
  { value: 'short_nap', label: 'Short nap' },
  { value: 'custom', label: 'Other sleep' },
]
export const sessionLabel = (kind) => SESSION_KINDS.find((k) => k.value === kind)?.label ?? 'Sleep'

/** [start, end) in minutes on one timeline; a session whose end is earlier than its start began the day before `log_date`. */
function intervalOf(log_date, start, end) {
  const day = diffDays(log_date, '2000-01-01') * 1440
  const e = day + toMin(end)
  const s = day + toMin(start) - (toMin(start) > toMin(end) ? 1440 : 0)
  return [s, e]
}

/** Checks a new or edited session against the day's main sleep and the other sessions. Returns the row to save, or throws a readable Error.
 * @param {any} form
 * @param {{ logs?: any[], sessions?: any[], id?: string | null }} [existing]
 */
export function validateSession(form, { logs = [], sessions = [], id = null } = {}) {
  const { log_date, kind, start_time, end_time } = form
  if (!SESSION_KINDS.some((k) => k.value === kind)) throw new Error('Pick the type of sleep.')
  if (!start_time || !end_time) throw new Error('Enter both the start and end time.')
  const duration = sleepMinutes(start_time, end_time)
  if (duration == null) throw new Error('Start and end can’t be identical.')
  const notes = String(form.notes ?? '').trim()
  if (notes.length > 500) throw new Error('Keep the notes under 500 characters.')
  const [s, e] = intervalOf(log_date, start_time, end_time)
  const clashes = (d, a, b) => {
    const [s2, e2] = intervalOf(d, a, b)
    return s < e2 && s2 < e
  }
  const main = logs.find((h) => h.bedtime && h.wake_time && clashes(h.log_date, h.bedtime.slice(0, 5), h.wake_time.slice(0, 5)))
  if (main) throw new Error(`This overlaps the night’s sleep logged for ${fmtDay(main.log_date, 'd MMM')}.`)
  const other = sessions.find((x) => x.id !== id && clashes(x.log_date, x.start_time.slice(0, 5), x.end_time.slice(0, 5)))
  if (other) throw new Error(`This overlaps another sleep on ${fmtDay(other.log_date, 'd MMM')}.`)
  return { log_date, kind, start_time, end_time, duration_minutes: duration, notes }
}

/**
 * The same overlap rule from the other side: the daily log's night against the naps and other sleep already saved, so one sleep is not counted twice.
 * Only new or changed times are checked, so a day that already overlaps can still have its other fields saved. Throws a readable Error.
 * @param {{ log_date: string, bedtime: string | null, wake_time: string | null }} night
 * @param {any[]} sessions
 * @param {any} [stored]
 */
export function validateMainSleep({ log_date, bedtime, wake_time }, sessions = [], stored = null) {
  if (!bedtime || !wake_time) return
  if (stored?.bedtime?.slice(0, 5) === bedtime && stored?.wake_time?.slice(0, 5) === wake_time) return
  const [s, e] = intervalOf(log_date, bedtime, wake_time)
  const other = sessions.find((x) => {
    const [s2, e2] = intervalOf(x.log_date, x.start_time.slice(0, 5), x.end_time.slice(0, 5))
    return s < e2 && s2 < e
  })
  if (other) throw new Error(`This overlaps another sleep on ${fmtDay(other.log_date, 'd MMM')} (${sessionLabel(other.kind)}). Edit or delete that one first.`)
}

/** Map date -> { main, extra, total } minutes for every date with any sleep recorded. */
export function sleepTotals(logs, sessions = []) {
  const out = new Map()
  const at = (d) => out.get(d) ?? out.set(d, { main: null, extra: 0, total: 0 }).get(d)
  for (const h of logs) if (h.sleep_minutes != null) at(h.log_date).main = h.sleep_minutes
  for (const s of sessions) at(s.log_date).extra += s.duration_minutes
  for (const v of out.values()) v.total = (v.main ?? 0) + v.extra
  return out
}

// -------------------------------------------------------------- sleep debt
export const DEBT_DAYS = 14
/** Extra sleep repays only half of itself, and at most this much on one day: a long lie-in does not cancel several short nights. */
export const REPAY_RATE = 0.5
export const MAX_REPAY_PER_DAY = 60
export const DEBT_NOTE =
  'An estimate from your sleep goal and logged nights, not a medical measure. Naps count, extra sleep repays only part of a shortfall, and days without a logged night are skipped.'

/**
 * Shortfall against the goal over the last DEBT_DAYS. Only days with a logged NIGHT count (a day with just a nap says nothing about the night).
 * `week` is the plain sum of daily shortfalls over 7 days; `balance` is the running estimate with partial repayment.
 */
export function sleepDebt(logs, sessions, { goalMinutes, today, days = DEBT_DAYS }) {
  const totals = sleepTotals(logs, sessions)
  const rows = eachDay(addDays(today, 1 - days), today).map((d) => {
    const t = totals.get(d)
    const slept = t?.main != null ? t.total : null
    return { d, label: fmtDay(d, 'd MMM'), slept, deficit: slept == null ? null : Math.max(0, goalMinutes - slept) }
  })
  let balance = 0
  for (const r of rows) {
    if (r.slept == null) continue
    const surplus = Math.max(0, r.slept - goalMinutes)
    balance = Math.max(0, balance + r.deficit - Math.min(MAX_REPAY_PER_DAY, surplus * REPAY_RATE))
    r.balance = Math.round(balance)
  }
  const logged = rows.filter((r) => r.slept != null)
  const week = rows.slice(-7).filter((r) => r.slept != null)
  return {
    rows,
    nights: logged.length,
    today: rows.at(-1).deficit,
    week: week.length ? week.reduce((a, r) => a + r.deficit, 0) : null,
    weekNights: week.length,
    balance: logged.length ? Math.round(balance) : null,
    metGoal: logged.filter((r) => r.deficit === 0).length,
  }
}

// ---------------------------------------------------------------- wellness
export const WELLNESS_FIELDS = [
  { key: 'mood', label: 'Mood', hint: '1 low · 5 great' },
  { key: 'energy_level', label: 'Energy', hint: '1 low · 5 high' },
  { key: 'stress', label: 'Stress', hint: '1 calm · 5 very stressed' },
  { key: 'motivation', label: 'Motivation', hint: '1 low · 5 high' },
  { key: 'wellbeing', label: 'Wellbeing', hint: '1 poor · 5 great' },
]
export const MOOD_TAGS = ['Calm', 'Happy', 'Focused', 'Grateful', 'Tired', 'Anxious', 'Irritable', 'Low', 'Excited', 'Lonely']

/** Ratings -> columns: sent only when set, or when the stored row has the column (so it can be cleared without breaking older databases). */
export function wellnessPayload(values, stored) {
  const out = {}
  for (const { key } of WELLNESS_FIELDS) {
    const v = values[key]
    if (v) out[key] = Number(v)
    else if (stored && key in stored) out[key] = null
  }
  const tags = values.mood_tags ?? []
  if (tags.length || (stored && 'mood_tags' in stored)) out.mood_tags = tags
  if (values.notes !== undefined) out.notes = values.notes
  return out
}
export const wellnessToForm = (h) => ({
  ...Object.fromEntries(WELLNESS_FIELDS.map(({ key }) => [key, h?.[key] ? String(h[key]) : ''])),
  mood_tags: Array.isArray(h?.mood_tags) ? [...h.mood_tags] : [],
  notes: h?.notes ?? '',
})
/** What to know before a day's log is deleted: the Mood tab's check-in is part of the same record, the logged drinks are not. Undefined when there is nothing to say. */
export function deleteLogNote(log, drinksMl) {
  const checkIn = ['mood', 'stress', 'motivation', 'wellbeing'].some((k) => log?.[k] != null) || log?.mood_tags?.length > 0
  return [checkIn && 'The mood check-in of this day is deleted too.', drinksMl > 0 && drinksStayNote(drinksMl)].filter(Boolean).join(' ') || undefined
}

/** Average of each rating per week or month, oldest first; null where nothing was rated. */
export function wellnessSeries(logs, { today, by = 'week', periods = 8, weekStartsOn = 1 }) {
  const startOf = (d) => (by === 'month' ? monthStart(d) : startOfWeek(d, weekStartsOn))
  const starts = [startOf(today)]
  while (starts.length < periods) starts.unshift(startOf(addDays(starts[0], -1)))
  return starts.map((start) => {
    const rows = logs.filter((h) => h.log_date <= today && startOf(h.log_date) === start)
    const out = { d: start, label: fmtDay(start, by === 'month' ? 'MMM yy' : 'd MMM') }
    for (const { key } of WELLNESS_FIELDS) out[key] = round(mean(rows.map((h) => h[key]).filter((v) => v != null)))
    return out
  })
}

/** How much energy swings over the last `days`: standard deviation of the ratings. Needs five rated days. */
export function energyConsistency(logs, { today, days = 30 }) {
  const from = addDays(today, 1 - days)
  const v = logs.filter((h) => h.log_date >= from && h.log_date <= today && h.energy_level != null).map((h) => h.energy_level)
  if (v.length < 5) return { days: v.length, average: round(mean(v)), spread: null, label: null }
  const m = mean(v)
  const spread = round(Math.sqrt(mean(v.map((x) => (x - m) ** 2))))
  return { days: v.length, average: round(m), spread, label: spread <= 0.7 ? 'Steady' : spread <= 1.2 ? 'Some ups and downs' : 'Varies a lot' }
}

export const SLEEP_BANDS = [
  { label: 'Under 6h', min: 0, max: 360 },
  { label: '6h to 7h', min: 360, max: 420 },
  { label: '7h to 8h', min: 420, max: 480 },
  { label: '8h or more', min: 480, max: 1441 },
]
/** Average mood and energy on days grouped by how long the night was. Shown only from five days with a night and a mood or energy rating. */
export function moodBySleep(logs, minDays = 5) {
  const usable = logs.filter((h) => h.sleep_minutes != null && (h.mood != null || h.energy_level != null))
  const bands = SLEEP_BANDS.map((b) => {
    const g = usable.filter((h) => h.sleep_minutes >= b.min && h.sleep_minutes < b.max)
    return { label: b.label, days: g.length, mood: round(mean(g.map((h) => h.mood).filter((x) => x != null))), energy: round(mean(g.map((h) => h.energy_level).filter((x) => x != null))) }
  }).filter((b) => b.days > 0)
  return { days: usable.length, enough: usable.length >= minDays, bands }
}

// ------------------------------------------------------------------- water
/** Millilitres by hour of the day ("9 AM", or "09:00") over the entries that carry a time. */
export function waterByHour(waterLogs, { from, to }) {
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, label: fmtClock(h * 60).replace(':00 ', ' '), ml: 0 }))
  for (const w of waterLogs) if (w.log_time && w.log_date >= from && w.log_date <= to) hours[Number(w.log_time.slice(0, 2))].ml += w.amount_ml
  return hours
}
/** Per logged day, newest first, with whether the goal was met; and the average over logged days. */
export function waterHistory(logs, { goalMl, today, days = 30 }) {
  const from = addDays(today, 1 - days)
  const rows = logs
    .filter((h) => h.log_date >= from && h.log_date <= today && h.water_ml > 0)
    .map((h) => ({ date: h.log_date, ml: h.water_ml, met: goalMl > 0 ? h.water_ml >= goalMl : null }))
    .sort((a, b) => compareText(b.date, a.date))
  return { rows, average: round(mean(rows.map((r) => r.ml)), 0), met: goalMl > 0 ? rows.filter((r) => r.met).length : null }
}

// ---------------------------------------------------------------- calendar
/** Heatmap levels (0-4) and hover text per date for one measure. */
export function healthCalendar(logs, sessions, measure, settings) {
  const totals = sleepTotals(logs, sessions)
  const goal = sleepGoalOf(settings)
  const levels = new Map()
  const titles = new Map()
  const put = (d, fraction, text) => {
    levels.set(d, Math.max(1, Math.min(4, Math.ceil(fraction * 4))))
    titles.set(d, text)
  }
  if (measure === 'sleep') for (const [d, t] of totals) put(d, t.total / goal, `${fmtDuration(t.total)} sleep`)
  else
    for (const h of logs) {
      if (measure === 'water' && h.water_ml > 0) put(h.log_date, h.water_ml / (settings.water_goal_ml || 3000), fmtMl(h.water_ml))
      if (measure === 'mood' && h.mood != null) put(h.log_date, (h.mood - 1) / 4, `mood ${h.mood} of 5`)
      if (measure === 'energy' && h.energy_level != null) put(h.log_date, (h.energy_level - 1) / 4, `energy ${h.energy_level} of 5`)
    }
  return { levels, titles }
}
export const CALENDAR_MEASURES = [
  { value: 'sleep', label: 'Sleep' },
  { value: 'water', label: 'Water' },
  { value: 'mood', label: 'Mood' },
  { value: 'energy', label: 'Energy' },
]

// --------------------------------------------------------------- reminders
export const WATER_INTERVALS = [60, 90, 120, 180, 240]
const isTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)

/** `habit_prefs.health_reminders` with every missing or malformed field replaced. Everything is OFF until the person turns it on. */
export function healthReminders(settings) {
  const r = settings?.habit_prefs?.health_reminders ?? {}
  const time = (v, d) => (isTime(v) ? v : d)
  return {
    water: { on: r.water?.on === true, every: WATER_INTERVALS.includes(r.water?.every) ? r.water.every : 120, from: time(r.water?.from, '09:00'), to: time(r.water?.to, '21:00') },
    bedtime: { on: r.bedtime?.on === true, time: time(r.bedtime?.time, '22:30') },
    winddown: { on: r.winddown?.on === true, time: time(r.winddown?.time, '21:45') },
    morning: { on: r.morning?.on === true, time: time(r.morning?.time, '08:00') },
    weighin: { on: r.weighin?.on === true, time: time(r.weighin?.time, '07:30'), weekday: Number.isInteger(r.weighin?.weekday) && r.weighin.weekday >= 0 && r.weighin.weekday <= 6 ? r.weighin.weekday : 1 },
  }
}

/** Why these reminder settings cannot be saved, or null. Water hours that end before they start would never remind. */
export const healthRemindersProblem = (r) => (r.water.on && toMin(r.water.from) >= toMin(r.water.to) ? 'Water reminders: "Until" has to be later than "From".' : null)

/**
 * Notification candidates for today, in the shape of notificationSources. Water slots run from `from` to `to` every `every` minutes; each expires
 * when the next begins, so a device that was off raises at most the current one. Nothing is raised once the water goal is reached, the night is
 * already logged, or this week's weigh-in is done.
 */
export function healthCandidates({ healthLogs }, { nowMs, tz, user }) {
  const r = healthReminders(user)
  const today = dateStrInTz(nowMs, tz)
  const at = (time) => zonedToMs(today, time, tz)
  const end = zonedToMs(addDays(today, 1), '00:00', tz)
  // Without the logs (Health locked, or not loaded) only the clock-based reminders run: nothing may be read as "not logged".
  const known = Array.isArray(healthLogs)
  const log = known ? healthLogs.find((h) => h.log_date === today) : undefined
  const out = []
  const push = (key, title, dueMs, expiresMs = end, body = '') => out.push({ key: `src:health:${key}`, kind: 'health', priority: 'normal', title, body, link: '/health', dueMs, expiresMs })
  const goal = user?.water_goal_ml ?? 0
  if (known && r.water.on && !(goal > 0 && (log?.water_ml ?? 0) >= goal)) {
    for (let m = toMin(r.water.from); m <= toMin(r.water.to); m += r.water.every) {
      const hhmm = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
      const next = at(hhmm) + r.water.every * 60_000
      push(`water:${today}:${hhmm}`, 'Time for some water', at(hhmm), Math.min(next, end), goal > 0 ? `${formatNumber(log?.water_ml ?? 0)} of ${fmtMl(goal)} so far` : '')
    }
  }
  if (r.winddown.on) push(`winddown:${today}`, 'Start winding down for the night', at(r.winddown.time))
  if (r.bedtime.on) push(`bedtime:${today}`, 'Bedtime', at(r.bedtime.time))
  if (known && r.morning.on && log?.sleep_minutes == null) push(`morning:${today}`, 'Log last night’s sleep', at(r.morning.time))
  if (known && r.weighin.on && weekday(today) === r.weighin.weekday && log?.weight_kg == null) push(`weighin:${today}`, 'Weekly weigh-in', at(r.weighin.time))
  return out
}

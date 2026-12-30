// GENERATED from packages/core/src/healthInsights.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Health insights shared by web and mobile: a recap against the period before, things worth noticing this week, comparisons between the person's
// own days, and the opt-in weekly recap reminder. Pure: no React, no Supabase.
// A value that was not logged is "not available" (null), never zero. Comparisons say what happened together; they never claim a cause and they
// never give medical advice.
import { addDays, compareText, dateStrInTz, eachDay, fmtClock, fmtDuration, fmtMl, fmtTimeOfDay, formatNumber, weekday, zonedToMs } from '@lifetrack/utils'
import { stepsForDay } from './fitness.js'
import { circularTimeStats, sleepGoalOf } from './sleep.js'

const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null)
const round = (n, dp = 1) => (n == null ? null : Math.round(n * 10 ** dp) / 10 ** dp)
const present = (v) => v != null && v !== ''
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const clock = (m) => {
  const v = ((Math.round(m) % 1440) + 1440) % 1440
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`
}
/** Signed minutes from `from` to `to` the short way round the clock: 23:50 to 00:10 is +20. */
export const clockDiff = (from, to) => (((toMin(to) - toMin(from) + 720) % 1440) + 1440) % 1440 - 720

const isWorkoutDone = (w) => w.status == null || w.status === 'completed'
const sleptOf = (h) => (present(h?.sleep_minutes) ? Number(h.sleep_minutes) : null)
const rated = (key) => (h) => (present(h?.[key]) ? Number(h[key]) : null)

export const INSIGHT_WINDOWS = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
]

// ------------------------------------------------------------------- recap
export const RECAP_PERIODS = [
  { value: '7', label: 'This week' },
  { value: '30', label: 'Last 30 days' },
]
/** A change is only shown when both periods have at least this many days of the value. */
export const MIN_CHANGE_DAYS = 3

const RECAP_FIELDS = [
  { key: 'sleep', label: 'Average sleep', kind: 'minutes', pick: sleptOf },
  { key: 'bedtime', label: 'Usual bedtime', kind: 'clock' },
  { key: 'goal', label: 'Nights at sleep goal', kind: 'share' },
  { key: 'quality', label: 'Sleep quality', kind: 'rating', pick: rated('sleep_quality') },
  // Today's water and steps are still adding up, so they are left out of the averages.
  { key: 'water', label: 'Water a day', kind: 'ml', pick: (h) => (h?.water_ml > 0 ? h.water_ml : null), skipToday: true },
  { key: 'steps', label: 'Steps a day', kind: 'steps', skipToday: true },
  { key: 'energy', label: 'Energy', kind: 'rating', pick: rated('energy_level') },
  { key: 'mood', label: 'Mood', kind: 'rating', pick: rated('mood') },
  { key: 'stress', label: 'Stress', kind: 'rating', pick: rated('stress') },
  { key: 'motivation', label: 'Motivation', kind: 'rating', pick: rated('motivation') },
  { key: 'wellbeing', label: 'Wellbeing', kind: 'rating', pick: rated('wellbeing') },
  { key: 'weight', label: 'Average weight', kind: 'kg', pick: (h) => (present(h?.weight_kg) ? Number(h.weight_kg) : null) },
]
const DECIMALS = { minutes: 0, rating: 1, ml: 0, steps: 0, kg: 1 }

function periodValues(field, { byDate, workouts, from, to, today, sleepGoal }) {
  const days = eachDay(from, to).filter((d) => !(field.skipToday && d === today))
  const logs = days.map((d) => byDate.get(d)).filter(Boolean)
  if (field.key === 'bedtime') {
    const times = logs.filter((h) => h.bedtime).map((h) => h.bedtime.slice(0, 5))
    const centre = times.length ? circularTimeStats(times).mean : null
    return { value: centre == null ? null : clock(centre), days: times.length }
  }
  if (field.key === 'goal') {
    const slept = logs.map(sleptOf).filter((v) => v != null)
    return { value: slept.length ? slept.filter((v) => v >= sleepGoal).length : null, days: slept.length }
  }
  const values =
    field.key === 'steps'
      ? days.map((d) => stepsForDay(byDate.get(d) ?? null, workouts, d)).filter((v) => v > 0)
      : logs.map(field.pick).filter((v) => v != null)
  return { value: values.length ? round(mean(values), DECIMALS[field.kind]) : null, days: values.length }
}

/**
 * The last `days` (ending today) beside the same number of days before them.
 * @param {{ logs: any[], workouts?: any[] }} data
 * @param {{ today: string, days?: number, sleepGoal: number }} ctx
 */
export function healthRecap({ logs, workouts = [] }, { today, days = 7, sleepGoal }) {
  const byDate = new Map(logs.map((h) => [h.log_date, h]))
  const done = workouts.filter(isWorkoutDone)
  const from = addDays(today, 1 - days)
  const prevTo = addDays(from, -1)
  const prevFrom = addDays(prevTo, 1 - days)
  const common = { byDate, workouts: done, today, sleepGoal }
  const rows = RECAP_FIELDS.map((field) => {
    const now = periodValues(field, { ...common, from, to: today })
    const before = periodValues(field, { ...common, from: prevFrom, to: prevTo })
    let diff = null
    if (now.days >= MIN_CHANGE_DAYS && before.days >= MIN_CHANGE_DAYS && now.value != null && before.value != null) {
      if (field.kind === 'clock') diff = clockDiff(before.value, now.value)
      else if (field.kind !== 'share') diff = round(now.value - before.value, DECIMALS[field.kind])
    }
    return { key: field.key, label: field.label, kind: field.kind, value: now.value, days: now.days, previous: before.value, previousDays: before.days, diff }
  })
  return { from, to: today, prevFrom, prevTo, rows, any: rows.some((r) => r.value != null) }
}

/** How a recap value reads. Null is "Not available", never a zero. */
export function formatRecapValue(kind, value, days) {
  if (value == null) return 'Not available'
  if (kind === 'minutes') return fmtDuration(value)
  if (kind === 'clock') return fmtTimeOfDay(value)
  if (kind === 'share') return `${value} of ${days}`
  if (kind === 'rating') return `${value} / 5`
  if (kind === 'ml') return fmtMl(value)
  if (kind === 'kg') return `${value} kg`
  return formatNumber(value)
}

/** "45m more than before", "0.3 lower than before", or null when the two periods cannot be compared. */
export function formatRecapChange(row) {
  const { kind, diff } = row
  if (diff == null) return null
  if (diff === 0) return 'Same as before'
  const size = Math.abs(diff)
  if (kind === 'clock') return `${fmtDuration(size)} ${diff > 0 ? 'later' : 'earlier'} than before`
  if (kind === 'minutes') return `${fmtDuration(size)} ${diff > 0 ? 'more' : 'less'} than before`
  const amount = kind === 'ml' ? fmtMl(size) : kind === 'kg' ? `${size} kg` : kind === 'steps' ? formatNumber(size) : String(size)
  return `${amount} ${diff > 0 ? 'higher' : 'lower'} than before`
}

// ------------------------------------------------------------------ notices
/** Days without a logged night before it is mentioned. */
export const GAP_DAYS = 3
export const LATE_SHIFT_MINUTES = 45

/**
 * A few plain observations about the last seven days, or none. `tone` is 'good' for a goal being met, otherwise 'info'.
 * @param {{ logs: any[] }} data
 * @param {{ today: string, sleepGoal: number, waterGoal?: number }} ctx
 */
export function healthNotices({ logs }, { today, sleepGoal, waterGoal = 0 }) {
  const out = []
  const byDate = new Map(logs.map((h) => [h.log_date, h]))
  const window = (from, to) => eachDay(addDays(today, from), addDays(today, to)).map((d) => byDate.get(d)).filter(Boolean)
  const week = window(-6, 0)
  const earlier = window(-27, -7)

  const slept = week.map(sleptOf).filter((v) => v != null)
  const lastNight = logs.filter((h) => h.log_date <= today && sleptOf(h) != null).map((h) => h.log_date).sort().at(-1)
  if (lastNight && lastNight <= addDays(today, -GAP_DAYS))
    out.push({ key: 'gap', tone: 'info', text: `No sleep has been logged for the last ${GAP_DAYS} days or more, so recent figures are incomplete.` })

  if (slept.length >= 4) {
    const short = slept.filter((v) => v < sleepGoal).length
    if (short >= 4) out.push({ key: 'short', tone: 'info', text: `Sleep was below your ${fmtDuration(sleepGoal)} goal on ${short} of ${slept.length} logged nights this week.` })
    else if (slept.length - short >= 5) out.push({ key: 'met', tone: 'good', text: `You reached your sleep goal on ${slept.length - short} of ${slept.length} logged nights this week.` })
  }

  const beds = (rows) => rows.filter((h) => h.bedtime).map((h) => h.bedtime.slice(0, 5))
  const now = beds(week)
  const before = beds(earlier)
  if (now.length >= 3 && before.length >= 5) {
    const a = circularTimeStats(now).mean
    const b = circularTimeStats(before).mean
    if (a != null && b != null) {
      const shift = clockDiff(clock(b), clock(a))
      if (Math.abs(shift) >= LATE_SHIFT_MINUTES)
        out.push({ key: 'bedtime', tone: 'info', text: `Bedtime averaged ${fmtClock(a)} this week, ${fmtDuration(Math.abs(shift))} ${shift > 0 ? 'later' : 'earlier'} than the three weeks before.` })
    }
  }

  if (waterGoal > 0) {
    // Today is still in progress.
    const water = window(-7, -1).map((h) => h.water_ml).filter((v) => v > 0)
    if (water.length >= 4) {
      const below = water.filter((v) => v < waterGoal).length
      if (below >= 4) out.push({ key: 'water', tone: 'info', text: `Logged water was below your ${fmtMl(waterGoal)} goal on ${below} of the last ${water.length} logged days before today.` })
      else if (water.length - below >= 5) out.push({ key: 'water-met', tone: 'good', text: `You reached your water goal on ${water.length - below} of the last ${water.length} logged days before today.` })
    }
  }

  const avgOf = (rows, key) => {
    const v = rows.map(rated(key)).filter((x) => x != null)
    return { value: round(mean(v)), days: v.length }
  }
  for (const [key, label] of [['stress', 'Stress'], ['mood', 'Mood'], ['energy_level', 'Energy']]) {
    const a = avgOf(week, key)
    const b = avgOf(earlier, key)
    if (a.days < 3 || b.days < 5 || Math.abs(a.value - b.value) < 0.7) continue
    out.push({ key, tone: 'info', text: `${label} ratings averaged ${a.value} of 5 this week, against ${b.value} in the three weeks before.` })
  }
  return out
}

// ------------------------------------------------------------- comparisons
/** Each side of a comparison needs at least this many days, or it is not shown. */
export const MIN_GROUP_DAYS = 5
/** Differences smaller than these are reported as "no clear difference". */
export const MIN_RATING_DIFF = 0.3
export const MIN_SLEEP_DIFF_MINUTES = 20
export const MAX_COMPARISONS = 8
export const INSIGHT_NOTE =
  'These compare your own logged days. They show what happened together, not what caused what, and with only a few days a difference can be chance. This is not medical advice.'

const OUTCOMES = {
  sleep: { label: 'Sleep', kind: 'minutes', pick: sleptOf },
  quality: { label: 'Sleep quality', kind: 'rating', pick: rated('sleep_quality') },
  energy: { label: 'Energy', kind: 'rating', pick: rated('energy_level') },
  mood: { label: 'Mood', kind: 'rating', pick: rated('mood') },
  stress: { label: 'Stress', kind: 'rating', pick: rated('stress') },
}
const NIGHT_OUTCOMES = new Set(['sleep', 'quality'])

/**
 * Each factor splits days into two groups: `side(h, date)` is true, false, or null when that day cannot be placed. `after` factors are things done
 * during a day, so their effect on sleep is read from the NEXT day's record (a log is dated by the morning you woke up).
 */
function factors({ byDate, workouts, today, sleepGoal, waterGoal, stepsGoal, logs }) {
  const list = [
    {
      id: 'sleep-goal', title: 'Sleep goal', outcomes: ['energy', 'mood', 'stress'],
      a: 'days after a night at or above your sleep goal', b: 'days after a shorter night', labels: ['At goal or more', 'Below goal'],
      side: (h) => (sleptOf(h) == null ? null : sleptOf(h) >= sleepGoal),
    },
    {
      id: 'quality', title: 'Sleep quality', outcomes: ['energy', 'mood'],
      a: 'days after a night you rated Good or better', b: 'days after a night you rated lower', labels: ['Good or better', 'Average or worse'],
      side: (h) => (present(h?.sleep_quality) ? h.sleep_quality >= 4 : null),
    },
  ]

  const beds = logs.filter((h) => h.bedtime).map((h) => h.bedtime.slice(0, 5))
  const usual = beds.length ? circularTimeStats(beds).mean : null
  if (usual != null)
    list.push({
      id: 'late-bed', title: 'Later bedtime', outcomes: ['sleep', 'quality', 'energy'],
      a: `nights you went to bed more than 30 minutes after your usual ${fmtClock(usual)}`, b: 'other nights', labels: ['Later than usual', 'Usual or earlier'],
      side: (h) => (h?.bedtime ? clockDiff(clock(usual), h.bedtime.slice(0, 5)) > 30 : null),
    })

  // A disturbance can only be "absent" on a night whose details were filled in, which a quality rating shows.
  const tags = [...new Set(logs.flatMap((h) => h.sleep_disturbances ?? []))].sort()
  for (const tag of tags)
    list.push({
      id: `disturbance:${tag}`, title: `${tag} noted`, outcomes: ['quality', 'sleep'],
      a: `rated nights with “${tag}” noted`, b: 'rated nights without it', labels: [`${tag} noted`, 'Not noted'],
      side: (h) => (present(h?.sleep_quality) ? (h.sleep_disturbances ?? []).includes(tag) : null),
    })

  if (waterGoal > 0)
    list.push({
      id: 'water', title: 'Water goal', after: true, outcomes: ['energy', 'quality'],
      a: 'days you reached your water goal', b: 'days you logged less water', labels: ['Goal reached', 'Below goal'],
      side: (h, d) => (d === today || !(h?.water_ml > 0) ? null : h.water_ml >= waterGoal),
    })
  if (stepsGoal > 0)
    list.push({
      id: 'steps', title: 'Steps goal', after: true, outcomes: ['mood', 'sleep', 'quality'],
      a: 'days you reached your steps goal', b: 'days below your steps goal', labels: ['Goal reached', 'Below goal'],
      side: (h, d) => {
        const steps = d === today ? 0 : stepsForDay(h ?? null, workouts, d)
        return steps > 0 ? steps >= stepsGoal : null
      },
    })

  const workoutDays = new Set(workouts.map((w) => w.workout_date))
  if (workoutDays.size)
    list.push({
      id: 'workout', title: 'Workouts', after: true, outcomes: ['sleep', 'quality', 'mood', 'energy'],
      a: 'days with a workout logged', b: 'days without one logged', labels: ['Workout day', 'No workout logged'],
      // Only days with some record of their own: an untouched day says nothing either way.
      side: (_h, d) => (d === today || !(workoutDays.has(d) || byDate.has(d)) ? null : workoutDays.has(d)),
    })
  return list
}

function sentence(outcome, factor, diff, nextNight) {
  const size = Math.abs(diff)
  const night = nextNight ? 'the night after ' : ''
  const both = `on ${night}${factor.a} than on ${night}${factor.b}.`
  if (outcome.kind === 'minutes') return `Sleep was ${fmtDuration(size)} ${diff > 0 ? 'longer' : 'shorter'} on average ${both}`
  return `${outcome.label} averaged ${round(size)} ${diff > 0 ? 'higher' : 'lower'} ${both}`
}

/**
 * Comparisons over the last `days`, the clearest first. `checked` counts the pairs that had enough days on both sides; `items` holds those whose
 * difference is big enough to mention.
 * @param {{ logs: any[], workouts?: any[] }} data
 * @param {{ today: string, days?: number, sleepGoal: number, waterGoal?: number, stepsGoal?: number }} ctx
 */
export function healthComparisons({ logs, workouts = [] }, { today, days = 90, sleepGoal, waterGoal = 0, stepsGoal = 0 }) {
  const from = addDays(today, 1 - days)
  const inRange = logs.filter((h) => h.log_date >= from && h.log_date <= today)
  const byDate = new Map(inRange.map((h) => [h.log_date, h]))
  const done = workouts.filter((w) => isWorkoutDone(w) && w.workout_date >= from && w.workout_date <= today)
  const dates = [...new Set([...byDate.keys(), ...done.map((w) => w.workout_date)])].sort()
  const found = []
  let checked = 0
  for (const factor of factors({ byDate, workouts: done, today, sleepGoal, waterGoal, stepsGoal, logs: inRange })) {
    for (const key of factor.outcomes) {
      const outcome = OUTCOMES[key]
      const nextNight = !!factor.after && NIGHT_OUTCOMES.has(key)
      const groups = { true: [], false: [] }
      for (const d of dates) {
        const side = factor.side(byDate.get(d), d)
        if (side == null) continue
        const value = outcome.pick(byDate.get(nextNight ? addDays(d, 1) : d))
        if (value != null) groups[side].push(value)
      }
      if (groups.true.length < MIN_GROUP_DAYS || groups.false.length < MIN_GROUP_DAYS) continue
      checked++
      const dp = outcome.kind === 'minutes' ? 0 : 1
      const a = round(mean(groups.true), dp)
      const b = round(mean(groups.false), dp)
      const diff = round(a - b, dp)
      const threshold = outcome.kind === 'minutes' ? MIN_SLEEP_DIFF_MINUTES : MIN_RATING_DIFF
      if (Math.abs(diff) < threshold) continue
      found.push({
        id: `${factor.id}:${key}`,
        title: `${factor.title} and ${outcome.label.toLowerCase()}${nextNight ? ' that night' : ''}`,
        kind: outcome.kind,
        a: { label: factor.labels[0], value: a, days: groups.true.length },
        b: { label: factor.labels[1], value: b, days: groups.false.length },
        diff,
        text: sentence(outcome, factor, diff, nextNight),
        strength: Math.abs(diff) / threshold,
      })
    }
  }
  found.sort((x, y) => y.strength - x.strength || Math.min(y.a.days, y.b.days) - Math.min(x.a.days, x.b.days) || compareText(x.id, y.id))
  return {
    items: found.slice(0, MAX_COMPARISONS),
    checked,
    noticeable: found.length,
    nights: inRange.filter((h) => sleptOf(h) != null).length,
    ratedDays: inRange.filter((h) => ['energy_level', 'mood', 'stress', 'sleep_quality'].some((k) => present(h[k]))).length,
  }
}

/** The goals the other functions need, read from the settings the same way every other health screen reads them. */
export const insightGoals = (settings) => ({
  sleepGoal: sleepGoalOf(settings),
  waterGoal: settings?.water_goal_ml ?? 0,
  stepsGoal: settings?.steps_goal ?? 0,
})

// ------------------------------------------------------------ weekly recap
/** `habit_prefs.health_recap`. Off until turned on; the day defaults to the first day of the person's week. */
export function healthRecapPrefs(settings) {
  const r = settings?.habit_prefs?.health_recap ?? {}
  const day = (v) => Number.isInteger(v) && v >= 0 && v <= 6
  return {
    on: r.on === true,
    weekday: day(r.weekday) ? r.weekday : day(settings?.week_starts_on) ? settings.week_starts_on : 1,
    time: typeof r.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? r.time : '09:00',
  }
}

/**
 * The weekly "your recap is ready" notification, in the shape of notificationSources. Raised only when the logs could be read (not locked) and have
 * at least MIN_CHANGE_DAYS nights in the week. The title and body carry no health figures: they can show on a lock screen.
 */
export function healthRecapCandidates({ healthLogs }, { nowMs, tz, user }) {
  const r = healthRecapPrefs(user)
  if (!r.on || !Array.isArray(healthLogs)) return []
  const today = dateStrInTz(nowMs, tz)
  if (weekday(today) !== r.weekday) return []
  const from = addDays(today, -6)
  if (healthLogs.filter((h) => h.log_date >= from && h.log_date <= today && sleptOf(h) != null).length < MIN_CHANGE_DAYS) return []
  return [
    {
      key: `src:health:recap:${today}`,
      kind: 'health',
      priority: 'normal',
      title: 'Your weekly health recap is ready',
      body: '',
      link: '/health?tab=insights',
      dueMs: zonedToMs(today, r.time, tz),
      expiresMs: zonedToMs(addDays(today, 1), '00:00', tz),
    },
  ]
}

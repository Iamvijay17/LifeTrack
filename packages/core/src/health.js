// Sleep & health presentation logic shared by web and mobile.
import { addDays, compareText, eachDay, fmtDay, fmtDuration, fmtMl, formatNumber, sleepDetailsToForm, sleepDetailsToPayload, sleepMinutesPatch } from '@lifetrack/utils'
import { sleepMinutes } from './sleep'

export const WATER_PRESETS = [150, 250, 500, 1000]
export const MAX_CUSTOM_WATER_ML = 5000
export const isValidCustomWater = (n) => Number.isFinite(n) && Math.floor(n) > 0 && Math.floor(n) <= MAX_CUSTOM_WATER_ML

/** Last 7 days (ending today) of sleep hours, water and steps for the charts. Missing values are null. */
export function healthWeek(logs, today) {
  return eachDay(addDays(today, -6), today).map((d) => {
    const h = logs.find((x) => x.log_date === d)
    return { d, label: fmtDay(d, 'EEE'), sleep: h?.sleep_minutes != null ? Math.round((h.sleep_minutes / 60) * 10) / 10 : null, minutes: h?.sleep_minutes ?? null, water: h?.water_ml || null, steps: h?.steps || null }
  })
}

/** Average sleep in minutes over the nights that were logged (null when none) and how many nights that was. */
export function averageSleep(week) {
  const nights = week.filter((w) => w.sleep != null)
  return { minutes: nights.length ? nights.reduce((a, b) => a + (b.minutes ?? b.sleep * 60), 0) / nights.length : null, nights: nights.length }
}

/** Body weight from the daily logs: first, latest, change since the first log, and the last `limit` points for the chart. */
export function weightSeries(logs, limit = 40) {
  const weights = logs.filter((h) => h.weight_kg != null).sort((a, b) => compareText(a.log_date, b.log_date))
  const first = weights[0] ?? null
  const latest = weights.at(-1) ?? null
  return {
    first,
    latest,
    change: weights.length > 1 ? Number(latest.weight_kg) - Number(first.weight_kg) : null,
    data: weights.slice(-limit).map((h) => ({ label: fmtDay(h.log_date, 'd MMM'), kg: Number(h.weight_kg) })),
  }
}

/** Percentage of a goal reached, or null when no goal is set (a missing goal is not "0%"). */
export const percentOfGoal = (value, goal) => (goal > 0 ? ((value ?? 0) / goal) * 100 : null)

/** Newest logs first. */
export const recentLogs = (logs, count = 14) => [...logs].sort((a, b) => compareText(b.log_date, a.log_date)).slice(0, count)

export function healthSummary(logs, today) {
  const week = healthWeek(logs, today)
  const sleep = averageSleep(week)
  const weight = weightSeries(logs, 30)
  return {
    week,
    nightsLogged: sleep.nights,
    avgSleepMinutes: sleep.minutes,
    todayLog: logs.find((h) => h.log_date === today) ?? null,
    latestWeight: weight.latest ? Number(weight.latest.weight_kg) : null,
    weightChange: weight.change,
    weightSeries: weight.data,
    history: recentLogs(logs),
  }
}

export const signedKg = (n) => `${n > 0 ? '+' : ''}${n.toFixed(1)} kg`
/** One-line summary of a day's log for the history list. */
export const historyLine = (h) =>
  [h.sleep_minutes != null && `Sleep ${fmtDuration(h.sleep_minutes)}`, h.water_ml > 0 && `Water ${fmtMl(h.water_ml)}`, h.steps > 0 && `${formatNumber(h.steps)} steps`, h.energy_level && `Energy ${h.energy_level}/5`, h.weight_kg != null && `${h.weight_kg} kg`].filter(Boolean).join('  ·  ')

// ---- the web's daily form <-> record (the phone's is in @lifetrack/schemas)
/** A stored health log (or null for a day with none) -> the daily-log form's text values. */
export const logToForm = (h) => ({
  bedtime: h?.bedtime?.slice(0, 5) ?? '',
  wake_time: h?.wake_time?.slice(0, 5) ?? '',
  water_ml: h ? String(h.water_ml ?? 0) : '',
  steps: h ? String(h.steps ?? 0) : '',
  energy_level: h?.energy_level ? String(h.energy_level) : '',
  weight_kg: h?.weight_kg != null ? String(h.weight_kg) : '',
  notes: h?.notes ?? '',
  ...sleepDetailsToForm(h),
})

/** The daily-log form values -> the columns to store. Sleep duration is derived from the times (see sleepMinutesPatch). `stored` is the day's saved log, if any. */
export function formToLog(v, stored) {
  const n = (s) => (s === '' ? null : Number(s))
  return {
    bedtime: v.bedtime || null,
    wake_time: v.wake_time || null,
    ...sleepMinutesPatch(v, stored, v.bedtime ? sleepMinutes(v.bedtime, v.wake_time) : null),
    water_ml: n(v.water_ml) ?? 0,
    steps: n(v.steps) ?? 0,
    energy_level: n(v.energy_level),
    weight_kg: n(v.weight_kg),
    notes: v.notes,
    ...sleepDetailsToPayload(v, stored),
  }
}

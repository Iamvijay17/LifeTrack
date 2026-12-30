// What the home screen widget shows, worked out from table rows. Pure: the numbers come from the same shared functions the screens use
// (@lifetrack/core), so the widget and the app cannot disagree. No Expo, no React Native.
import { DEFAULTS } from '@lifetrack/constants/schema'
import { todayAgenda } from '@lifetrack/core/agenda'
import { lifeScore } from '@lifetrack/core/lifeScore'
import { healthLogsWithDrinks, waterDay } from '@lifetrack/core/nutrition'
import { activeDates } from '@lifetrack/core/progress'
import { dailyScore } from '@lifetrack/core/score'
import { activeDayStreak, withPauses } from '@lifetrack/core/streaks'
import { dateStrInTz } from '@lifetrack/utils'
import { timeFor } from '../../lib/displayPrefs'
import type { RowOf } from '../../data/rows'
import type { Agenda } from '../../lib/coreTypes'
import type { Settings } from '../../hooks/useSettings'

/** The tables the widget is computed from. */
export const WIDGET_TABLES = [
  'user_settings', 'tasks', 'habits', 'habit_logs', 'habit_pauses', 'study_sessions', 'workouts', 'health_logs', 'water_logs', 'job_applications', 'interview_events',
] as const
export type WidgetTable = (typeof WIDGET_TABLES)[number]
export type WidgetRows = { [T in WidgetTable]: RowOf<T>[] }

/** What one tap on "+250 ml" adds. */
export const WATER_STEP_ML = 250
/** The Life Score's period: 7 days, what the web dashboard opens on. */
export const SCORE_DAYS = 7
/** Rows kept in a snapshot. More never fit on a home screen; the counts still cover everything. */
const MAX_ITEMS = 20

/** `time` as the account writes it (12 or 24 hours), ready to show. */
export interface WidgetItem { id: string; kind: 'task' | 'habit'; title: string; time: string | null; done: boolean }
export interface WidgetSnapshot {
  /** The day this is about, in the account's timezone. */
  today: string
  tz: string
  theme: 'light' | 'dark' | 'system'
  items: WidgetItem[]
  done: number
  total: number
  waterMl: number
  waterGoalMl: number
  /** Null when nothing was planned or logged in the period (never shown as 0). */
  score: number | null
  streak: number
}

export const settingsOf = (rows: RowOf<'user_settings'>[]): Settings => ({ ...DEFAULTS.user_settings, ...rows[0] })

export function buildSnapshot(rows: WidgetRows, nowMs: number): WidgetSnapshot {
  const settings = settingsOf(rows.user_settings)
  const tz: string = settings.timezone
  const today = dateStrInTz(nowMs, tz)
  const { tasks, habit_logs: habitLogs, study_sessions: sessions, workouts } = rows
  const habits = withPauses(rows.habits, rows.habit_pauses)
  // The drinks are the floor of the day's water: health_logs.water_ml alone can be lower than what was logged.
  const healthLogs: RowOf<'health_logs'>[] = healthLogsWithDrinks(rows.health_logs, rows.water_logs)
  const healthOn = (date: string) => healthLogs.find((h) => h.log_date === date) ?? null

  // Only tasks and habits: the other things on the agenda cannot be completed with a tap.
  const agenda: Agenda = todayAgenda({ tasks, habits, habitLogs }, { today, tz, weekStartsOn: settings.week_starts_on })
  const items: WidgetItem[] = [...agenda.timed, ...agenda.anytime, ...agenda.done]
    .map((i) => ({ id: i.refId, kind: i.kind as WidgetItem['kind'], title: String(i.title ?? ''), time: i.time ? timeFor(settings, i.time) : null, done: i.done }))
  const scoreFor = (date: string) => dailyScore({
    date, tasks, habits, habitLogs, sessions, workouts, health: healthOn(date), applications: rows.job_applications, interviews: rows.interview_events, settings, tz,
  })

  return {
    today,
    tz,
    theme: settings.theme === 'light' || settings.theme === 'dark' ? settings.theme : 'system',
    items: items.slice(0, MAX_ITEMS),
    done: agenda.doneCount,
    total: agenda.total,
    waterMl: waterDay(rows.water_logs, rows.health_logs.find((h) => h.log_date === today) ?? null, today).total,
    waterGoalMl: Number(settings.water_goal_ml) || 0,
    score: lifeScore(scoreFor, today, SCORE_DAYS).score,
    streak: activeDayStreak(activeDates({ habitLogs, tasks, sessions, workouts }, tz), today),
  }
}

export type WidgetAction =
  | { type: 'toggle'; kind: 'task' | 'habit'; id: string; done: boolean; date: string }
  | { type: 'water'; claim: string }

/** The snapshot as it will look once the tap is saved, shown while it is being saved. The score and streak wait for the real answer. */
export function applyAction(s: WidgetSnapshot, a: WidgetAction): WidgetSnapshot {
  if (a.type === 'water') return { ...s, waterMl: s.waterMl + WATER_STEP_ML }
  const at = s.items.findIndex((i) => i.kind === a.kind && i.id === a.id)
  if (at < 0 || s.items[at].done === a.done) return s
  return { ...s, items: s.items.map((i, n) => (n === at ? { ...i, done: a.done } : i)), done: s.done + (a.done ? 1 : -1) }
}

/** A tap comes back from Android as loose data: anything that is not exactly one of our actions is refused. */
export function parseAction(name: string | undefined, data: Record<string, unknown> | undefined): WidgetAction | null {
  if (name === 'ADD_WATER' && typeof data?.claim === 'string') return { type: 'water', claim: data.claim }
  if (name !== 'TOGGLE') return null
  const { kind, id, done, date } = data ?? {}
  if ((kind !== 'task' && kind !== 'habit') || typeof id !== 'string' || typeof done !== 'boolean' || typeof date !== 'string') return null
  return { type: 'toggle', kind, id, done, date }
}

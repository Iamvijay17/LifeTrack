import type { Cols } from '../../data/rows'
import type { Settings } from '../../hooks/useSettings'

export type QuickType = 'water' | 'mood' | 'sleep'
/** One quick-log reminder, as normalizeQuickLog() in @lifetrack/core/quickLog leaves it. */
export interface QuickItem {
  id: string
  type: QuickType
  on: boolean
  question: string
  /** The answer buttons: ml, a mood from 1 to 5, or hours. */
  values: number[]
  /** Water: offer the amounts logged most instead. */
  auto: boolean
  skip: boolean
  schedule: { mode: 'every' | 'times'; every: number; from: string; to: string; times: string[] }
  days: number[]
}
/** What the reminders are planned from. */
export interface QuickInput {
  user: Pick<Settings, 'timezone' | 'water_goal_ml' | 'habit_prefs'> & Partial<Pick<Settings, 'notification_prefs' | 'notification_settings'>>
  /** today's state, so a question already answered today is not asked again */
  context: { waterMl: number; healthLog: Cols<'health_logs', 'mood' | 'sleep_minutes'> | null }
  /** the water_logs rows, used for "your usual amounts" */
  waterLogs: Cols<'water_logs', 'log_date' | 'amount_ml'>[]
  /** Water is behind a lock: the message after a tap, which whoever holds the phone can read, does not say how much it was all day. */
  hideTotal?: boolean
}

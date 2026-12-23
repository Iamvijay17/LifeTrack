import { useMemo } from 'react'
import { mergeSettings, needsCurrentSettings } from '@lifetrack/core/offlineSync'
import { DEFAULTS } from '@lifetrack/constants/schema'
import { store } from '../data/client'
import { useTable } from '../data/useTable'

export interface Settings { timezone: string; currency: string; week_starts_on: 0 | 1; daily_study_target_minutes: number; water_goal_ml: number; steps_goal: number; monthly_budget_paise: number; [k: string]: any }

let tail: Promise<unknown> = Promise.resolve()
/**
 * Save a change to the account's settings. `shown` is what the person was looking at when they made it. Many settings share one JSON column that is written
 * whole, so only what they changed is laid over the row as the account has it at that moment, one save at a time: quick changes, and changes made on
 * another device, all survive. `unsure`: it was made on the copy saved on this phone, or on the defaults because nothing has arrived yet. If the
 * account's settings cannot be read, nothing is saved and the person is told.
 */
export function saveSettings(patch: Record<string, unknown>, shown: Record<string, unknown>, unsure = false) {
  const run = tail.then(async () => {
    if (unsure || needsCurrentSettings(patch)) {
      await store.refetch('user_settings')
      patch = mergeSettings(patch, shown, { ...DEFAULTS.user_settings, ...store.peek('user_settings')[0] })
    }
    return store.upsert('user_settings', patch, { onConflict: 'user_id' })
  })
  tail = run.catch(() => {})
  return run
}

/** The user's settings merged over defaults (a brand-new account may not have loaded its row yet). */
export function useSettings() {
  const { rows, loading, error, unconfirmed } = useTable<{ id: string }>('user_settings')
  const settings = useMemo(() => ({ ...DEFAULTS.user_settings, ...(rows[0] ?? {}) }) as Settings, [rows])
  /** `shown`: what the change was made on, when that is older than what is on screen now (a form that was already open). */
  const save = (patch: Record<string, unknown>, shown: Record<string, unknown> = settings) => saveSettings(patch, shown, unconfirmed || !rows[0])
  /**
   * `row` is null until the server has answered with the account's settings (use it before acting on timezone-dependent data). `settings` may come from the
   * copy saved on this phone before that.
   */
  return { settings, row: unconfirmed ? null : ((rows[0] as { id: string } | undefined) ?? null), loading, error, save }
}

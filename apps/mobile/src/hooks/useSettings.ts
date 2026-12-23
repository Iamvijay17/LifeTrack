import { useMemo } from 'react'
import { DEFAULTS } from '@lifetrack/constants/schema'
import { store } from '../data/client'
import { rebase } from '../data/savedCopy'
import { useTable } from '../data/useTable'

export interface Settings { timezone: string; currency: string; week_starts_on: 0 | 1; daily_study_target_minutes: number; water_goal_ml: number; steps_goal: number; monthly_budget_paise: number; [k: string]: any }

/** The user's settings merged over defaults (a brand-new account may not have loaded its row yet). */
export function useSettings() {
  const { rows, loading, error, unconfirmed } = useTable<{ id: string }>('user_settings')
  const settings = useMemo(() => ({ ...DEFAULTS.user_settings, ...(rows[0] ?? {}) }) as Settings, [rows])
  const save = async (patch: Record<string, unknown>) => {
    if (unconfirmed || !rows[0]) {
      // The change was made on the copy saved on this phone, or on the defaults because nothing has arrived yet: put it on top of what the account
      // says now, not over it. If the account's settings cannot be read, nothing is saved and the person is told.
      await store.load('user_settings')
      patch = rebase(patch, settings, { ...DEFAULTS.user_settings, ...store.peek('user_settings')[0] })
    }
    return store.upsert('user_settings', patch, { onConflict: 'user_id' })
  }
  /**
   * `row` is null until the server has answered with the account's settings (use it before acting on timezone-dependent data). `settings` may come from the
   * copy saved on this phone before that.
   */
  return { settings, row: unconfirmed ? null : ((rows[0] as { id: string } | undefined) ?? null), loading, error, save }
}

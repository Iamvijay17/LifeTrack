import { useMemo } from 'react'
import { useTable } from './store'
import { saveSettings } from './settingsSave'
import { DEFAULTS } from '@lifetrack/constants/schema'

export function useSettings() {
  const { rows, loading, error } = useTable('user_settings')
  const settings = useMemo(() => ({ ...DEFAULTS.user_settings, ...(rows[0] ?? {}) }), [rows])
  /** `shown`: what the change was made on, when that is older than what is on screen now (a form that was already open). */
  const save = (patch, shown = settings) => saveSettings(patch, shown)
  return { settings, row: rows[0] ?? null, loading, error, save }
}

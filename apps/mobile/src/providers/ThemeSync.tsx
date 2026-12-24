import { useEffect } from 'react'
import { useSettings } from '../hooks/useSettings'
import { applyDisplayPrefs, displayPrefsOf } from '../lib/displayPrefs'
import { setMotionPreference } from '../ui/motion'
import { useTheme, type ThemePreference } from './ThemeProvider'

/** Applies the theme (dark / light / system), the reduce-motion choice and the date and time format saved on the account, so they match every other device. */
export function ThemeSync() {
  const { settings } = useSettings()
  const { setPreference } = useTheme()
  useEffect(() => { setPreference((['dark', 'light', 'system'].includes(settings.theme) ? settings.theme : 'system') as ThemePreference) }, [settings.theme, setPreference])
  const reduce = settings.appearance_prefs?.motion === 'reduced'
  useEffect(() => { setMotionPreference(reduce) }, [reduce])
  const { date, time } = displayPrefsOf(settings)
  useEffect(() => { applyDisplayPrefs({ date, time }) }, [date, time])
  return null
}

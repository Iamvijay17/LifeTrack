import { useCallback, useMemo } from 'react'
import { calendarPrefs } from '@lifetrack/core/calendarView'
import { useSettings } from '@/hooks/useSettings'
import { useIsDesktop } from '@/hooks/useMediaQuery'

/** The user's calendar settings (stored in user_settings.calendar_prefs) with defaults, plus the week start they already chose for the whole app. */
export function useCalendarPrefs() {
  const { settings, save } = useSettings()
  const desktop = useIsDesktop()
  const stored = settings.calendar_prefs
  const prefs = useMemo(
    () => ({
      ...calendarPrefs({ calendar_prefs: stored, week_starts_on: settings.week_starts_on, timezone: settings.timezone }),
      view: stored?.default_view || (desktop ? 'week' : 'day'),
    }),
    [stored, settings.week_starts_on, settings.timezone, desktop],
  )
  const update = useCallback(
    ({ week_starts_on, ...rest }) =>
      save({ calendar_prefs: { ...stored, ...rest }, ...(week_starts_on !== undefined ? { week_starts_on } : {}) }),
    [save, stored],
  )
  return { prefs, update }
}

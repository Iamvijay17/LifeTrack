import { useCallback, useMemo } from 'react'
import { calendarPrefs } from '@lifetrack/core/calendarView'
import { setAppearance, useAppearance } from '@/hooks/useAppearance'
import { useSettings } from '@/hooks/useSettings'
import { useIsDesktop } from '@/hooks/useMediaQuery'

/** The user's calendar settings (stored in user_settings.calendar_prefs) with defaults, plus the clock and the week start they chose for the whole app. */
export function useCalendarPrefs() {
  const { settings, save } = useSettings()
  const { time_format } = useAppearance()
  const desktop = useIsDesktop()
  const stored = settings.calendar_prefs
  const prefs = useMemo(
    () => ({
      ...calendarPrefs({
        calendar_prefs: stored,
        appearance_prefs: { time_format },
        week_starts_on: settings.week_starts_on,
        timezone: settings.timezone,
      }),
      view: stored?.default_view || (desktop ? 'week' : 'day'),
    }),
    [stored, time_format, settings.week_starts_on, settings.timezone, desktop],
  )
  const update = useCallback(
    ({ week_starts_on, time_format, ...rest }) => {
      if (time_format) setAppearance({ time_format })
      return save({ calendar_prefs: { ...stored, ...rest }, ...(week_starts_on !== undefined ? { week_starts_on } : {}) })
    },
    [save, stored],
  )
  return { prefs, update }
}

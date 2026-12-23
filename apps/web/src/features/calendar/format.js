// Labels and ranges are shared with the mobile app; only the sizes and the view switcher are web's own.
export * from '@lifetrack/core/calendarView'

export const HOUR_PX = 56
export const MIN_BLOCK_PX = 22
export const VIEWS = [
  { value: 'day', label: 'Day', key: 'd' },
  { value: 'week', label: 'Week', key: 'w' },
  { value: 'month', label: 'Month', key: 'm' },
  { value: 'agenda', label: 'Agenda', key: 'a' },
]

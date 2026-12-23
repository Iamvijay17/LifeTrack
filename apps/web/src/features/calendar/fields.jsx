import { forwardRef } from 'react'
import { Bell, X } from 'lucide-react'
import { ALERT_CHOICES, alertLabel } from '@/domain/calendar'
import { Field, Select } from '@/components/ui/form'
import { fmtClock, minutesToTime, timeToMinutes } from '@/lib/dates'

// Form fields shared by the calendar's item dialog and the planner's task dialog, so a task is edited the same way in both places.

function timeOptions(prefs, current) {
  const list = []
  for (let m = 0; m < 1440; m += 15) list.push([minutesToTime(m), fmtClock(m, prefs.time_format === '12h')])
  if (/^\d{2}:\d{2}$/.test(current ?? '') && !list.some(([v]) => v === current))
    list.push([current, fmtClock(timeToMinutes(current), prefs.time_format === '12h')])
  return list.sort(([a], [b]) => a.localeCompare(b))
}
/** A time chooser in 15-minute steps, shown in the user's 12- or 24-hour format. A forwardRef, so react-hook-form's register() can reach the field. */
export const TimeSelect = forwardRef(function TimeSelect({ prefs, current, ...props }, ref) {
  return (
    <Select ref={ref} {...props}>
      {timeOptions(prefs, current).map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </Select>
  )
})

export function AlertsField({ value, onChange, error }) {
  const free = ALERT_CHOICES.filter((c) => !value.includes(c.value))
  return (
    <Field
      label="Alerts"
      error={error}
      hint="They arrive in your notifications, and on a phone with the LifeTrack app even when it is closed."
    >
      <div className="space-y-2">
        {value.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {value.map((m) => (
              <li key={m} className="flex items-center gap-1 rounded-full border border-border bg-muted/40 py-1 pl-2.5 pr-1 text-xs">
                <Bell className="h-3 w-3 text-muted-foreground" aria-hidden />
                {alertLabel(m)}
                <button
                  type="button"
                  aria-label={`Remove alert: ${alertLabel(m)}`}
                  onClick={() => onChange(value.filter((x) => x !== m))}
                  className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {free.length > 0 && value.length < 5 && (
          <Select
            aria-label="Add an alert"
            value=""
            onChange={(e) => e.target.value !== '' && onChange([...value, Number(e.target.value)])}
          >
            <option value="">{value.length ? 'Add another alert…' : 'Add an alert…'}</option>
            {free.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        )}
      </div>
    </Field>
  )
}

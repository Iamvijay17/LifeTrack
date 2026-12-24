import { useState } from 'react'
import { Link } from 'react-router-dom'
import { WATER_INTERVALS, healthReminders, healthRemindersProblem } from '@lifetrack/core/healthWellness'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select, Switch } from '@/components/ui/form'
import { useAction } from '@/hooks/useAction'
import { useSettings } from '@/hooks/useSettings'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const SIMPLE = [
  ['winddown', 'Wind down', 'A reminder to start winding down.'],
  ['bedtime', 'Bedtime', 'When you want to be in bed.'],
  ['morning', 'Morning sleep log', 'Skipped once last night is logged.'],
]

/** Health reminders. All off until switched on; quiet hours and the Health notification switch live in the notification settings. */
export function RemindersTab() {
  const { settings, save } = useSettings()
  const [draft, setDraft] = useState(null)
  const r = draft ?? healthReminders(settings)
  const [before, setBefore] = useState(null) // what the draft started from: only what differs from it is saved
  const set = (name, patch) => {
    if (!draft) setBefore(r)
    setDraft({ ...r, [name]: { ...r[name], ...patch } })
  }
  const [submit, saving] = useAction(
    async () => {
      const problem = healthRemindersProblem(r)
      if (problem) throw new Error(problem)
      await save(
        { habit_prefs: { ...settings.habit_prefs, health_reminders: r } },
        { ...settings, habit_prefs: { ...settings.habit_prefs, health_reminders: before ?? r } },
      )
      setBefore(r)
      setDraft((d) => (d === r ? null : d)) // a change made meanwhile stays, to be saved next
    },
    { success: 'Reminders saved' },
  )
  const time = (name, key, label) => (
    <Field label={label}>
      <Input type="time" value={r[name][key]} onChange={(e) => e.target.value && set(name, { [key]: e.target.value })} />
    </Field>
  )
  const row = (name, title, hint, children) => (
    <div key={name} className="space-y-3 border-t border-border py-3 first:border-0 first:pt-0">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        <Switch label={`${title} reminder`} checked={r[name].on} onChange={(on) => set(name, { on })} />
      </div>
      {r[name].on && <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{children}</div>}
    </div>
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle>Health reminders</CardTitle>
      </CardHeader>
      <CardContent>
        {row(
          'water',
          'Water',
          'Repeats through your active hours until you reach the water goal.',
          <>
            {time('water', 'from', 'From')}
            {time('water', 'to', 'Until')}
            <Field label="Every">
              <Select value={String(r.water.every)} onChange={(e) => set('water', { every: Number(e.target.value) })}>
                {WATER_INTERVALS.map((m) => (
                  <option key={m} value={String(m)}>
                    {m} minutes
                  </option>
                ))}
              </Select>
            </Field>
          </>,
        )}
        {SIMPLE.map(([name, title, hint]) => row(name, title, hint, time(name, 'time', 'Time')))}
        {row(
          'weighin',
          'Weekly weigh-in',
          'Skipped if that day already has a weight.',
          <>
            <Field label="Day">
              <Select value={String(r.weighin.weekday)} onChange={(e) => set('weighin', { weekday: Number(e.target.value) })}>
                {WEEKDAYS.map((d, i) => (
                  <option key={d} value={String(i)}>
                    {d}
                  </option>
                ))}
              </Select>
            </Field>
            {time('weighin', 'time', 'Time')}
          </>,
        )}
        <p className="border-t border-border py-3 text-xs text-muted-foreground">
          Reminders arrive in LifeTrack’s notifications while it is open on a device. A phone with push turned on also gets them while it is
          closed. Quiet hours and device alerts are set in{' '}
          <Link to="/notifications" className="font-medium underline underline-offset-2">
            Notifications
          </Link>
          .
        </p>
        <div className="flex justify-end">
          <Button onClick={submit} loading={saving} disabled={!draft}>
            Save reminders
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  INSIGHT_NOTE,
  INSIGHT_WINDOWS,
  MIN_GROUP_DAYS,
  RECAP_PERIODS,
  formatRecapChange,
  formatRecapValue,
  healthComparisons,
  healthNotices,
  healthRecap,
  healthRecapPrefs,
  insightGoals,
} from '@lifetrack/core/healthInsights'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Select, Switch } from '@/components/ui/form'
import { Segmented } from '@/components/ui/misc'
import { useAction } from '@/hooks/useAction'
import { useSettings } from '@/hooks/useSettings'
import { fmtDay } from '@/lib/dates'
import { cn } from '@/lib/utils'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function Recap({ logs, workouts, today, goals }) {
  const [days, setDays] = useState('7')
  const recap = useMemo(
    () => healthRecap({ logs, workouts }, { today, days: Number(days), sleepGoal: goals.sleepGoal }),
    [logs, workouts, today, days, goals.sleepGoal],
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle>Health recap</CardTitle>
        <Segmented aria-label="Recap period" value={days} onChange={setDays} options={RECAP_PERIODS} />
      </CardHeader>
      <CardContent>
        <p className="mb-3 text-xs text-muted-foreground">
          {fmtDay(recap.from, 'd MMM')} – {fmtDay(recap.to, 'd MMM')}, beside {fmtDay(recap.prevFrom, 'd MMM')} –{' '}
          {fmtDay(recap.prevTo, 'd MMM')}. Water and steps leave out today, which is still going.
        </p>
        {!recap.any ? (
          <p className="text-sm text-muted-foreground">Nothing was logged in this period.</p>
        ) : (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm lg:grid-cols-4">
            {recap.rows.map((row) => (
              <div key={row.key}>
                <dt className="text-xs text-muted-foreground">{row.label}</dt>
                <dd className={cn('font-medium tabular-nums', row.value == null && 'font-normal text-muted-foreground')}>
                  {formatRecapValue(row.kind, row.value, row.days)}
                </dd>
                {row.value != null && (
                  <dd className="text-xs text-muted-foreground">
                    {formatRecapChange(row) ?? `${row.days} day${row.days === 1 ? '' : 's'} logged`}
                  </dd>
                )}
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  )
}

function Notices({ logs, today, goals }) {
  const notices = useMemo(() => healthNotices({ logs }, { today, ...goals }), [logs, today, goals])
  return (
    <Card>
      <CardHeader>
        <CardTitle>Worth noticing this week</CardTitle>
      </CardHeader>
      <CardContent>
        {!notices.length ? (
          <p className="text-sm text-muted-foreground">Nothing stands out from what was logged.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {notices.map((n) => (
              <li
                key={n.key}
                className={cn('rounded-lg border px-3 py-2', n.tone === 'good' ? 'border-mod/40 bg-mod/10' : 'border-border')}
              >
                {n.text}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}

function Comparisons({ logs, workouts, today, goals }) {
  const [days, setDays] = useState('90')
  const result = useMemo(
    () => healthComparisons({ logs, workouts }, { today, days: Number(days), ...goals }),
    [logs, workouts, today, days, goals],
  )
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>What happened together</CardTitle>
        <Segmented aria-label="Comparison window" value={days} onChange={setDays} options={INSIGHT_WINDOWS} />
      </CardHeader>
      <CardContent>
        {!result.checked ? (
          <p className="text-sm text-muted-foreground">
            Not available yet: a comparison needs at least {MIN_GROUP_DAYS} days on each side. So far {result.nights} night
            {result.nights === 1 ? '' : 's'} with sleep and {result.ratedDays} rated day{result.ratedDays === 1 ? '' : 's'} in this window.
          </p>
        ) : !result.items.length ? (
          <p className="text-sm text-muted-foreground">
            {result.checked} comparison{result.checked === 1 ? ' had' : 's had'} enough days, and none showed a clear difference.
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {result.items.map((item) => (
              <li key={item.id} className="rounded-lg border border-border p-3">
                <p className="text-sm font-medium">{item.title}</p>
                <p className="mt-1 text-xs text-muted-foreground">{item.text}</p>
                <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
                  {[item.a, item.b].map((side) => (
                    <div key={side.label}>
                      <dt className="text-xs text-muted-foreground">{side.label}</dt>
                      <dd className="font-medium tabular-nums">{formatRecapValue(item.kind, side.value)}</dd>
                      <dd className="text-xs text-muted-foreground">{side.days} days</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted-foreground">{INSIGHT_NOTE}</p>
      </CardContent>
    </Card>
  )
}

function RecapReminder() {
  const { settings, save } = useSettings()
  const [draft, setDraft] = useState(null)
  const prefs = draft ?? healthRecapPrefs(settings)
  const [before, setBefore] = useState(null) // what the draft started from: only what differs from it is saved
  const set = (patch) => {
    if (!draft) setBefore(prefs)
    setDraft({ ...prefs, ...patch })
  }
  const [submit, saving] = useAction(
    async () => {
      await save(
        { habit_prefs: { ...settings.habit_prefs, health_recap: prefs } },
        { ...settings, habit_prefs: { ...settings.habit_prefs, health_recap: before ?? prefs } },
      )
      setBefore(prefs)
      setDraft((d) => (d === prefs ? null : d)) // a change made meanwhile stays, to be saved next
    },
    { success: 'Recap reminder saved' },
  )
  return (
    <Card className="lg:col-span-2">
      <CardContent className="space-y-3 pt-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Weekly recap reminder</p>
            <p className="text-xs text-muted-foreground">
              One notification a week, when at least three nights were logged. It shows no health figures. Quiet hours and the Health switch
              are in{' '}
              <Link to="/notifications" className="font-medium underline underline-offset-2">
                Notifications
              </Link>
              .
            </p>
          </div>
          <Switch label="Weekly recap reminder" checked={prefs.on} onChange={(on) => set({ on })} />
        </div>
        {prefs.on && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Day">
              <Select value={String(prefs.weekday)} onChange={(e) => set({ weekday: Number(e.target.value) })}>
                {WEEKDAYS.map((d, i) => (
                  <option key={d} value={String(i)}>
                    {d}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Time">
              <Input type="time" value={prefs.time} onChange={(e) => e.target.value && set({ time: e.target.value })} />
            </Field>
          </div>
        )}
        <div className="flex justify-end">
          <Button onClick={submit} loading={saving} disabled={!draft}>
            Save reminder
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

/** The recap, this week's observations, comparisons between the person's own days, and the weekly reminder. */
export function InsightsTab({ logs, workouts, today, settings }) {
  const { sleepGoal, waterGoal, stepsGoal } = insightGoals(settings)
  const goals = useMemo(() => ({ sleepGoal, waterGoal, stepsGoal }), [sleepGoal, waterGoal, stepsGoal])
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Recap logs={logs} workouts={workouts} today={today} goals={goals} />
      <Notices logs={logs} today={today} goals={goals} />
      <Comparisons logs={logs} workouts={workouts} today={today} goals={goals} />
      <RecapReminder />
    </div>
  )
}

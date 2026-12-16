import { useEffect, useRef, useState } from 'react'
import { Line, LineChart } from 'recharts'
import {
  CALENDAR_MEASURES,
  MOOD_TAGS,
  WELLNESS_FIELDS,
  energyConsistency,
  healthCalendar,
  keepTouched,
  moodBySleep,
  wellnessPayload,
  wellnessSeries,
  wellnessToForm,
} from '@lifetrack/core/healthWellness'
import { useTable } from '@/hooks/store'
import { Chart, C, PALETTE, tooltip, xAxis, yAxis, seriesSummary } from '@/components/shared/charts'
import { DateNav } from '@/components/shared/DateNav'
import { Heatmap } from '@/components/shared/Heatmap'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Textarea } from '@/components/ui/form'
import { Segmented } from '@/components/ui/misc'
import { useAction } from '@/hooks/useAction'
import { saveHealth } from '@/services/api'
import { fmtDay } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { RatingButtons } from './RatingButtons'
import { Facts } from './common'

function CheckIn({ logs, today, day, onDay }) {
  const log = logs.find((h) => h.log_date === day)
  const [form, setForm] = useState(() => wellnessToForm(log))
  const [dirty, setDirty] = useState(false)
  const baseline = useRef(form)
  const shownDay = useRef(day)
  useEffect(() => {
    const next = wellnessToForm(log)
    const before = baseline.current
    const switched = shownDay.current !== day
    baseline.current = next
    shownDay.current = day
    // A different day replaces the form; a change to this one (water added, another device) keeps what has been picked and not saved.
    setForm((f) => (switched ? next : keepTouched(f, before, next)))
    if (switched) setDirty(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, log?.updated_at])
  const set = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }))
    setDirty(true)
  }
  const [save, saving] = useAction(
    async () => {
      await saveHealth(day, wellnessPayload(form, log))
      if (shownDay.current === day) baseline.current = form
      setDirty(false)
    },
    { success: 'Check-in saved' },
  )
  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>Daily check-in</CardTitle>
        <DateNav date={day} onChange={onDay} today={today} />
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          {WELLNESS_FIELDS.map((f) => (
            <RatingButtons key={f.key} label={f.label} hint={f.hint} value={form[f.key]} onChange={(v) => set(f.key, v)} />
          ))}
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">Tags</p>
            <div role="group" aria-label="Mood tags" className="flex flex-wrap gap-1.5">
              {MOOD_TAGS.map((t) => {
                const on = form.mood_tags.includes(t)
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set('mood_tags', on ? form.mood_tags.filter((x) => x !== t) : [...form.mood_tags, t])}
                    className={cn(
                      'lt-press min-h-9 rounded-full border px-3 text-xs',
                      on ? 'border-mod bg-mod/15 text-mod-text' : 'border-border text-muted-foreground hover:bg-muted/60',
                    )}
                  >
                    {t}
                  </button>
                )
              })}
            </div>
          </div>
          <Field label="Notes" hint="The same notes as the day’s health log.">
            <Textarea rows={3} maxLength={1000} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" loading={saving} disabled={!dirty}>
              Save check-in
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

/** Mood, energy, stress, motivation and wellbeing: a quick check-in, trends, comparisons and a calendar. */
export function WellnessTab({ logs, today, settings }) {
  const [day, setDay] = useState(null)
  const [by, setBy] = useState('week')
  const [measure, setMeasure] = useState('mood')
  const { rows: sessions } = useTable('sleep_sessions')
  const series = wellnessSeries(logs, { today, by, periods: 12, weekStartsOn: settings.week_starts_on })
  const consistency = energyConsistency(logs, { today })
  const bySleep = moodBySleep(logs)
  const calendar = healthCalendar(logs, sessions, measure, settings)
  const colour = (i) => (i === 0 ? C.mod : PALETTE[i])
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
      <CheckIn logs={logs} today={today} day={day ?? today} onDay={setDay} />
      <div className="space-y-4 lg:col-span-3">
        <Card>
          <CardHeader>
            <CardTitle>Trends (1–5)</CardTitle>
            <Segmented
              aria-label="Trend period"
              value={by}
              onChange={setBy}
              options={[
                { value: 'week', label: 'Weekly' },
                { value: 'month', label: 'Monthly' },
              ]}
            />
          </CardHeader>
          <CardContent className="space-y-3">
            {WELLNESS_FIELDS.map((f, i) => (
              <div key={f.key}>
                <p className="text-xs font-medium text-muted-foreground">{f.label}</p>
                <Chart
                  height={90}
                  empty={series.every((r) => r[f.key] == null)}
                  emptyText={`No ${f.label.toLowerCase()} ratings yet.`}
                  summary={seriesSummary(f.label, series, f.key)}
                >
                  <LineChart data={series}>
                    {xAxis({ dataKey: 'label', minTickGap: 16 })}
                    {yAxis({ domain: [1, 5], ticks: [1, 3, 5] })}
                    {tooltip({ formatter: (v) => [`${v} / 5`, f.label] })}
                    <Line type="monotone" dataKey={f.key} stroke={colour(i)} strokeWidth={2} dot={{ r: 2.5 }} connectNulls />
                  </LineChart>
                </Chart>
              </div>
            ))}
            <Facts
              className="grid-cols-2 border-t border-border pt-3"
              items={[
                ['Energy, last 30 days', consistency.average == null ? null : `${consistency.average} / 5`],
                ['Energy consistency', consistency.label ?? `${consistency.days} of 5 rated days`],
              ]}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Mood and energy by sleep length</CardTitle>
          </CardHeader>
          <CardContent>
            {!bySleep.enough ? (
              <p className="text-sm text-muted-foreground">
                Needs five days with both sleep and a mood or energy rating ({bySleep.days} so far).
              </p>
            ) : (
              <>
                <table className="w-full text-left text-sm tabular-nums">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1 font-medium">Sleep</th>
                      <th className="font-medium">Days</th>
                      <th className="font-medium">Avg mood</th>
                      <th className="font-medium">Avg energy</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bySleep.bands.map((b) => (
                      <tr key={b.label}>
                        <th scope="row" className="py-1 font-normal">
                          {b.label}
                        </th>
                        <td>{b.days}</td>
                        <td>{b.mood ?? '—'}</td>
                        <td>{b.energy ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-xs text-muted-foreground">These show what happened together, not what caused what.</p>
              </>
            )}
          </CardContent>
        </Card>
      </div>
      <Card className="lg:col-span-5">
        <CardHeader>
          <CardTitle>Health calendar</CardTitle>
          <Segmented aria-label="Calendar shows" value={measure} onChange={setMeasure} options={CALENDAR_MEASURES} />
        </CardHeader>
        <CardContent>
          <Heatmap
            levels={calendar.levels}
            titles={calendar.titles}
            today={today}
            weekStartsOn={settings.week_starts_on}
            onSelect={(d) => {
              setDay(d)
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
            selected={day ?? today}
          />
          <p className="mt-2 text-xs text-muted-foreground">
            {fmtDay(day ?? today, 'd MMM')}: {calendar.titles.get(day ?? today) ?? 'nothing logged'}
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

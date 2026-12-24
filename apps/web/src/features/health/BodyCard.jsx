import { useEffect, useState } from 'react'
import { Target } from 'lucide-react'
import { BMI_NOTE, bmiOf, bodyPrefsOf, bodyPrefsPatch, targetProgress, weightTrend } from '@lifetrack/core/healthTracking'
import { FormDialog } from '@/components/shared/FormDialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input } from '@/components/ui/form'
import { Progress } from '@/components/ui/misc'
import { useAction } from '@/hooks/useAction'
import { useSettings } from '@/hooks/useSettings'
import { fmtDay } from '@/lib/dates'
import { plural } from '@/lib/format'

const toForm = (p) => ({
  height_cm: p.heightCm ?? '',
  target_weight_kg: p.targetKg ?? '',
  target_date: p.targetDate ?? '',
})
const signed = (n) => `${n > 0 ? '+' : ''}${n.toFixed(1)} kg`

function BodyDialog({ open, onOpenChange, latestKg }) {
  const { settings, save } = useSettings()
  const [from, setFrom] = useState(settings) // what the form was filled with: only what differs from it is saved
  const [form, setForm] = useState(() => toForm(bodyPrefsOf(settings)))
  const [problem, setProblem] = useState('')
  useEffect(() => {
    if (open) {
      setFrom(settings)
      setForm(toForm(bodyPrefsOf(settings)))
      setProblem('')
    }
    // Only on opening: a sync from another device must not overwrite what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const [submit, saving] = useAction(
    async (habit_prefs) => {
      await save({ habit_prefs }, from)
      onOpenChange(false)
    },
    { success: 'Body goals saved' },
  )
  const field = (key) => ({ value: form[key], onChange: (e) => setForm((f) => ({ ...f, [key]: e.target.value })) })
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Height and weight target"
      description="All optional. Leave a field empty to clear it."
      pending={saving}
      onSubmit={(e) => {
        e.preventDefault()
        try {
          setProblem('')
          submit(bodyPrefsPatch(from, form, latestKg))
        } catch (err) {
          setProblem(err.message)
        }
      }}
    >
      <Field label="Height (cm)">
        <Input type="number" inputMode="decimal" step="0.1" {...field('height_cm')} />
      </Field>
      <Field label="Target weight (kg)" hint="Progress is measured from your latest weight at the time you set the target.">
        <Input type="number" inputMode="decimal" step="0.1" {...field('target_weight_kg')} />
      </Field>
      <Field label="Target date">
        <Input type="date" {...field('target_date')} />
      </Field>
      {problem && (
        <p role="alert" className="text-xs text-danger">
          {problem}
        </p>
      )}
    </FormDialog>
  )
}

/** Weight averages, BMI and progress to a target. One day's reading is noise, so the numbers shown are averages. */
export function BodyCard({ logs, latestKg, today }) {
  const { settings } = useSettings()
  const [editing, setEditing] = useState(false)
  const prefs = bodyPrefsOf(settings)
  const trend = weightTrend(logs, today, { days: 30, weekStartsOn: settings.week_starts_on })
  const bmi = bmiOf(latestKg, prefs.heightCm)
  const goal = targetProgress(logs, prefs, today)
  const facts = [
    ['7-day average', trend.weekAverage == null ? '—' : `${trend.weekAverage.toFixed(1)} kg`],
    ['This month', trend.monthAverage == null ? '—' : `${trend.monthAverage.toFixed(1)} kg`],
    ['Change in 30 days', trend.change == null ? '—' : signed(trend.change)],
    ['BMI', bmi ? `${bmi.value} · ${bmi.category}` : '—'],
  ]
  return (
    <Card data-testid="body-card">
      <CardHeader>
        <CardTitle>Body and weight goal</CardTitle>
        <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
          <Target className="h-4 w-4" />
          {prefs.heightCm || prefs.targetKg ? 'Edit' : 'Set height and target'}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm lg:grid-cols-4">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="font-medium tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
        {goal && (
          <div className="space-y-1.5 border-t border-border pt-3">
            <p className="flex flex-wrap justify-between gap-2 text-sm">
              <span className="font-medium">Target {goal.target} kg</span>
              <span className="text-muted-foreground">
                {goal.reached ? 'Reached' : `${goal.remaining} kg to go`}
                {prefs.targetDate &&
                  ` · ${goal.daysLeft >= 0 ? `${plural(goal.daysLeft, 'day')} left` : `${fmtDay(prefs.targetDate, 'd MMM yyyy')} has passed`}`}
              </span>
            </p>
            {goal.percent != null && (
              <Progress value={goal.percent} tone={goal.reached ? 'success' : 'primary'} label="Weight target progress" />
            )}
            <p className="text-xs text-muted-foreground">
              {goal.percent != null && `${goal.percent}% of the way from ${goal.start} kg. `}Based on your latest weigh-in; daily readings
              move with water and food.
            </p>
          </div>
        )}
        {prefs.targetKg != null && !goal && <p className="text-xs text-muted-foreground">Log your weight to see progress to the target.</p>}
        <p className="text-xs text-muted-foreground">{bmi ? BMI_NOTE : 'Add your height and a weight to see BMI.'}</p>
      </CardContent>
      <BodyDialog open={editing} onOpenChange={setEditing} latestKg={latestKg} />
    </Card>
  )
}

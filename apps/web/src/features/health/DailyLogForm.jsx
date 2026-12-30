import { z } from 'zod'
import { Trash2 } from 'lucide-react'
import { DateNav } from '@/components/shared/DateNav'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Input, Textarea } from '@/components/ui/form'
import { SLEEP_NUMBER_FIELDS, SLEEP_QUALITY_LABELS } from '@lifetrack/utils'
import { RatingButtons } from './RatingButtons'
import { SleepDetailsFields } from './SleepDetailsFields'
import { importedNote } from '@lifetrack/core/healthImport'
import { deleteLogNote, validateMainSleep } from '@lifetrack/core/healthWellness'
import { formToLog, logToForm } from '@/domain/health'
import { assertWaterCoversDrinks, formWithDrinks } from '@/domain/nutrition'
import { sleepMinutes } from '@/domain/sleep'
import { numberInRange, optionalTime } from '@/lib/validation'
import { fmtDay, fmtDuration } from '@/lib/dates'
import { useAction } from '@/hooks/useAction'
import { useConfirmedDelete } from '@/hooks/useConfirmedDelete'
import { useRecordForm } from '@/hooks/useRecordForm'
import { useKeepDay } from '@/hooks/useFormDay'
import { saveHealth } from '@/services/api'

const schema = z
  .object({
    bedtime: optionalTime,
    wake_time: optionalTime,
    water_ml: numberInRange(0, 20000, 'Water', { int: true }),
    steps: numberInRange(0, 200000, 'Steps', { int: true }),
    energy_level: z.string(),
    weight_kg: numberInRange(20, 500, 'Weight'),
    notes: z.string().max(1000),
    sleep_quality: z.string(),
    refreshed: z.string(),
    ...Object.fromEntries(SLEEP_NUMBER_FIELDS.map((f) => [f.key, numberInRange(f.min, f.max, f.label, { int: true })])),
    sleep_disturbances: z.array(z.string()).max(10),
    sleep_environment: z.string().max(200, 'Keep it under 200 characters'),
  })
  .superRefine((v, ctx) => {
    if (!!v.bedtime !== !!v.wake_time)
      ctx.addIssue({ code: 'custom', path: [v.bedtime ? 'wake_time' : 'bedtime'], message: 'Enter both bedtime and wake-up time' })
    if (v.bedtime && v.wake_time && sleepMinutes(v.bedtime, v.wake_time) == null)
      ctx.addIssue({ code: 'custom', path: ['wake_time'], message: 'Bedtime and wake-up time can’t be identical' })
  })

/** Where the history scrolls to when a day is opened. */
export const LOG_ID = 'health-daily-log'

/**
 * One day's health log. Keeps your unsaved text when the log changes elsewhere (another device, or the water dialog):
 * only fields you have not touched are refreshed.
 */
export function DailyLogForm({ day, today, log, drinksMl = 0, sessions = [], onDayChange, keepDay }) {
  const stored = () => formWithDrinks(logToForm(log), drinksMl)
  const {
    register,
    handleSubmit,
    whileSaving,
    watch,
    setValue,
    formState: { errors, isDirty },
  } = useRecordForm({
    schema,
    recordKey: day,
    version: `${log?.id}|${log?.updated_at}|${drinksMl}`,
    valuesFor: stored,
  })
  useKeepDay(keepDay, isDirty)

  const energy = watch('energy_level')
  const liveSleep = sleepMinutes(watch('bedtime'), watch('wake_time'))

  const [save, saving] = useAction(
    async (v) => {
      assertWaterCoversDrinks(v.water_ml, drinksMl)
      validateMainSleep({ log_date: day, ...v }, sessions, log)
      await whileSaving(v, () => saveHealth(day, formToLog(v, log), formToLog(stored(), log)))
    },
    { success: 'Health log saved' },
  )
  const removeLog = useConfirmedDelete('health_logs', 'Log deleted')
  const [keepDrinks] = useAction((ml) => saveHealth(day, { water_ml: ml })) // can wait for a connection, as the deletion can

  return (
    <Card id={LOG_ID} className="scroll-mt-20 lg:col-span-2">
      <CardHeader>
        <CardTitle>Daily log</CardTitle>
        <DateNav date={day} onChange={onDayChange} today={today} />
        {importedNote(log) && <p className="text-xs text-muted-foreground">{importedNote(log)}</p>}
      </CardHeader>
      <CardContent>
        {/* The page header says this on wide screens; a phone's header leaves its description out. */}
        <p className="mb-3 text-xs text-muted-foreground sm:hidden">Sleep is saved under the date you woke up.</p>
        <form onSubmit={handleSubmit(save)} noValidate className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Bedtime" error={errors.bedtime?.message}>
              <Input type="time" {...register('bedtime')} />
            </Field>
            <Field label="Wake-up" error={errors.wake_time?.message}>
              <Input type="time" {...register('wake_time')} />
            </Field>
          </div>
          {liveSleep != null && (
            <p className="animate-slide-down rounded-md bg-mod/10 px-3 py-1.5 text-sm" data-testid="sleep-duration">
              Sleep: <b>{fmtDuration(liveSleep)}</b>
            </p>
          )}
          <RatingButtons
            label="Sleep quality"
            hint="1 very poor · 5 excellent"
            names={SLEEP_QUALITY_LABELS}
            value={watch('sleep_quality')}
            onChange={(v) => setValue('sleep_quality', v, { shouldDirty: true })}
          />
          <SleepDetailsFields key={day} register={register} watch={watch} setValue={setValue} errors={errors} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Water (ml)" error={errors.water_ml?.message}>
              <Input type="number" inputMode="numeric" min={0} {...register('water_ml')} />
            </Field>
            <Field label="Steps" error={errors.steps?.message}>
              <Input type="number" inputMode="numeric" min={0} {...register('steps')} />
            </Field>
          </div>
          <RatingButtons
            label="Energy level"
            hint="1 low · 5 high"
            value={energy}
            onChange={(v) => setValue('energy_level', v, { shouldDirty: true })}
          />
          <Field label="Weight (kg)" error={errors.weight_kg?.message}>
            <Input type="number" inputMode="decimal" step="0.1" {...register('weight_kg')} />
          </Field>
          <Field label="Notes">
            <Textarea rows={2} {...register('notes')} />
          </Field>
          <div className="flex justify-between gap-2">
            {log ? (
              <Button
                type="button"
                variant="ghost"
                onClick={async () => {
                  const gone = await removeLog(log.id, {
                    title: `Delete the log for ${fmtDay(day, 'd MMM')}?`,
                    description: deleteLogNote(log, drinksMl),
                  })
                  // The drinks outlive the log, so the day keeps their water.
                  if (gone && drinksMl) await keepDrinks(drinksMl)
                }}
              >
                <Trash2 className="h-4 w-4" />
                Delete
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" loading={saving} disabled={!isDirty && !!log}>
              {log ? 'Update log' : 'Save log'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

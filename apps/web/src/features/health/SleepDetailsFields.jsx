import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { REFRESHED_LABELS, SLEEP_DISTURBANCES, SLEEP_NUMBER_FIELDS } from '@lifetrack/utils'
import { Field, Input } from '@/components/ui/form'
import { cn } from '@/lib/utils'
import { RatingButtons } from './RatingButtons'

/** The optional detail fields, folded away so the daily log stays quick. Opens by itself when it holds a value or an error. */
export function SleepDetailsFields({ register, watch, setValue, errors }) {
  const values = watch(['refreshed', 'sleep_disturbances', 'sleep_environment', ...SLEEP_NUMBER_FIELDS.map((f) => f.key)])
  const [refreshed, disturbances = []] = values
  const filled = values.some((v) => (Array.isArray(v) ? v.length > 0 : !!v))
  const hasError = !!errors.sleep_environment || SLEEP_NUMBER_FIELDS.some((f) => errors[f.key])
  const [chosen, setOpen] = useState(null)
  const open = hasError || (chosen ?? filled)
  const set = (name, value) => setValue(name, value, { shouldDirty: true })
  return (
    <div className="rounded-md border border-border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center justify-between px-3 text-left text-[13px] font-medium md:min-h-9"
      >
        Sleep details (optional)
        <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="space-y-3 border-t border-border p-3">
          <RatingButtons
            label="Felt refreshed"
            hint="1 not at all · 5 fully"
            names={REFRESHED_LABELS}
            value={refreshed}
            onChange={(v) => set('refreshed', v)}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-1">
            {SLEEP_NUMBER_FIELDS.map((f) => (
              <Field key={f.key} label={f.label} error={errors[f.key]?.message}>
                <Input type="number" inputMode="numeric" min={f.min} max={f.max} {...register(f.key)} />
              </Field>
            ))}
          </div>
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium text-foreground/90">What disturbed your sleep?</p>
            <div role="group" aria-label="Sleep disturbances" className="flex flex-wrap gap-1.5">
              {SLEEP_DISTURBANCES.map((d) => {
                const on = disturbances.includes(d)
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set('sleep_disturbances', on ? disturbances.filter((x) => x !== d) : [...disturbances, d].slice(0, 10))}
                    className={cn(
                      'lt-press min-h-9 rounded-full border px-3 text-xs transition-colors',
                      on ? 'border-mod bg-mod/10 text-mod-text dark:bg-mod/15' : 'border-border text-muted-foreground hover:bg-muted/60',
                    )}
                  >
                    {d}
                  </button>
                )
              })}
            </div>
          </div>
          <Field label="Sleep environment" error={errors.sleep_environment?.message}>
            <Input maxLength={200} placeholder="Room, temperature, bed…" {...register('sleep_environment')} />
          </Field>
        </div>
      )}
    </div>
  )
}

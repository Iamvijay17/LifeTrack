import { useFieldArray, useWatch } from 'react-hook-form'
import { Plus, Trash2 } from 'lucide-react'
import { nameSets, restOnTick, SET_TYPES, setTypeOf } from '@lifetrack/core/workoutSets'
import { CheckButton } from '@/components/shared/CheckButton'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/form'
import { Menu } from '@/components/ui/menu'
import { cn } from '@/lib/utils'
import { restTimer } from './useRestTimer'

/** What a set shows in front once it has this type; a normal set shows its number. */
const markIcon = (mark) =>
  function MarkIcon() {
    return (
      <span aria-hidden className="w-3.5 text-center text-xs font-semibold">
        {mark}
      </span>
    )
  }
const TYPES = SET_TYPES.map((t) => ({ ...t, icon: markIcon(t.mark || '1') }))

/**
 * The sets (reps × weight) of one exercise inside the workout form. Each set's number opens a menu to mark it or remove it. In a new workout (`ticks`)
 * a set can be ticked off, which starts the rest; the tick is not saved. `children` go next to the "Set" button.
 */
export function WorkoutSets({ control, register, getValues, setValue, index, errors, ticks, children }) {
  const name = `exercises.${index}.sets`
  const { fields, append, remove } = useFieldArray({ control, name })
  const current = useWatch({ control, name })
  const sets = fields.map((f, s) => current?.[s] ?? f) // `fields` only holds the values each row started with
  const names = nameSets(sets)
  const toggle = (s) => {
    const done = !sets[s].done
    setValue(`${name}.${s}.done`, done, { shouldDirty: true })
    if (done) restOnTick(restTimer, getValues('exercises'), index, s)
  }
  return (
    <div className="space-y-1.5">
      {fields.map((f, s) => {
        const type = setTypeOf(sets[s])
        const label = names[s].name
        return (
          <div key={f.id} className="grid grid-cols-[2.25rem_1fr_1fr_2.75rem] items-center gap-1.5 md:grid-cols-[2rem_1fr_1fr_2rem]">
            <Menu
              align="left"
              label={type === 'warmup' ? label : `${label}, ${names[s].type.toLowerCase()}`}
              trigger={
                <span
                  className={cn(
                    'grid h-10 w-9 place-items-center rounded-md border border-border text-xs transition-colors hover:bg-muted md:h-8 md:w-8',
                    type === 'normal' ? 'text-muted-foreground' : 'bg-mod/10 font-semibold text-mod-text',
                  )}
                >
                  {names[s].mark}
                </span>
              }
              items={[
                ...TYPES.map((t) => ({
                  label: t.label,
                  icon: t.icon,
                  checked: t.value === type,
                  onClick: () => setValue(`${name}.${s}.type`, t.value, { shouldDirty: true }),
                })),
                { label: 'Remove set', icon: Trash2, danger: true, onClick: () => remove(s) },
              ]}
            />
            <Input type="number" inputMode="numeric" aria-label={`${label} reps`} placeholder="reps" {...register(`${name}.${s}.reps`)} />
            <Input
              type="number"
              inputMode="decimal"
              step="0.5"
              aria-label={`${label} weight`}
              placeholder="kg"
              {...register(`${name}.${s}.weight`)}
            />
            {ticks ? (
              <CheckButton done={!!sets[s].done} label={`${label} done`} onToggle={() => toggle(s)} />
            ) : (
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove set" onClick={() => remove(s)}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        )
      })}
      {errors?.exercises?.[index]?.sets && <p className="text-xs text-danger">Check reps and weight (numbers, 0 or more)</p>}
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            // A new set starts as a copy of the previous one, as typed now. It is a normal set whatever that one was.
            const last = getValues(name)?.at(-1)
            append({ reps: last?.reps ?? 10, weight: last?.weight ?? 0 })
          }}
        >
          <Plus className="h-3.5 w-3.5" />
          Set
        </Button>
        {children}
      </div>
    </div>
  )
}

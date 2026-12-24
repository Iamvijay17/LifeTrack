import { z } from 'zod'
import { Controller } from 'react-hook-form'
import { FormDialog } from '@/components/shared/FormDialog'
import { Field, Input, Select } from '@/components/ui/form'
import { useAction } from '@/hooks/useAction'
import { useDialogForm } from '@/hooks/useDialogForm'
import * as store from '@/hooks/store'
import { fmtDay } from '@/lib/dates'
import { paiseToInput, parseMoney } from '@/lib/money'
import { moneyField } from '@/lib/validation'
import { CONFLICT_KEYS } from '@lifetrack/constants/schema'
import { categoryOptions } from './CategoryField'

const schema = z.object({ category: z.string().min(1, 'Choose a category'), amount: moneyField('Enter an amount greater than 0') })

/** Sets one category's budget for one month. `budget` (a categoryBudgets() row) when editing; `taken` already have one. */
export function CategoryBudgetDialog({ open, onOpenChange, budget, month, taken, transactions }) {
  const free = categoryOptions('expense', transactions).filter((c) => !taken.includes(c))
  const { register, control, handleSubmit, formState } = useDialogForm({
    open,
    schema,
    recordKey: `${month}:${budget?.id ?? 'new'}`,
    valuesFor: () => ({ category: budget?.category ?? free[0] ?? '', amount: budget ? paiseToInput(budget.allocated) : '' }),
  })
  const { errors } = formState
  const [save, pending] = useAction(
    async (v) => {
      const row = { month, category: v.category, amount_paise: parseMoney(v.amount) }
      // Saved as it was: another device may have changed it since.
      if (!budget || row.amount_paise !== parseMoney(formState.defaultValues.amount))
        await store.upsert('budgets', row, { onConflict: CONFLICT_KEYS.budgets })
      onOpenChange(false)
    },
    { success: 'Budget saved' },
  )
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={budget ? `Edit ${budget.category} budget` : 'New category budget'}
      description={`Applies to ${fmtDay(month, 'MMMM yyyy')} only.`}
      pending={pending}
      onSubmit={handleSubmit(save)}
    >
      <Controller
        control={control}
        name="category"
        render={({ field }) => (
          <Field label="Category" error={errors.category?.message}>
            <Select value={field.value} onChange={field.onChange} disabled={!!budget} ref={field.ref}>
              {(budget ? [budget.category] : free).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
        )}
      />
      <Field label="Monthly budget" error={errors.amount?.message}>
        <Input autoFocus inputMode="decimal" placeholder="e.g. 8000" {...register('amount')} />
      </Field>
    </FormDialog>
  )
}

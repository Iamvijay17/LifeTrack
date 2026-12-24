import { z } from 'zod'
import { FormDialog } from '@/components/shared/FormDialog'
import { Field, Input } from '@/components/ui/form'
import { moneyField } from '@/lib/validation'
import { parseMoney, paiseToInput } from '@/lib/money'
import { fmtDay } from '@/lib/dates'
import { useAction } from '@/hooks/useAction'
import { useDialogForm } from '@/hooks/useDialogForm'
import * as store from '@/hooks/store'
import { CONFLICT_KEYS } from '@lifetrack/constants/schema'

const schema = z.object({ amount: moneyField('Enter a valid amount, e.g. 25000', { min: 0 }) })

/** Sets the expense budget for one month (overrides the default from Settings for that month only). `own`: the month has one already. */
export function BudgetDialog({ open, onOpenChange, month, currentPaise, own = false }) {
  const { register, handleSubmit, formState } = useDialogForm({
    open,
    schema,
    recordKey: month,
    valuesFor: () => ({ amount: paiseToInput(currentPaise || 0) }),
  })
  const { errors } = formState

  const [save, pending] = useAction(
    async (v) => {
      const row = { month, category: '', amount_paise: parseMoney(v.amount) }
      // Saved as it was: another device may have changed it since. (The default, saved as it is, becomes this month's own budget.)
      if (!own || row.amount_paise !== parseMoney(formState.defaultValues.amount))
        await store.upsert('budgets', row, { onConflict: CONFLICT_KEYS.budgets })
      onOpenChange(false)
    },
    { success: 'Budget saved' },
  )

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Budget for ${fmtDay(month, 'MMMM yyyy')}`}
      description="Overrides your default monthly budget for this month only."
      pending={pending}
      onSubmit={handleSubmit(save)}
    >
      <Field label="Monthly expense budget" error={errors.amount?.message}>
        <Input autoFocus inputMode="decimal" placeholder="e.g. 30000" {...register('amount')} />
      </Field>
    </FormDialog>
  )
}

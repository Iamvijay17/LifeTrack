import { useEffect } from 'react'
import { GOAL_CATEGORIES, blankGoal, goalFormSchema, goalToForm, goalToPayload } from '@lifetrack/schemas'
import { PERIODS } from '@lifetrack/core/goals'
import { api } from '../../data/client'
import { useFieldChain } from '../../hooks/useFieldChain'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useZodForm } from '../../hooks/useZodForm'
import { Sheet } from '../../ui/Sheet'
import { ChipGroup, DateField } from '../../ui/controls'
import { Button, Field } from '../../ui'
import type { RowOf } from '../../data/rows'

export function GoalForm({ visible, goal, today, defaultPeriod = 'monthly', onClose }: { visible: boolean; goal: RowOf<'goals'> | null; today: string; defaultPeriod?: 'daily' | 'weekly' | 'monthly' | 'yearly'; onClose: () => void }) {
  const { values, errors, set, reset, validate, edit, guard } = useZodForm(goalFormSchema, blankGoal(today, defaultPeriod))
  // Not again when the day changes while it is open: that would clear what has been typed.
  useEffect(() => { if (visible) reset(goal ? goalToForm(goal) : blankGoal(today, defaultPeriod), goal) }, [visible, goal?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed
  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    const v = validate()
    if (!v) return
    const row = goalToPayload(v)
    if (goal) await api.saveEdit('goals', edit(goalToPayload), row); else await api.addRow('goals', newId, row)
    return true
  })
  const cats = [...new Set([...GOAL_CATEGORIES, goal?.category])].filter(Boolean) as string[]
  const chain = useFieldChain(['title', 'notes'], ['hours', 'progress'])
  return (
    <Sheet visible={visible} title={goal ? 'Edit goal' : 'New goal'} onClose={onClose} {...guard} saving={pending} footer={<Button title={goal ? 'Save changes' : 'Create goal'} onPress={save} loading={pending} />}>
      <Field label="Goal" {...chain('title')} value={values.title} onChangeText={(t) => set('title', t)} error={errors.title} placeholder="What do you want to achieve?" autoFocus={!goal} maxLength={120} />
      <Field label="Description" {...chain('notes')} value={values.notes} onChangeText={(t) => set('notes', t)} multiline numberOfLines={3} style={{ minHeight: 80, textAlignVertical: 'top', paddingTop: 12 }} />
      <ChipGroup label="Type" value={values.period} options={PERIODS as { value: typeof values.period; label: string }[]} onChange={(v) => set('period', v)} />
      <ChipGroup label="Category" value={values.category} options={cats.map((c) => ({ value: c, label: c }))} onChange={(v) => set('category', v)} />
      <DateField label="Start date" value={values.start_date} onChange={(v) => set('start_date', v)} error={errors.start_date} clearable />
      <DateField label="Target date" value={values.due_date} onChange={(v) => set('due_date', v)} error={errors.due_date} clearable />
      <Field label="Study target (hours)" {...chain('hours')} value={String(values.target_hours ?? '')} onChangeText={(t) => set('target_hours', t as unknown as number)} error={errors.target_hours} keyboardType="decimal-pad" />
      <Field label="Manual progress (%)" {...chain('progress')} value={String(values.manual_progress ?? '')} onChangeText={(t) => set('manual_progress', t as unknown as number)} error={errors.manual_progress} keyboardType="number-pad" maxLength={3} />
    </Sheet>
  )
}

import { useEffect } from 'react'
import { RECURRENCES } from '@lifetrack/core/recurrence'
import { PRIORITIES } from '@lifetrack/constants/defaults'
import { TASK_CATEGORIES, blankTask, type TaskForm as TaskFormValues, taskFormSchema, taskFormToPayload, taskToForm } from '@lifetrack/schemas'
import { api } from '../../data/client'
import { useSheetSave } from '../../hooks/useSheetSave'
import { useZodForm } from '../../hooks/useZodForm'
import { Sheet } from '../../ui/Sheet'
import { ChipGroup, DateField } from '../../ui/controls'
import { Button, Field } from '../../ui'
import type { RowOf } from '../../data/rows'

// A time of day (set in the calendar) needs a date, so clearing the date clears the time with it.
const taskRow = (v: Parameters<typeof taskFormToPayload>[0]) => { const row = taskFormToPayload(v); return row.due_date ? row : { ...row, start_time: null, end_time: null } }

export function TaskForm({ visible, task, defaultDate, onClose }: { visible: boolean; task: RowOf<'tasks'> | null; defaultDate: string; onClose: () => void }) {
  const form = useZodForm(taskFormSchema, blankTask(defaultDate))
  const { values, errors, set, reset, validate, edit, guard } = form
  // Not again when the day changes while it is open: that would clear what has been typed.
  useEffect(() => { if (visible) reset(task ? taskToForm(task) : blankTask(defaultDate), task) }, [visible, task?.id]) // eslint-disable-line react-hooks/exhaustive-deps -- filled once per opening: a newer copy of the row must not replace what is being typed

  const [save, pending] = useSheetSave(visible, onClose, async (newId) => {
    const v = validate()
    if (!v) return
    if (task) await api.saveEdit('tasks', edit(taskRow), taskRow(v))
    else await api.createTask({ ...taskFormToPayload(v), id: newId })
    return true
  })
  return (
    <Sheet visible={visible} title={task ? 'Edit task' : 'New task'} onClose={onClose} {...guard} saving={pending} footer={<Button title={task ? 'Save changes' : 'Add task'} onPress={save} loading={pending} />}>
      <Field label="Title" value={values.title} onChangeText={(t) => set('title', t)} error={errors.title} placeholder="What needs to get done?" autoFocus={!task} returnKeyType="done" maxLength={200} />
      <ChipGroup label="Category" value={values.category} options={TASK_CATEGORIES.map((c) => ({ value: c, label: c }))} onChange={(v) => set('category', v)} />
      <ChipGroup label="Priority" value={values.priority} options={PRIORITIES as { value: TaskFormValues['priority']; label: string }[]} onChange={(v) => set('priority', v)} />
      <DateField label="Due date" value={values.due_date} onChange={(v) => set('due_date', v)} error={errors.due_date} clearable />
      <ChipGroup label="Repeat" value={values.recurrence} options={RECURRENCES as { value: TaskFormValues['recurrence']; label: string }[]} onChange={(v) => set('recurrence', v)} />
      {values.recurrence !== 'none' ? <DateField label="Repeat until (optional)" value={values.recurrence_until} onChange={(v) => set('recurrence_until', v)} error={errors.recurrence_until} clearable /> : null}
      <Field label="Notes" value={values.notes} onChangeText={(t) => set('notes', t)} error={errors.notes} multiline numberOfLines={3} style={{ minHeight: 80, textAlignVertical: 'top', paddingTop: 12 }} />
    </Sheet>
  )
}

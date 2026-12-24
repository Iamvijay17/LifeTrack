import { useDialogForm } from './useDialogForm'
import { useAction } from './useAction'
import { saveEdit, saveRow } from '@/services/api'

/**
 * Shared wiring for "create or edit one row" dialogs: schema validation, resetting the form each time the dialog opens
 * (or switches to another row), duplicate-submit protection and saving through the service layer.
 *
 *   const f = useEntityForm({ open, entity: habit, schema, blank, fromEntity, table: 'habits', success: 'Habit saved', onDone: close })
 *   <FormDialog pending={f.pending} onSubmit={f.onSubmit}>…register fields from `f`…</FormDialog>
 *
 * An edit sends only what differs from the row the form was filled from (see saveEdit). `toRow(values, row)` gets that row, or null for a new one.
 * `blank` may change every render (e.g. it contains today's date); the latest value is used when the dialog opens.
 * `resetKeys` re-initialise an open dialog when something else it depends on changes.
 * Built on useDialogForm, which owns the reset-on-open behaviour.
 */
export function useEntityForm({ open, entity, schema, blank, fromEntity, table, toRow = (v) => v, success, onDone, resetKeys = [] }) {
  const form = useDialogForm({
    open,
    schema,
    recordKey: [entity?.id ?? 'new', ...resetKeys].join('|'),
    record: entity,
    valuesFor: () => (entity ? fromEntity(entity) : blank),
  })
  const [submit, pending] = useAction(
    async (values) => {
      if (entity) {
        const edit = form.edit(toRow)
        await saveEdit(table, edit, toRow(values, edit.row))
      } else await saveRow(table, null, toRow(values, null))
      onDone?.()
    },
    { success },
  )
  return { ...form, onSubmit: form.handleSubmit(submit), pending }
}

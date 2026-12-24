import { useCallback, useLayoutEffect, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { formBaseline } from '@lifetrack/core/formChanges'

/**
 * React Hook Form + Zod for a create/edit dialog.
 * The form is reset to `valuesFor()` each time the dialog opens or the edited record changes (`recordKey`) — never on
 * unrelated re-renders, so typing is never clobbered. `valuesFor` is read through a ref, so it always sees current
 * props without being an effect dependency (this replaces the per-dialog `eslint-disable exhaustive-deps` pattern).
 *
 *   const form = useDialogForm({ open, schema, recordKey: task?.id, record: task, valuesFor: () => (task ? fromTask(task) : blank) })
 *
 * `record` is the row being edited. The form keeps it as it was when the fields were filled, so a save sends only what was changed since:
 *   await saveEdit('tasks', form.edit(toRow), toRow(values))        // toRow(values, row) builds the stored columns from validated values
 */
export function useDialogForm({ open, schema, valuesFor, recordKey, record = null }) {
  const latest = useRef(null)
  latest.current = { valuesFor, record, schema }
  const filled = useRef(null)
  const form = useForm({ resolver: zodResolver(schema), defaultValues: valuesFor() })
  const { reset } = form
  // Before the dialog's content appears: after it, the rows of a list left from the last time it was open would register again, unseen, and block Save.
  useLayoutEffect(() => {
    if (!open) return
    const { valuesFor, record } = latest.current
    const values = valuesFor()
    filled.current = { row: record, values }
    reset(values)
  }, [open, recordKey, reset])
  /** The row the form was filled from and what to compare a save with. */
  const edit = useCallback((toRow = (v) => v) => {
    const { row, values } = filled.current
    return { row, before: formBaseline(row, () => toRow(latest.current.schema.parse(values), row)) }
  }, [])
  return { ...form, edit }
}

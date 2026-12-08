import { toast } from 'sonner'
import { deleteRow, saveRow } from '@/services/api'
import { MEAL_LABEL } from '@/domain/nutrition'
import { toAppError } from '@/services/errors'

const offerUndo = (message, ids) =>
  toast.success(message, {
    action: {
      label: 'Undo',
      onClick: () => Promise.all(ids.map((id) => deleteRow('food_logs', id))).catch((e) => toast.error(toAppError(e).message)),
    },
  })

/** Saves a food entry and offers to take it straight back ("Undo"), so a mis-tap in the quick flow costs nothing. */
export async function logEntry(row) {
  const saved = await saveRow('food_logs', null, row)
  offerUndo(`Added ${saved.name} to ${MEAL_LABEL[saved.meal_type]}`, [saved.id])
  return saved
}

/**
 * Saves several entries of one meal, with one message and one "Undo" for all of them. `onSaved(index)` is called after each save, so that
 * when a later one fails the caller keeps only what is still unsaved and a retry cannot log anything twice.
 */
export async function logEntries(rows, onSaved) {
  const saved = []
  try {
    for (const [i, row] of rows.entries()) {
      saved.push(await saveRow('food_logs', null, row))
      onSaved?.(i)
    }
  } finally {
    if (saved.length) {
      const what = saved.length === 1 ? saved[0].name : `${saved.length} foods`
      offerUndo(
        `Added ${what} to ${MEAL_LABEL[saved[0].meal_type]}`,
        saved.map((r) => r.id),
      )
    }
  }
}

import { MEAL_LABEL } from '@lifetrack/core/nutrition'
import { api } from '../../data/client'
import type { Insert } from '../../data/rows'
import { useRemove } from '../../hooks/useRemove'
import { showSmartToast } from '../smart/SmartToast'

/** Logs a food that was chosen with a tap or two, says so, and offers to take it back: such a tap is easily the wrong one. The same words as on the web. */
export function useLogFood() {
  const [undo] = useRemove('food_logs')
  return async (id: string, row: Insert<'food_logs'>) => {
    await api.addRow('food_logs', id, row)
    showSmartToast({ id: `food:${id}`, tone: 'success', title: `Added ${row.name} to ${MEAL_LABEL[row.meal_type]}`, dedupeMs: 0, action: { label: 'Undo', onPress: () => { void undo(id) } } })
  }
}

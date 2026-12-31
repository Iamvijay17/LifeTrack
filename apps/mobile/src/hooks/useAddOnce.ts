import { useRef } from 'react'
import { uid } from '@lifetrack/utils'
import { api } from '../data/client'
import type { Insert, TableName } from '../data/rows'
import { useAction } from './useAction'

/**
 * Adds a record with one tap, without a form: `add(what, row)`. The same `what` keeps its id until the record has been saved. So when the answer gets lost,
 * and the person is told that it failed and taps again, there is one record and not two (see api.addRow). A form does the same through useSheetSave.
 */
export function useAddOnce<T extends TableName>(table: T) {
  const ids = useRef(new Map<string, string>()).current
  return useAction(async (what: string, row: Insert<T>) => {
    const id = ids.get(what) ?? uid()
    ids.set(what, id)
    await api.addRow(table, id, row)
    ids.delete(what)
  }, { per: (what) => what })
}

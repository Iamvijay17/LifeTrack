import { store } from '../data/client'
import type { TableName } from '../data/rows'
import { useAction } from './useAction'

/** Deletes a record of this table by its id. If that fails, the message says that it is still there. */
export const useRemove = (table: TableName) => useAction((id: string) => store.remove(table, id), { errorTitle: 'Could not delete' })

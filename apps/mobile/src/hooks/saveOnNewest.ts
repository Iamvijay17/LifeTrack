import { store } from '../data/client'

const last = new Map<string, Promise<unknown>>() // table -> the latest change on its way

/**
 * Changes something that is stored as one whole (a list) in the account's single row of a table, or in the row with this `id`. `change(row)` gives the columns
 * to save, from the row as the account has it at that moment, one change at a time: quick changes, and changes made on another device, all survive. `row` is
 * undefined when there is none yet. If it cannot be read, nothing is saved and the person is told.
 */
export function saveOnNewest(table: string, change: (row: any) => Record<string, unknown>, id?: string) {
  const run = (last.get(table) ?? Promise.resolve()).then(async () => {
    await store.refetch(table)
    const rows: any[] = store.peek(table)
    return id ? store.update(table, id, change(rows.find((r) => r.id === id))) : store.upsert(table, change(rows[0]), { onConflict: 'user_id' })
  })
  last.set(table, run.catch(() => {}))
  return run
}

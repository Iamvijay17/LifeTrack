import { db } from '@/services/db'
import { AppError } from '@/services/errors'
import * as sync from '@/sync'
import { isReady, load, peek, update, upsert } from './store'

const last = new Map() // table, or table and row -> the latest change on its way

/** Runs the changes of a table (or of one row) one after another. `send(before)` waits for `before` where it matters. */
export function inTurn(what, send) {
  const run = send(last.get(what) ?? Promise.resolve())
  last.set(
    what,
    run.catch(() => {}),
  )
  return run
}

/**
 * Changes something that is stored as one whole (a list, a JSON column with many settings) in the account's single row of a table. `change(row)` gives the
 * columns to save; `row` is undefined when there is none yet. The screen shows it at once. What is sent is worked out again from the row as the server has it
 * at that moment, one change at a time: quick changes, and changes made on another device, all survive. Offline it is queued like any other.
 */
export async function saveOnNewest(table, change, notLoaded) {
  if (!isReady(table)) await load(table, { force: true }) // no wait when it is here: a second quick change starts from the first
  // A row that never loaded is not an empty one, and saving over it would lose it.
  if (!isReady(table)) throw new AppError(notLoaded, { isNetwork: true })
  return inTurn(table, (before) =>
    upsert(table, change(peek(table)[0]), {
      onConflict: 'user_id',
      newest: async () => {
        await before
        if (sync.knownOffline()) throw new AppError("You're offline.", { isNetwork: true })
        return change((await db.list(table))[0])
      },
    }),
  )
}

/** The same for a list kept in one row of many (an application's preparation list). */
export const changeRow = (table, id, change) =>
  inTurn(`${table} ${id}`, async (before) => {
    await before
    return update(table, id, change(peek(table).find((r) => r.id === id)), {
      newest: async () => {
        const row = await db.get(table, id)
        return change(row && sync.overlay(table, [row])[0]) // with what this device changed offline and has not sent yet
      },
    })
  })

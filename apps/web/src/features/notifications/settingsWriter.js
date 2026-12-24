import { mergeNotificationSettings } from '@lifetrack/core/notifications'
import { isReady, load, peek, tracked, upsert } from '@/hooks/store'
import { db } from '@/services/db'
import { AppError, toAppError } from '@/services/errors'
import * as sync from '@/sync'

const TABLE = 'user_settings'

/** The row to build a change on: the account's own, or what this device shows while it can't be reached or still has earlier changes to send. */
async function newestRow() {
  if (!sync.knownOffline()) {
    try {
      const rows = await db.list(TABLE)
      if (!sync.isWaiting(TABLE)) return rows[0] ?? {}
    } catch (e) {
      if (!toAppError(e).isNetwork) throw e
    }
  }
  if (!isReady(TABLE)) await load(TABLE, { force: true })
  // Settings that never loaded are not empty settings: saving now would replace them with the defaults.
  if (!isReady(TABLE)) throw new AppError('Your settings have not loaded yet.', { isNetwork: true })
  return peek(TABLE)[0] ?? {}
}

// The columns are JSON written whole, so each save is built from the newest row, one at a time: quick changes, and changes made on another device, all survive.
let tail = Promise.resolve()
function write(build) {
  const run = tail.then(() => tracked(async () => upsert(TABLE, build(await newestRow()), { onConflict: 'user_id' })))
  tail = run.catch(() => {})
  return run
}

/** `patch` holds only what changed, inside `quiet` too: `{ desktop: true }`, `{ quiet: { from: '23:00' } }`. */
export const saveNotificationSettings = (patch) =>
  write((row) => ({ notification_settings: mergeNotificationSettings(row.notification_settings, patch) }))
export const saveCategory = (kind, on) => write((row) => ({ notification_prefs: { ...row.notification_prefs, [kind]: on } }))

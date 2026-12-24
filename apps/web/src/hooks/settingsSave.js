import { mergeSettings, needsCurrentSettings } from '@lifetrack/core/offlineSync'
import { DEFAULTS } from '@lifetrack/constants/schema'
import { db } from '@/services/db'
import { AppError, toAppError } from '@/services/errors'
import * as sync from '@/sync'
import { isReady, load, patch as showRows, peek, tracked, upsert } from './store'

const TABLE = 'user_settings'
const ONE_ROW = { onConflict: 'user_id' }
const full = (row) => ({ ...DEFAULTS.user_settings, ...row })

/** The row on this device, once it is really the account's: settings that never loaded are not empty settings, and saving over them would lose them. */
async function cachedRow() {
  if (!isReady(TABLE)) await load(TABLE, { force: true })
  if (!isReady(TABLE)) throw new AppError('Your settings have not loaded yet.', { isNetwork: true })
  return full(peek(TABLE)[0])
}

let tail = Promise.resolve()
/**
 * Save a change to the account's settings. `shown` is what the person was looking at when they made it. Many settings share one JSON column that is written
 * whole, so what is sent is only what they changed, laid over the row as the server has it at that moment, one save at a time: quick changes, and changes
 * made on another device, all survive. The screen changes at once; offline the change is queued and merged the same way when it is sent.
 */
export async function saveSettings(patch, shown) {
  if (!needsCurrentSettings(patch)) return upsert(TABLE, { ...patch }, ONE_ROW)
  const cached = isReady(TABLE) ? full(peek(TABLE)[0]) : await cachedRow() // no wait when it is here: a second quick change starts from the first
  const before = tail
  const run = upsert(TABLE, mergeSettings(patch, shown, cached), {
    ...ONE_ROW,
    newest: async () => {
      await before
      if (sync.knownOffline()) throw new AppError("You're offline.", { isNetwork: true })
      return mergeSettings(patch, shown, full((await db.list(TABLE))[0]))
    },
  })
  tail = run.catch(() => {})
  return run
}

/**
 * The same for a store that already shows its own copy (the look): the settings row changes only once the account holds the change, so a refused one is not
 * taken for another device's. Offline it is queued like any other.
 */
export async function saveSettingsQuietly(patch, shown) {
  const before = tail
  const run = tracked(async () => {
    await before
    if (sync.knownOffline() || sync.isWaiting(TABLE)) return false
    try {
      const now = full((await db.list(TABLE))[0])
      showRows(TABLE, await db.upsert(TABLE, [mergeSettings(patch, shown, now)], ONE_ROW))
      return true
    } catch (e) {
      if (toAppError(e).isNetwork) return false
      throw e
    }
  })
  tail = run.catch(() => {})
  if (!(await run)) await saveSettings(patch, shown)
}

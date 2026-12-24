import { mergeSettings, needsCurrentSettings } from '@lifetrack/core/offlineSync'
import { DEFAULTS } from '@lifetrack/constants/schema'
import { db } from '@/services/db'
import { toAppError } from '@/services/errors'
import * as sync from '@/sync'
import { inTurn, saveOnNewest } from './saveOnNewest'
import { patch as showRows, tracked, upsert } from './store'

const TABLE = 'user_settings'
const ONE_ROW = { onConflict: 'user_id' }
const full = (row) => ({ ...DEFAULTS.user_settings, ...row })

/**
 * Save a change to the account's settings. `shown` is what the person was looking at when they made it. Many settings share one JSON column that is written
 * whole, so what is sent is only what they changed, laid over the row as the server has it at that moment (see saveOnNewest).
 */
export async function saveSettings(patch, shown) {
  if (!needsCurrentSettings(patch)) return upsert(TABLE, { ...patch }, ONE_ROW)
  return saveOnNewest(TABLE, (row) => mergeSettings(patch, shown, full(row)), 'Your settings have not loaded yet.')
}

/**
 * The same for a store that already shows its own copy (the look): the settings row changes only once the account holds the change, so a refused one is not
 * taken for another device's. Offline it is queued like any other.
 */
export async function saveSettingsQuietly(patch, shown) {
  const sent = await inTurn(TABLE, (before) =>
    tracked(async () => {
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
    }),
  )
  if (!sent) await saveSettings(patch, shown)
}

import { notificationSettings } from '@lifetrack/core/notifications'

type Json = Record<string, any>
export interface Quiet { enabled: boolean; from: string; to: string; allow_urgent: boolean }
export interface NotificationSettings { quiet: Quiet; desktop: boolean; smart: boolean; morning: string; evening: string; lead_minutes: number; log_nudge: boolean }
/** Only what changed, inside `quiet` too: the rest comes from the stored settings, which may be newer than what the form was showing. */
export type SettingsPatch = Partial<Omit<NotificationSettings, 'quiet'>> & { quiet?: Partial<Quiet> }
const plain = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})

/**
 * What to store in `user_settings.notification_settings` after a change: the complete settings, as the web app writes them, on top of whatever is stored
 * now, so a key this version of the app does not know (written by a newer one) is kept.
 */
export function mergeNotificationSettings(stored: unknown, patch: SettingsPatch): Json {
  const raw = plain(stored)
  const known = notificationSettings(raw)
  return { ...raw, ...known, ...patch, quiet: { ...plain(raw.quiet), ...known.quiet, ...patch.quiet } }
}

interface SettingsStore {
  load(table: string): Promise<unknown>
  peek(table: string): Json[]
  upsert(table: string, row: Json, opts: { onConflict: string }): Promise<unknown>
}
/**
 * Saves notification settings. The columns are JSON written whole, so each save is built from the newest stored row, one at a time: two quick changes
 * both survive, and settings that could not be loaded are never overwritten with the defaults.
 */
export function createSettingsWriter(store: SettingsStore) {
  let tail: Promise<unknown> = Promise.resolve()
  const write = (build: (row: Json) => Json) => {
    const run = tail.then(async () => {
      await store.load('user_settings')
      await store.upsert('user_settings', build(store.peek('user_settings')[0] ?? {}), { onConflict: 'user_id' })
    })
    tail = run.catch(() => {})
    return run
  }
  return {
    update: (patch: SettingsPatch) => write((row) => ({ notification_settings: mergeNotificationSettings(row.notification_settings, patch) })),
    setCategory: (kind: string, on: boolean) => write((row) => ({ notification_prefs: { ...plain(row.notification_prefs), [kind]: on } })),
  }
}

// GENERATED from packages/utils/src/id.ts by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
/**
 * Random UUID (version 4) for ids the client makes itself: a calendar event, the series of a repeating task. The database columns only take UUIDs, so this
 * always returns one: the phone's JavaScript engine has no crypto.randomUUID, and neither has a page opened over plain http. Not a secret.
 */
export const uid = (): string =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => Math.floor(c === 'x' ? Math.random() * 16 : 8 + Math.random() * 4).toString(16))

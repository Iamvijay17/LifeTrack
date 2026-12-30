// GENERATED from packages/core/src/clock.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
/**
 * The account's clock, the same one everywhere: what was chosen in Settings (Appearance), else a 24-hour clock chosen in the calendar's settings, from when the
 * calendar had one of its own, else 12-hour.
 * @returns {'12h' | '24h'}
 */
export function clockOf(settings) {
  const chosen = settings?.appearance_prefs?.time_format
  if (chosen === '12h' || chosen === '24h') return chosen
  return settings?.calendar_prefs?.time_format === '24h' ? '24h' : '12h'
}

// GENERATED from packages/data/src/errors.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
/** Normalise any thrown value into an Error with a safe, human message. Never leaks internals to the UI. */
export class AppError extends Error {
  constructor(message, { code, isNetwork = false, cause } = {}) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.isNetwork = isNetwork
    this.cause = cause
  }
}

// Which migration creates which table, so a missing-table error names the right file.
const TABLE_MIGRATION = {
  calendar_events: '0011_calendar.sql',
  calendar_event_exceptions: '0011_calendar.sql',
  task_reschedules: '0016_task_reschedules.sql',
  habit_pauses: '0018_consistency.sql',
  challenges: '0023_challenges.sql',
  challenge_checkins: '0023_challenges.sql',
  challenge_templates: '0023_challenges.sql',
  life_map_nodes: '0020_life_map.sql',
  life_map_links: '0020_life_map.sql',
  life_map_positions: '0020_life_map.sql',
  automation_workflows: '0019_automation.sql',
  automation_executions: '0019_automation.sql',
  time_categories: '0036_time_audit_routines.sql',
  time_entries: '0036_time_audit_routines.sql',
  announcements: '0037_smart_banners.sql',
  recurring_rules: '0008_recurring_rules.sql',
  foods: '0009_nutrition.sql',
  food_logs: '0009_nutrition.sql',
  water_logs: '0009_nutrition.sql',
  sleep_sessions: '0034_health_wellness.sql',
  nutrition_settings: '0009_nutrition.sql',
  device_push_tokens: '0006_push_tokens.sql',
  user_security: '0012_security.sql',
  app_unlocks: '0012_security.sql',
  passkeys: '0012_security.sql',
  webauthn_challenges: '0012_security.sql',
  password_attempts: '0012_security.sql',
}

function missingTableMessage(e) {
  const table = /(?:table|relation)\s+'?"?(?:public\.)?([a-z_]+)/i.exec(String(e?.message ?? ''))?.[1]
  const file = TABLE_MIGRATION[table] ?? '0003_focus_notes_goals_reminders.sql'
  return `Your database is missing the latest LifeTrack tables${table ? ` (${table})` : ''}. In Supabase → SQL Editor, run supabase/migrations/${file} once, then reload.`
}

/** Before migration 0043 the database has no place for a set's type or a superset. */
export const SET_TYPES_MISSING =
  'Your database does not have them yet: in Supabase → SQL Editor, run supabase/migrations/0043_set_types_supersets.sql once, then reload.'

const PG = {
  23505: 'That record already exists.',
  23503: 'This item is linked to something that no longer exists.',
  23514: 'One of the values is not allowed.',
  '23P01': 'That time is already logged. Shorten the entry or pick a free time.',
  23502: 'A required value is missing.',
  42501: 'You do not have permission to do that. Try signing in again.',
  PGRST301: 'Your session has expired. Please sign in again.',
  PGRST116: 'That record could not be found.',
}

export function toAppError(e) {
  if (e instanceof AppError) return e
  const msg = String(e?.message ?? e ?? '')
  // "fetch failed: …" is how Expo's fetch words every connection problem on the phone.
  const network =
    (e?.name === 'TypeError' && /fetch|network|load failed/i.test(msg)) ||
    /Failed to fetch|fetch failed|NetworkError|Load failed|network request failed/i.test(msg)
  if (network || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return new AppError("Can't reach the server. Check your internet connection. Nothing was saved yet.", { isNetwork: true, cause: e })
  }
  // The sleep quality columns arrive with 0033: saving them before it has run names a column PostgREST does not know.
  if (e?.code === 'PGRST204' && /'(sleep_quality|sleep_latency_minutes|awakenings|awake_minutes|refreshed|sleep_disturbances|sleep_environment)'/.test(msg)) {
    return new AppError('Your database does not have the sleep quality fields yet. In Supabase → SQL Editor, run supabase/migrations/0033_sleep_quality.sql once, then reload. Clear those fields to save the rest.', { code: e.code, cause: e })
  }
  if (e?.code === 'PGRST204' && /'(mood|stress|motivation|wellbeing|mood_tags)'/.test(msg)) {
    return new AppError('Your database does not have the wellness fields yet. In Supabase → SQL Editor, run supabase/migrations/0034_health_wellness.sql once, then reload.', { code: e.code, cause: e })
  }
  if (e?.code === 'PGRST204' && /'(set_type|superset)'/.test(msg)) {
    return new AppError(`Set types and supersets could not be saved. ${SET_TYPES_MISSING} To save the workout without them, set every set to Normal and split the supersets.`, { code: e.code, cause: e })
  }
  if (e?.code === 'PGRST205' || e?.code === '42P01') return new AppError(missingTableMessage(e), { code: e.code, cause: e })
  if (e?.code && PG[e.code]) return new AppError(PG[e.code], { code: e.code, cause: e })
  if (/JWT|token.*expired/i.test(msg)) return new AppError('Your session has expired. Please sign in again.', { code: 'jwt', cause: e })
  return new AppError(e?.userMessage ?? (msg && msg.length < 160 ? msg : 'Something went wrong. Please try again.'), {
    code: e?.code,
    cause: e,
  })
}

// Module locks, for the server runner. It reads with the service role, so no row-level policy stands between it and a locked module, and the one thing
// it writes such data into is a report note. With Finance locked and Journal & notes not, a month-end report would put the finance figures where a
// session that never entered the PIN can read them (and that session can create the routine itself). The rows of a locked module are therefore not
// loaded in that case: the routine is skipped here, unclaimed, and the app runs it once the person has unlocked.
// The whole-app lock closes notes together with finance on the server, so nothing changes for it.

/** The same lists as LOCKABLE_MODULES in packages/core/src/moduleLocks.js (a test compares them). */
export const LOCKED_TABLES = {
  finance: ['transactions', 'budgets', 'savings_goals', 'recurring_rules'],
  notes: ['notes', 'journal_entries'],
  health: ['health_logs', 'body_measurements', 'sleep_sessions'],
  fitness: ['workouts', 'exercise_logs'],
  nutrition: ['food_logs', 'nutrition_settings', 'water_logs'],
  jobs: ['job_applications', 'application_history', 'interview_events'],
}

/** The tables the server must not read for a person with these lock settings (a user_security row, or null). */
export function withheldTables(security) {
  if (!security?.app_lock_enabled || security.lock_scope !== 'modules') return new Set()
  const locked = security.locked_modules ?? []
  if (locked.includes('notes')) return new Set()
  return new Set(locked.flatMap((m) => LOCKED_TABLES[m] ?? []))
}

/**
 * The `db` of serverAutomation.js, refusing to list a withheld table. The executor skips a routine whose data could not be loaded.
 * @param loadSecurity (userId) => Promise<user_security row | null>   read once per person per run; if it fails, nothing is listed
 */
export function respectModuleLocks(db, loadSecurity) {
  const cache = new Map()
  const withheld = (userId) => {
    if (!cache.has(userId)) cache.set(userId, Promise.resolve(loadSecurity(userId)).then(withheldTables))
    return cache.get(userId)
  }
  return {
    ...db,
    async list(table, userId) {
      if ((await withheld(userId)).has(table)) throw Object.assign(new Error(`${table} is locked`), { code: 'module_locked' })
      return db.list(table, userId)
    },
  }
}

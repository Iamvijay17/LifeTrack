// Module locks, for the server runner. It reads with the service role, so no row-level policy stands between it and a locked module, and the one thing
// it writes such data into is a report note. With Finance locked and Journal & notes not, a month-end report would put the finance figures where a
// session that never entered the PIN can read them (and that session can create the routine itself). The rows of a locked module are therefore not
// loaded in that case: the routine is skipped here, unclaimed, and the app runs it once the person has unlocked.
// The whole-app lock closes notes together with finance on the server, so nothing changes for it.
//
// A health trigger is different: its figures go into tasks, reminders and notifications, which no lock covers. So while Health is locked, such a
// routine is not even listed, whatever the Journal & notes lock says.
import { triggerPrivateTables } from '../_shared/auto/automation.js'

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
  return security?.locked_modules?.includes('notes') ? new Set() : lockedTables(security)
}
const lockedTables = (security) => {
  if (!security?.app_lock_enabled || security.lock_scope !== 'modules') return new Set()
  return new Set((security.locked_modules ?? []).flatMap((m) => LOCKED_TABLES[m] ?? []))
}

/**
 * The `db` of serverAutomation.js, refusing to list a withheld table. The executor skips a routine whose data could not be loaded.
 * @param loadSecurity (userId) => Promise<user_security row | null>   read once per person per run; if it fails, nothing is listed
 */
export function respectModuleLocks(db, loadSecurity) {
  const cache = new Map()
  const locksOf = (userId) => {
    if (!cache.has(userId)) cache.set(userId, Promise.resolve(loadSecurity(userId)).then((s) => ({ withheld: withheldTables(s), locked: lockedTables(s) })))
    return cache.get(userId)
  }
  return {
    ...db,
    async list(table, userId) {
      const { withheld, locked } = await locksOf(userId)
      if (withheld.has(table)) throw Object.assign(new Error(`${table} is locked`), { code: 'module_locked' })
      const rows = await db.list(table, userId)
      if (table !== 'automation_workflows' || !locked.size) return rows
      return rows.filter((w) => !triggerPrivateTables(w).some((t) => locked.has(t)))
    },
  }
}

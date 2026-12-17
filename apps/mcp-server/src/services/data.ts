// One person's data for one request. It reuses the app's own data adapter, domain operations and Zod schemas, so a write made through MCP goes through
// the same code as one made in the web app, under the same row-level security.
import type { PostgrestClient } from '@supabase/postgrest-js'
import { createSupabaseAdapter } from '@lifetrack/data/supabaseAdapter'
import { withSchemaValidation } from '@lifetrack/data/validatingAdapter'
import { createApi } from '@lifetrack/data/api'
import { toAppError } from '@lifetrack/data/errors'
import { insertSchemas, updateSchemas } from '@lifetrack/schemas'

export type Row = Record<string, any>

/** What the app lock and module locks (0012, 0015) can close, and which tables each closes. */
export type LockModule = 'finance' | 'health' | 'fitness' | 'jobs'
export const LOCKS: Record<LockModule, { gatedByAppLock: boolean; label: string; tables: string[] }> = {
  finance: { gatedByAppLock: true, label: 'Finance', tables: ['transactions', 'budgets', 'savings_goals', 'recurring_rules'] },
  health: { gatedByAppLock: false, label: 'Sleep & Health', tables: ['health_logs', 'body_measurements', 'sleep_sessions'] },
  fitness: { gatedByAppLock: false, label: 'Gym & Fitness', tables: ['workouts', 'exercise_logs'] },
  jobs: { gatedByAppLock: false, label: 'Job Switch', tables: ['job_applications', 'application_history', 'interview_events'] },
}
// Water entries follow the nutrition lock in the database; they are read here only to total a day's water.
const WATER_LOCK = { gatedByAppLock: false, key: 'nutrition' }

const DEFAULT_SETTINGS = {
  timezone: 'Asia/Kolkata', currency: 'INR', week_starts_on: 1, daily_study_target_minutes: 0, monthly_budget_paise: 0, water_goal_ml: 2500,
  steps_goal: 8000, habit_prefs: {}, workout_plan: {},
} as Row

const unwrap = <T>({ data, error }: { data: T; error: unknown }): T => {
  if (error) throw toAppError(error)
  return data
}

export function createUserData(client: PostgrestClient) {
  const adapter = withSchemaValidation(createSupabaseAdapter(client), { insertSchemas, updateSchemas }) as ReturnType<typeof createSupabaseAdapter> & {
    [key: string]: any
  }
  const cache = new Map<string, Promise<Row[]>>()
  const peeked = new Map<string, Row[]>()
  const lockState = new Map<string, Promise<boolean>>()
  /** Modules that were asked for and are locked: reported with the answer, so an empty list is never mistaken for "you have none". */
  const lockedSeen = new Set<string>()

  const open = (key: string, gatedByAppLock: boolean) => {
    let answer = lockState.get(key)
    if (!answer) {
      answer = Promise.resolve(client.rpc('module_session_open', { p_module: key, p_gated_in_app: gatedByAppLock })).then((r) => unwrap(r) === true)
      lockState.set(key, answer)
    }
    return answer
  }
  const isLocked = async (module: LockModule) => !(await open(module, LOCKS[module].gatedByAppLock))
  const lockOf = (table: string) => (Object.keys(LOCKS) as LockModule[]).find((m) => LOCKS[m].tables.includes(table))

  /** True when the table's module is closed to this connection (and notes it). */
  async function closed(table: string) {
    const module = lockOf(table)
    if (module) {
      if (!(await isLocked(module))) return false
      lockedSeen.add(LOCKS[module].label)
      return true
    }
    if (table === 'water_logs' && !(await open(WATER_LOCK.key, WATER_LOCK.gatedByAppLock))) {
      lockedSeen.add('Nutrition (drink entries, so water totals may be low)')
      return true
    }
    return false
  }

  /** Every row of a table (the same paging loader the web app uses). */
  function rows(table: string): Promise<Row[]> {
    let value = cache.get(table)
    if (!value) {
      value = closed(table).then((is) => (is ? [] : (adapter.list(table) as Promise<Row[]>)))
      cache.set(table, value)
    }
    return value
  }

  /** A filtered read, for tools that only need a slice. `build` narrows the query. */
  async function query(table: string, build: (q: any) => any, columns = '*'): Promise<Row[]> {
    if (await closed(table)) return []
    return unwrap(await build(client.from(table).select(columns))) as Row[]
  }

  const one = async (table: string, id: string): Promise<Row | null> => ((await closed(table)) ? null : ((await adapter.get(table, id)) as Row | null))

  async function settings(): Promise<Row> {
    const [row] = await rows('user_settings')
    return { ...DEFAULT_SETTINGS, ...(row ?? {}) }
  }

  // The store the shared domain operations expect, over the adapter. `peek` only sees what a tool loaded for it.
  const store = {
    // As the web store does: one row gives back one row, a list gives back a list.
    insert: async (table: string, row: Row | Row[]) => (Array.isArray(row) ? adapter.insert(table, row) : (await adapter.insert(table, [row]))[0]),
    update: (table: string, id: string, patch: Row) => adapter.update(table, id, patch),
    upsert: async (table: string, row: Row, opts?: { onConflict?: string }) => (await adapter.upsert(table, [row], opts))[0],
    remove: (table: string, id: string) => adapter.remove(table, id),
    removeMany: (table: string, ids: string[]) => adapter.removeMany(table, ids),
    rpc: (name: string, args: Row) => adapter.rpc(name, args),
    peek: (table: string) => peeked.get(table) ?? [],
    patch: () => {},
    patchGroup: () => {},
    load: rows,
    refetch: rows,
  }

  return {
    rows,
    query,
    one,
    settings,
    isLocked,
    /** Drink entries follow the nutrition lock, which is not one of the modules above. */
    waterOpen: () => open(WATER_LOCK.key, WATER_LOCK.gatedByAppLock),
    lockedSeen,
    adapter,
    api: createApi(store) as Record<string, (...args: any[]) => any>,
    /** Puts rows where a domain operation will look for them. */
    preload: (table: string, list: Row[]) => peeked.set(table, list),
  }
}
export type UserData = ReturnType<typeof createUserData>

import { QueryClient } from '@tanstack/react-query'
import { createApi, withSchemaValidation } from '@lifetrack/data'
import { ALL_TABLES, DEFAULTS } from '@lifetrack/constants/schema'
import { insertSchemas, updateSchemas } from '@lifetrack/schemas'
import { createQueryStore, tableKey, type DbAdapter } from '../src/data/queryStore'

/** In-memory Postgres stand-in with the unique constraints the real schema has. */
export function fakeDb() {
  const tables: Record<string, any[]> = {}
  let n = 0
  const newId = () => { n++; return crypto.randomUUID() }
  const rows = (t: string) => (tables[t] ??= [])
  const dup = () => Object.assign(new Error('duplicate key'), { code: '23505' })
  const raw: DbAdapter = {
    async list(t) { return rows(t).map((r) => ({ ...r })) },
    async insert(t, input) {
      return input.map((r) => {
        if (t === 'tasks' && r.series_id && rows(t).some((x) => x.series_id === r.series_id && x.due_date === r.due_date)) throw dup()
        if (t === 'transactions' && r.recurring_rule_id && rows(t).some((x) => x.recurring_rule_id === r.recurring_rule_id && x.recurring_date === r.recurring_date)) throw dup()
        const row = { ...(DEFAULTS as any)[t], id: newId(), user_id: 'u1', created_at: `2026-11-0${1 + (n % 5)}T00:00:00Z`, ...r } as any
        rows(t).push(row); return { ...row }
      })
    },
    async update(t, id, patch) { const r = rows(t).find((x) => x.id === id); if (!r) throw new Error('not found'); Object.assign(r, patch); return { ...r } },
    async upsert(t, input, opts) {
      const cols = (opts?.onConflict ?? 'id').split(',')
      return input.map((raw) => {
        const r: Record<string, any> = { user_id: 'u1', ...raw } // the real adapter stamps user_id before the conflict check
        const ex = rows(t).find((x) => cols.every((c) => x[c] === r[c]))
        if (ex) { Object.assign(ex, r); return { ...ex } }
        const row = { ...(DEFAULTS as any)[t], id: newId(), ...r } as any
        rows(t).push(row); return { ...row }
      })
    },
    async rpc(fn, args: any) { // the atomic counters of migration 0006
      if (fn === 'add_water') {
        const ex = rows('health_logs').find((x) => x.log_date === args.p_date)
        if (ex) { ex.water_ml = Math.max(0, ex.water_ml + args.p_ml); return { ...ex } }
        const row = { ...(DEFAULTS as any).health_logs, id: newId(), user_id: 'u1', log_date: args.p_date, water_ml: Math.max(0, args.p_ml) } as any
        rows('health_logs').push(row); return { ...row }
      }
      if (fn === 'log_water' || fn === 'delete_water_log') { // migration 0009: the entry and health_logs.water_ml change together
        const add = (date: string, ml: number) => {
          const ex = rows('health_logs').find((x) => x.log_date === date)
          if (ex) { ex.water_ml = Math.max(0, ex.water_ml + ml); return { ...ex } }
          const row = { ...(DEFAULTS as any).health_logs, id: newId(), user_id: 'u1', log_date: date, water_ml: Math.max(0, ml) } as any
          rows('health_logs').push(row); return { ...row }
        }
        if (fn === 'log_water') {
          const entry = { ...(DEFAULTS as any).water_logs, id: newId(), user_id: 'u1', log_date: args.p_date, log_time: args.p_time ?? null, amount_ml: args.p_ml }
          rows('water_logs').push(entry)
          return { entry: { ...entry }, health: add(args.p_date, args.p_ml) }
        }
        const found = rows('water_logs').find((x) => x.id === args.p_id)
        if (!found) throw new Error('water entry not found')
        tables.water_logs = rows('water_logs').filter((x) => x.id !== args.p_id)
        return add(found.log_date, -found.amount_ml)
      }
      if (fn === 'update_water_log') { // migration 0034
        const entry = rows('water_logs').find((x) => x.id === args.p_id)
        if (!entry) throw new Error('water entry not found')
        const health = rows('health_logs').find((x) => x.log_date === entry.log_date)!
        health.water_ml = Math.max(0, health.water_ml + args.p_ml - entry.amount_ml)
        Object.assign(entry, { amount_ml: args.p_ml, log_time: args.p_time ?? null })
        return { entry: { ...entry }, health: { ...health } }
      }
      if (fn === 'add_savings') {
        const ex = rows('savings_goals').find((x) => x.id === args.p_goal)
        if (!ex) throw new Error('Savings goal not found.')
        ex.saved_paise += args.p_paise; return { ...ex }
      }
      if (fn === 'replace_exercise_logs') {
        tables.exercise_logs = rows('exercise_logs').filter((x) => x.workout_id !== args.p_workout)
        const fresh = args.p_sets.map((x: any) => ({ ...(DEFAULTS as any).exercise_logs, id: newId(), user_id: 'u1', ...x, workout_id: args.p_workout }))
        fresh.forEach((r: any) => rows('exercise_logs').push(r))
        return fresh.map((r: any) => ({ ...r }))
      }
      throw new Error(`unknown function ${fn}`)
    },
    async remove(t, id) { tables[t] = rows(t).filter((x) => x.id !== id) },
    async removeMany(t, ids) { tables[t] = rows(t).filter((x) => !ids.includes(x.id)) },
  }
  return { tables, raw }
}
// Starts like a fresh account whose screens have already fetched their (empty) tables: the store only patches tables that were fetched,
// as a screen's useQuery does before anything can be written from it (see queryStore.test.ts for a write to a never-fetched table).
export const setup = () => {
  const { tables, raw } = fakeDb()
  const db = withSchemaValidation(raw, { insertSchemas, updateSchemas }) as DbAdapter
  const qc = new QueryClient()
  for (const t of ALL_TABLES) qc.setQueryData(tableKey(t), [])
  const store = createQueryStore(db, qc)
  return { tables, store, api: createApi(store as any) }
}

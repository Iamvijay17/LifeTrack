// GENERATED from packages/data/src/serverDb.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// The database access of the `run-automations` Edge Function: the `db` interface of serverAutomation.js over a supabase-js client that uses the
// SERVICE ROLE key. That key bypasses Row Level Security, so every query here names the person it is for (`user_id`) and nothing returns another
// person's rows to the executor. It never reads the rows of a person who has no routine switched on, except to fetch their settings.
const PAGE = 1000
// Stable paging order per table, as in supabaseAdapter.js (application_history has changed_at, not created_at). Ordering by a column a table does
// not have fails the whole load, and the executor then skips every routine that reads it.
const ORDER_COLUMN = { application_history: 'changed_at' }
const SLICE = 150 // ids per `in (...)` request, so the URL stays short

/** supabase-js returns { error } instead of throwing; the executor looks at `.code` (23505 = "already claimed"), so keep it. */
function must({ data, error }) {
  if (error) throw Object.assign(new Error(error.message || 'Database error'), { code: error.code, details: error.details })
  return data
}
const slices = (ids) => Array.from({ length: Math.ceil(ids.length / SLICE) }, (_, i) => ids.slice(i * SLICE, (i + 1) * SLICE))

/** @param sb a supabase-js client created with the service role key */
export function createServerDb(sb) {
  /** Pages through every row (PostgREST stops at 1000 per request) in a stable order. */
  async function all(build) {
    const rows = []
    for (let from = 0; ; from += PAGE) {
      const page = must(await build().range(from, from + PAGE - 1))
      rows.push(...page)
      if (page.length < PAGE) return rows
    }
  }
  return {
    list: (table, userId) => all(() => sb.from(table).select('*').eq('user_id', userId).order(ORDER_COLUMN[table] ?? 'created_at', { ascending: true }).order('id')),
    insert: async (table, row) => must(await sb.from(table).insert(row).select().single()),
    update: async (table, id, userId, patch) => must(await sb.from(table).update(patch).eq('id', id).eq('user_id', userId).select().single()),
    /** The same write, only if the row is still as it was read (`updated_at`). Null when somebody else changed it first. */
    updateIf: async (table, id, userId, patch, updatedAt) => must(await sb.from(table).update(patch).eq('id', id).eq('user_id', userId).eq('updated_at', updatedAt).select())[0] ?? null,
    upsert: async (table, row) => must(await sb.from(table).upsert(row, { onConflict: 'user_id' }).select().single()),
    listEnabledWorkflows: () => all(() => sb.from('automation_workflows').select('*').eq('enabled', true).order('id')),
    async listSettings(userIds) {
      const out = new Map()
      for (const part of slices(userIds)) {
        for (const r of must(await sb.from('user_settings').select('user_id,timezone,week_starts_on,currency,automation_prefs').in('user_id', part))) out.set(r.user_id, r)
      }
      return out
    },
    async recentSlotKeys(workflowIds, sinceIso) {
      const out = new Set()
      for (const part of slices(workflowIds)) {
        for (const r of must(await sb.from('automation_executions').select('workflow_id,dedupe_key').in('workflow_id', part).gte('created_at', sinceIso))) {
          if (String(r.dedupe_key ?? '').startsWith('slot:')) out.add(`${r.workflow_id}|${r.dedupe_key}`)
        }
      }
      return out
    },
    async usersWithOpenRuns(userIds, sinceIso) {
      const out = new Set()
      for (const part of slices(userIds)) {
        for (const r of must(await sb.from('automation_executions').select('user_id').in('user_id', part).in('status', ['pending', 'running']).gte('created_at', sinceIso))) out.add(r.user_id)
        for (const r of must(await sb.from('automation_executions').select('user_id').in('user_id', part).eq('status', 'failed').eq('retryable', true).gte('created_at', sinceIso))) out.add(r.user_id)
      }
      return out
    },
  }
}

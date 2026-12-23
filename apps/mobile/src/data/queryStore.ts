import type { QueryClient } from '@tanstack/react-query'
import type { SavedCopy } from './savedCopy'

// Cache/mutation layer for mobile: implements the store contract that @lifetrack/data's createApi() expects
// (insert, update, upsert, remove, removeMany, peek, load, refetch) on top of TanStack Query.
// Supabase stays the source of truth; the cache is in-memory only and is updated from confirmed responses. What the phone saved from last time
// (`saved`, see savedCopy.ts) lies beside it: `peek` never returns it, `shown` does.

export interface Row { id: string; [k: string]: unknown }
export interface DbAdapter {
  list(table: string): Promise<Row[]>
  insert(table: string, rows: Record<string, unknown>[]): Promise<Row[]>
  update(table: string, id: string, patch: Record<string, unknown>): Promise<Row>
  upsert(table: string, rows: Record<string, unknown>[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }): Promise<Row[]>
  remove(table: string, id: string): Promise<void>
  removeMany(table: string, ids: string[]): Promise<void>
  rpc(fn: string, args: Record<string, unknown>): Promise<any>
}

export const tableKey = (table: string) => ['table', table] as const
// Tables that database triggers write to as a side effect of writing another table.
const TRIGGER_TARGETS: Record<string, string[]> = { job_applications: ['application_history'] }

export function createQueryStore(db: DbAdapter, qc: QueryClient, saved?: SavedCopy) {
  const rows = (t: string) => qc.getQueryData<Row[]>(tableKey(t)) ?? []
  // A table that was never fetched is left alone: seeding it with just the written rows made it look loaded (load() then skipped the fetch
  // and screens showed only those rows). Its first fetch brings everything, the new rows included.
  // What is on screen from the saved copy meanwhile does follow the write.
  const change = (t: string, fn: (rows: Row[]) => Row[]) => {
    if (qc.getQueryData(tableKey(t)) === undefined) saved?.changed(t, fn)
    else qc.setQueryData<Row[]>(tableKey(t), (cur = []) => fn(cur))
  }
  const merge = (t: string, incoming: Row[]) => change(t, (cur) => {
    const next = [...cur]
    for (const r of incoming) {
      const i = next.findIndex((x) => x.id === r.id)
      if (i >= 0) next[i] = r
      else next.push(r)
    }
    return next
  })
  const drop = (t: string, ids: string[]) => {
    const s = new Set(ids)
    change(t, (cur) => cur.filter((r) => !s.has(r.id)))
  }
  const afterWrite = (t: string) => { for (const x of TRIGGER_TARGETS[t] ?? []) qc.invalidateQueries({ queryKey: tableKey(x) }) }
  const fetchTable = (t: string) => qc.fetchQuery({ queryKey: tableKey(t), queryFn: () => db.list(t), staleTime: 0 })
  const one = <T>(input: unknown, out: T[]) => (Array.isArray(input) ? out : out[0])

  return {
    /** The rows the server has confirmed since the app was opened. For anything that acts by itself. */
    peek: rows,
    /** The rows on screen: the server's or, until it has answered, the saved copy. For something the person asked for by tapping on what they see. */
    shown: (t: string) => qc.getQueryData<Row[]>(tableKey(t)) ?? saved?.get(t)?.rows ?? [],
    load: (t: string) => (qc.getQueryData(tableKey(t)) ? Promise.resolve() : fetchTable(t).then(() => undefined)),
    /** The row as the server has it now, for an action that carries over more of it than the person changed. Waits for the first download. */
    async current(t: string, row: Row) {
      if (qc.getQueryData(tableKey(t)) === undefined) await fetchTable(t)
      return rows(t).find((r) => r.id === row.id) ?? row
    },
    refetch: (t: string) => fetchTable(t).then(() => undefined),
    async insert(t: string, input: Record<string, unknown> | Record<string, unknown>[]) {
      const out = await db.insert(t, Array.isArray(input) ? input : [input])
      merge(t, out); afterWrite(t)
      return one(input, out)
    },
    async update(t: string, id: string, patch: Record<string, unknown>) {
      const row = await db.update(t, id, patch)
      merge(t, [row]); afterWrite(t)
      return row
    },
    async upsert(t: string, input: Record<string, unknown> | Record<string, unknown>[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) {
      const out = await db.upsert(t, Array.isArray(input) ? input : [input], opts)
      merge(t, out); afterWrite(t)
      return one(input, out)
    },
    /** Runs a database function (atomic counters / multi-row replacement) and returns its result. */
    rpc: (fn: string, args: Record<string, unknown>) => db.rpc(fn, args),
    /** Put rows the server already confirmed into the cache. */
    patch: (t: string, incoming: Row[]) => merge(t, incoming),
    /** Replace the cached rows matching `drop` with `incoming` (for operations that rewrite a group of rows atomically). */
    patchGroup: (t: string, drop: (r: Row) => boolean, incoming: Row[]) => {
      change(t, (cur) => [...cur.filter((r) => !drop(r)), ...incoming])
    },
    async remove(t: string, id: string) { await db.remove(t, id); drop(t, [id]) },
    async removeMany(t: string, ids: string[]) { await db.removeMany(t, ids); drop(t, ids) },
    /**
     * Re-pull every table that has been loaded (focus / reconnect / realtime catch-up).
     * With `maxAgeMs`, a table fetched more recently than that, or being fetched right now, is left alone: the foreground, the realtime
     * connection and TanStack's own focus refetch all ask at about the same moment, and each ask used to download every table again.
     */
    refetchLoaded: (maxAgeMs?: number) =>
      qc.invalidateQueries({
        queryKey: ['table'],
        ...(maxAgeMs === undefined ? {} : { predicate: (q) => q.state.fetchStatus !== 'fetching' && Date.now() - q.state.dataUpdatedAt >= maxAgeMs }),
      }),
    invalidate: (t: string) => qc.invalidateQueries({ queryKey: tableKey(t) }),
  }
}
export type QueryStore = ReturnType<typeof createQueryStore>

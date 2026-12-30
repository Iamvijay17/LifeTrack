import type { QueryClient } from '@tanstack/react-query'
import { rowKey } from '@lifetrack/core/offlineSync'
import { toAppError } from '@lifetrack/data'
import { uid } from '@lifetrack/utils'
import type { Downloads } from './downloads'
import type { SavedCopy } from './savedCopy'
import type { Change, Confirmed, Opts, Sync } from './sync'

// Cache/mutation layer for mobile: implements the store contract that @lifetrack/data's createApi() expects
// (insert, update, upsert, remove, removeMany, peek, load, refetch) on top of TanStack Query.
// Supabase stays the source of truth; the cache is in-memory only and is updated from confirmed responses. Two things lie beside it, never in it:
//  · what the phone saved from last time (`saved`, see savedCopy.ts): `peek` never returns it, `shown` does;
//  · the changes that wait for a connection (`later`, see sync.ts): both return them laid over the rows.

export interface Row { id: string; [k: string]: unknown }
type Input = Record<string, unknown>
interface UpsertOpts { onConflict?: string; ignoreDuplicates?: boolean }
export interface DbAdapter {
  list(table: string): Promise<Row[]>
  insert(table: string, rows: Input[], opts?: Opts): Promise<Row[]>
  update(table: string, id: string, patch: Input, opts?: Opts): Promise<Row>
  upsert(table: string, rows: Input[], opts?: UpsertOpts & Opts): Promise<Row[]>
  remove(table: string, id: string, opts?: Opts): Promise<void>
  removeMany(table: string, ids: string[], opts?: Opts): Promise<void>
  rpc(fn: string, args: Input): Promise<unknown>
}
/** What the store needs of the changes that wait for a connection. */
export type Later = Pick<Sync, 'holds' | 'save' | 'overlay' | 'isDown' | 'whileUp'>

export const tableKey = (table: string) => ['table', table] as const
// Tables that database triggers write to as a side effect of writing another table.
const TRIGGER_TARGETS: Record<string, string[]> = { job_applications: ['application_history'] }
/** For how long an action waits for the first download of a table before it goes by what is on the screen. */
const CURRENT_WAIT_MS = 10_000
const older = (a: Row, b: Row) => Date.parse(String(a.updated_at)) < Date.parse(String(b.updated_at))

export function createQueryStore(db: DbAdapter, qc: QueryClient, saved?: SavedCopy, later?: Later, downloads?: Downloads) {
  const over = (t: string, rows: Row[]) => later?.overlay(t, rows) ?? rows
  const loaded = (t: string) => qc.getQueryData<Row[]>(tableKey(t))
  const rows = (t: string) => { const now = loaded(t); return now ? over(t, now) : [] }
  const shown = (t: string) => over(t, loaded(t) ?? saved?.get(t)?.rows ?? [])
  const see = (t: string, id: string) => shown(t).find((r) => r.id === id)
  // A table that was never fetched is left alone: seeding it with just the written rows made it look loaded (load() then skipped the fetch
  // and screens showed only those rows). Its first fetch brings everything, the new rows included.
  // What is on screen from the saved copy meanwhile does follow the write.
  // `updatedAt`: when the whole table was downloaded, if that is to stay as it was.
  const change = (t: string, fn: (rows: Row[]) => Row[], updatedAt?: number) => {
    downloads?.confirmed(t, fn)
    if (loaded(t) === undefined) saved?.changed(t, fn)
    else qc.setQueryData<Row[]>(tableKey(t), (cur = []) => fn(cur), { updatedAt })
  }
  const merged = (incoming: Row[]) => (cur: Row[]) => {
    const next = [...cur]
    for (const r of incoming) {
      const i = next.findIndex((x) => x.id === r.id)
      if (i < 0) next.push(r)
      else if (!older(r, next[i]!)) next[i] = r // an answer that was overtaken by a newer version of the row does not put the old one back
    }
    return next
  }
  const without = (ids: string[]) => {
    const s = new Set(ids)
    return (cur: Row[]) => cur.filter((r) => !s.has(r.id))
  }
  const merge = (t: string, incoming: Row[]) => change(t, merged(incoming))
  const drop = (t: string, ids: string[]) => change(t, without(ids))
  const afterWrite = (t: string) => { for (const x of TRIGGER_TARGETS[t] ?? []) qc.invalidateQueries({ queryKey: tableKey(x) }) }
  const fetchTable = (t: string) => qc.fetchQuery({ queryKey: tableKey(t), queryFn: () => db.list(t), staleTime: 0 })
  const one = <T>(input: unknown, out: T[]) => (Array.isArray(input) ? out : out[0])
  /** Null: there was no answer, and the changes are kept on the phone until they can be sent. */
  const send = <T>(t: string, changes: () => Change[], request: (opts: Opts) => Promise<T>): Promise<T | null> =>
    later?.holds(t) ? later.save(changes, request) : request({})
  const removal = (t: string, id: string): Change => ({ table: t, kind: 'remove', rowId: id, base: see(t, id) ?? null })

  return {
    /** The rows the server has confirmed since the app was opened, with the person's own changes that still wait. For anything that acts by itself. */
    peek: rows,
    /** The rows on screen: the server's or, until it has answered, the saved copy. For something the person asked for by tapping on what they see. */
    shown,
    load: (t: string) => (loaded(t) ? Promise.resolve() : fetchTable(t).then(() => undefined)),
    /**
     * The row as the server has it now, for an action that carries over more of it than the person changed. Waits for the first download, unless the action
     * can do without a connection and there is none: then it is the row on the screen, and what was carried over is looked at again when the change is sent.
     */
    async current(t: string, row: Row) {
      if (loaded(t) === undefined) {
        if (!later?.holds(t)) await fetchTable(t)
        else if (!later.isDown()) await later.whileUp(fetchTable(t), CURRENT_WAIT_MS).catch((e) => { if (!toAppError(e).isNetwork) throw e })
      }
      return see(t, row.id) ?? row
    },
    refetch: (t: string) => fetchTable(t).then(() => undefined),
    /** `opts`: the row is the next occurrence of that task (see setTaskStatus in @lifetrack/data); if it has to wait, it is made afresh when it is sent. */
    async insert(t: string, input: Input | Input[], opts: { copyOf?: string; today?: string } = {}) {
      const list = Array.isArray(input) ? input : [input]
      // An id made here is how a new row is recognised if it is sent a second time, because the answer to the first got lost.
      const sent = later?.holds(t) ? list.map((r) => ({ ...r, id: (r.id as string | undefined) ?? uid() })) : (list as Row[])
      const out = await send(t, () => [{ table: t, kind: 'insert', rowId: sent.length === 1 ? sent[0]!.id : undefined, rows: sent, ...opts }], (o) => db.insert(t, sent, o))
      if (out) { merge(t, out); afterWrite(t) }
      return one(input, out ?? sent.map((r) => see(t, r.id) ?? r))
    },
    async update(t: string, id: string, patch: Input) {
      const row = await send(t, () => [{ table: t, kind: 'update', rowId: id, patch, base: see(t, id) ?? null }], (o) => db.update(t, id, patch, o))
      if (row) { merge(t, [row]); afterWrite(t) }
      return row ?? see(t, id) ?? { ...patch, id }
    },
    async upsert(t: string, input: Input | Input[], opts?: UpsertOpts) {
      const list = Array.isArray(input) ? input : [input]
      const keys = (opts?.onConflict ?? '').split(',').filter(Boolean)
      const ids = list.map((r) => (r.id as string | undefined) ?? uid())
      // One change per row, each with the row it will meet on the server as far as the phone knows it.
      const changes = () => list.map((r, i): Change => {
        const key = rowKey(keys, r)
        const base = shown(t).find((x) => (key === null ? x.id === ids[i] : rowKey(keys, x) === key)) ?? null
        const id = base?.id ?? ids[i]!
        return { table: t, kind: 'upsert', rowId: id, rows: [{ ...r, id }], keys, ignoreDuplicates: !!opts?.ignoreDuplicates, base }
      })
      const out = await send(t, changes, (o) => db.upsert(t, list, { ...opts, ...o }))
      if (out) { merge(t, out); afterWrite(t) }
      return one(input, out ?? changes().map((c) => c.base ?? c.rows![0])) // kept: the row it changed is the one on the screen by now
    },
    /** Runs a database function (atomic counters / multi-row replacement) and returns its result. */
    rpc: (fn: string, args: Input) => db.rpc(fn, args),
    /** Put rows the server already confirmed into the cache. */
    patch: (t: string, incoming: Row[]) => merge(t, incoming),
    /** Replace the cached rows matching `drop` with `incoming` (for operations that rewrite a group of rows atomically). */
    patchGroup: (t: string, drop: (r: Row) => boolean, incoming: Row[]) => {
      change(t, (cur) => [...cur.filter((r) => !drop(r)), ...incoming])
    },
    async remove(t: string, id: string) {
      if (await send(t, () => [removal(t, id)], (o) => db.remove(t, id, o).then(() => true))) drop(t, [id])
    },
    async removeMany(t: string, ids: string[]) {
      if (await send(t, () => ids.map((id) => removal(t, id)), (o) => db.removeMany(t, ids, o).then(() => true))) drop(t, ids)
    },
    /** The server took a change that had waited. The table itself is as old as it was: it still wants the refresh that is due after a time without connection. */
    confirmed(t: string, { rows: incoming, removedIds }: Confirmed) {
      change(t, (cur) => merged(incoming)(without(removedIds)(cur)), qc.getQueryState(tableKey(t))?.dataUpdatedAt)
      afterWrite(t)
    },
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

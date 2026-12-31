import { getUserId } from './session'
import { AppError, toAppError } from './errors'
import { ALL_TABLES } from '@lifetrack/constants/schema'
import { listPageSupabase } from './pagedQuery'

// Stable paging order per table (application_history has changed_at, not created_at).
const ORDER_COLUMN = { application_history: 'changed_at' }
const PAGE = 1000 // PostgREST returns at most 1000 rows per request: page through everything.
const DELETE_SLICE = 100 // ids per delete request (~4 KB of URL)

// `status` goes along: a gateway's error page has no code, and only the status says that it is a hiccup and not a refusal (see classifyError).
const check = ({ data, error, status }) => {
  if (error) throw toAppError(status ? Object.assign(error, { status }) : error)
  return data
}
/** `signal`: a request its caller has given up on is cut off, so that it cannot arrive later and undo something newer. */
const until = (signal, query) => (signal ? query.abortSignal(signal) : query)
// A row that Row Level Security lets you see but not delete (a module locked by another device or the server's auto-lock) makes a delete
// report 0 rows instead of an error. Anything the delete did not return is looked up again: still there means it was refused.
const NOT_DELETED = () => new AppError('This could not be deleted. It may be locked: unlock it and try again.', { code: '42501' })
const confirmDeleted = async (supabase, table, asked, deleted, signal) => {
  if (deleted.length >= asked.length) return
  const done = new Set(deleted.map((r) => r.id))
  const missing = asked.filter((id) => !done.has(id))
  const left = check(await until(signal, supabase.from(table).select('id').in('id', missing)))
  if (left.length) throw NOT_DELETED()
}
const CONFLICT = () => new AppError('This record was changed somewhere else.', { code: 'CONFLICT' })
const guard = async (fn) => {
  try {
    return await fn()
  } catch (e) {
    throw toAppError(e)
  }
}

/** Data adapter over a Supabase client. The client is injected so web and mobile can configure it differently. */
export const createSupabaseAdapter = (supabase) => ({
  name: 'supabase',

  list: (table) =>
    guard(async () => {
      const page = async (from) =>
        check(
          await supabase
            .from(table)
            .select('*')
            .order(ORDER_COLUMN[table] ?? 'created_at', { ascending: true })
            .order('id')
            .range(from, from + PAGE - 1),
        )
      let rows = []
      for (let tries = 0; ; ) {
        // Every page after the first starts with the last row of the one before. If it does not, a row before it was deleted or added in the meantime and
        // everything moved: the page would leave a row out, and nobody would notice. Then it starts again.
        const data = await page(Math.max(0, rows.length - 1))
        const moved = rows.length > 0 && data[0]?.id !== rows.at(-1).id
        if (moved && tries < 3) {
          tries++
          rows = []
          continue
        }
        rows = rows.concat(rows.length && !moved ? data.slice(1) : data)
        if (data.length < PAGE) break
      }
      // Offset paging while another device inserts can return a row on two pages: keep each id once so nothing is counted twice.
      const seen = new Set()
      return rows.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
    }),

  /** How many rows there are, counted by the database: what a list that must be complete is checked against. */
  count: (table) =>
    guard(async () => {
      const { count, ...answer } = await supabase.from(table).select('id', { count: 'exact' }).limit(1)
      check(answer)
      return count
    }),

  /** One bounded page of a large list (offset or cursor, sort, filters, search, count). See @lifetrack/core/pagination for the request shape. */
  listPage: (table, params) => guard(() => listPageSupabase(supabase, table, params)),

  insert: (table, rows, { as, signal } = {}) =>
    guard(async () => {
      // user_id is filled by the column default (auth.uid()) and enforced by RLS; the client never sets it. Except for a change that waited on the device
      // (`as` = whose it is): with that, the database itself refuses it when somebody else is signed in by the time it is sent.
      const list = rows.map(({ user_id: _ignored, ...r }) => (as ? { ...r, user_id: as } : r))
      return check(await until(signal, supabase.from(table).insert(list).select()))
    }),

  /** One row by id, or null. Used by the offline sync engine to look at the server's current version. */
  get: (table, id, { signal } = {}) =>
    guard(async () => check(await until(signal, supabase.from(table).select('*').eq('id', id)).maybeSingle()) ?? null),

  /** Rows matching column = value for every key of `match` (RLS already limits them to this user). */
  find: (table, match, { signal } = {}) =>
    guard(async () => {
      let q = supabase.from(table).select('*')
      for (const [k, v] of Object.entries(match)) q = q.eq(k, v)
      return check(await until(signal, q))
    }),

  // `ifUpdatedAt` makes the write conditional on the row not having changed since the caller last saw it (optimistic concurrency):
  // if it has, nothing is written and a CONFLICT error says so. The timestamp is passed back exactly as the server sent it.
  update: (table, id, patch, { ifUpdatedAt, signal } = {}) =>
    guard(async () => {
      const { user_id, id: _id, ...clean } = patch
      const change = supabase.from(table).update(clean).eq('id', id)
      if (!ifUpdatedAt) return check(await until(signal, change.select()).single())
      const rows = check(await until(signal, change.eq('updated_at', ifUpdatedAt).select()))
      if (!rows.length) throw CONFLICT()
      return rows[0]
    }),

  upsert: (table, rows, { onConflict = 'id', ignoreDuplicates = false, signal } = {}) =>
    guard(async () => {
      const list = rows.map(({ user_id: _ignored, ...r }) => r)
      return check(await until(signal, supabase.from(table).upsert(list, { onConflict, ignoreDuplicates }).select()))
    }),

  remove: (table, id, { ifUpdatedAt, signal } = {}) =>
    guard(async () => {
      const row = supabase.from(table).delete().eq('id', id)
      if (!ifUpdatedAt) return void (await confirmDeleted(supabase, table, [id], check(await until(signal, row.select('id'))), signal))
      const gone = check(await until(signal, row.eq('updated_at', ifUpdatedAt).select('id')))
      if (gone.length) return
      // Nothing deleted: the row is already gone (fine), or it changed (or is locked): the caller looks at the row to tell which.
      const left = check(await until(signal, supabase.from(table).select('id').eq('id', id)))
      if (left.length) throw CONFLICT()
    }),

  // The ids travel in the URL (`id=in.(…)`), so a long list is sent in slices: a few hundred uuids would pass the gateway's URL limit.
  removeMany: (table, ids, { signal } = {}) =>
    guard(async () => {
      for (let i = 0; i < ids.length; i += DELETE_SLICE) {
        const slice = ids.slice(i, i + DELETE_SLICE)
        await confirmDeleted(supabase, table, slice, check(await until(signal, supabase.from(table).delete().in('id', slice).select('id'))), signal)
      }
    }),

  /** Calls a database function (security invoker, so RLS still applies). */
  rpc: (name, args) => guard(async () => check(await supabase.rpc(name, args))),

  /**
   * Realtime: one channel, one binding per table. INSERT/UPDATE are filtered to this user's rows server-side.
   * DELETE can't be filtered (the old row only carries its primary key), so it is subscribed unfiltered and carries ids only.
   * `tables` narrows the subscription (default: every table): each table is three bindings the server must set up, which a phone feels.
   */
  subscribe: (onChange, onStatus, { tables = ALL_TABLES } = {}) => {
    const uid = getUserId()
    let channel = supabase.channel('lifetrack-changes')
    for (const table of tables) {
      channel = channel
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table, filter: `user_id=eq.${uid}` }, (p) => onChange(table, p))
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table, filter: `user_id=eq.${uid}` }, (p) => onChange(table, p))
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table }, (p) => onChange(table, p))
    }
    channel.subscribe((status) => onStatus?.(status))
    return () => {
      supabase.removeChannel(channel)
    }
  },
})

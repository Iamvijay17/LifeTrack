// Cloud-first data store. Supabase is the source of truth; this is an in-memory cache that is
// (a) filled from the database, (b) updated from confirmed write responses, and (c) invalidated by
// Realtime events, window focus, reconnects and a slow safety-net poll.
// Offline (see src/sync): the last rows of each table are also kept encrypted on the device, and a write that cannot reach the server is queued
// in an outbox instead of failing, then sent when the connection returns. With no IndexedDB / WebCrypto the store is online-only, as before.
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react'
import { db } from '@/services/db'
import { AppError, toAppError } from '@/services/errors'
import { handleExpiredSession, isSessionExpiredError } from '@/services/sessionGuard'
import * as sync from '@/sync'
import { bindDemoStore, isDemo } from '@/services/demo'
import { DEFAULTS } from '@lifetrack/constants/schema'
import { getUserId } from '@lifetrack/data'

const EMPTY = Object.freeze({ rows: Object.freeze([]), status: 'idle', error: null })
const state = new Map() // table -> { rows, status: idle|loading|ready|error, error }
const subs = new Map() // table -> Set<fn>
const inflight = new Map() // table -> Promise
const timers = new Map()
let epoch = 0 // bumps on sign-out so stale responses are dropped

// The Dashboard shows the copy kept on this device at once, while the server is asked (see CopyFirst). Until it answers, the table is listed here
// (with the time of the copy): those rows may be looked at, but nothing may ACT on them (see useTable, isReady and load). Kept outside `state` so
// that an answer that brings nothing new re-renders nobody.
const unconfirmed = new Map() // table -> when the copy was saved
const copyAsked = new Set() // tables whose copy was already looked for on this visit
const freshSubs = new Set()
const confirmed = (t) => unconfirmed.delete(t) && freshSubs.forEach((f) => f())

const changeListeners = new Set()
/** Be told whenever the cached rows of a table change (a write, a Realtime event, a refetch). Used to invalidate paged-list caches. Returns the remover. */
export const onTableChange = (fn) => (changeListeners.add(fn), () => changeListeners.delete(fn))
const emitChange = (t) => changeListeners.forEach((f) => f(t))

const get = (t) => state.get(t) ?? EMPTY
function set(t, patch) {
  if (patch.rows) emitChange(t)
  state.set(t, { ...get(t), ...patch })
  const now = get(t)
  if (now.status === 'ready' && !now.cachedAt && !unconfirmed.has(t)) sync.persist(t, now.rows) // the offline copy follows the live data (never a copy read from the offline copy)
  subs.get(t)?.forEach((f) => f())
}

// Every local cache write bumps a per-table version. A fetch that was started before a write may carry an older
// snapshot, so if the version moved while it was in flight the result is discarded and the fetch is repeated.
const versions = new Map() // table -> number
const dirty = new Set() // tables that need one more fetch once the in-flight one finishes
const takeServers = new Set() // tables where a waiting change was thrown away: the server's rows replace those on screen, also if they look the same
const ver = (t) => versions.get(t) ?? 0
const bump = (t) => (versions.set(t, ver(t) + 1), emitChange(t))
const MAX_ATTEMPTS = 3

let copyQueue = null
/** First load of a table: show the device's copy as soon as it is read. Tables asked for together are shown together, in one render. */
function showCopy(table) {
  if (copyAsked.has(table) || isDemo() || !sync.mayShowCopy(table)) return
  copyAsked.add(table)
  if (copyQueue) return void copyQueue.add(table)
  copyQueue = new Set([table])
  const queue = copyQueue
  const my = epoch
  queueMicrotask(async () => {
    const tables = [...queue]
    copyQueue = null
    const copies = await Promise.all(tables.map((t) => sync.firstCopy(t)))
    if (my !== epoch) return
    tables.forEach((t, i) => {
      if (get(t).status !== 'loading' || !copies[i]) return // the server was faster, or this page was never opened here
      unconfirmed.set(t, copies[i].savedAt)
      set(t, { rows: sync.overlay(t, copies[i].rows), status: 'ready', error: null })
    })
  })
}

/**
 * Resolves once the server has answered, or could not be reached or refused (then to that error, the table's state says the rest), also when `copyFirst`
 * has put the device's copy on screen before that.
 */
export function load(table, { force = false, copyFirst = false } = {}) {
  const cur = get(table)
  if (copyFirst && (cur.status === 'idle' || cur.status === 'loading')) showCopy(table)
  if (inflight.has(table)) {
    if (force) dirty.add(table)
    return inflight.get(table)
  }
  // An errored table is retried only on request (Try again), focus/reconnect or the safety-net sync — never in a render-driven loop.
  if (!force && !unconfirmed.has(table) && (cur.status === 'ready' || cur.status === 'error')) return Promise.resolve()
  const my = epoch
  if (cur.status !== 'ready') set(table, { status: 'loading', error: null })
  const run = async () => {
    for (let attempt = 1; ; attempt++) {
      const startVer = ver(table)
      dirty.delete(table)
      let rows
      try {
        if (!isDemo() && sync.maybeOffline() && (await sync.skipRequest()))
          throw new AppError("Can't reach the server. Check your internet connection.", { isNetwork: true })
        rows = await db.list(table)
      } catch (e) {
        if (my !== epoch) return
        const failure = toAppError(e)
        // A failed background refresh keeps the data already on screen; only a failed first load is an error state.
        const savedAt = unconfirmed.get(table)
        if (get(table).status === 'ready' && savedAt === undefined) return failure
        if (isSessionExpiredError(failure)) void handleExpiredSession()
        if (savedAt !== undefined) {
          // Only the device's copy is on screen. No connection: it stays, marked as such. Refused by the server: it must not stay.
          if (failure.isNetwork) set(table, { cachedAt: savedAt })
          else set(table, { rows: EMPTY.rows, status: 'error', error: failure.message })
          confirmed(table)
          return failure
        }
        if (failure.isNetwork) {
          // No connection: show the copy kept from the last visit (with the changes still waiting to be sent laid over it).
          const copy = await sync.hydrate(table)
          if (my !== epoch) return
          if (copy) {
            set(table, { rows: sync.overlay(table, copy.rows), status: 'ready', error: null, cachedAt: copy.savedAt })
            return failure
          }
        }
        set(table, { status: 'error', error: failure.message })
        return failure
      }
      if (my !== epoch) return
      rows = sync.overlay(table, rows) // changes still waiting in the outbox stay visible
      if (!settled(table) && get(table).status === 'ready') {
        dirty.add(table) // an unconfirmed write would be overwritten by this snapshot: try again once it has settled
        return
      }
      const stale = ver(table) !== startVer || dirty.has(table)
      if (stale && attempt < MAX_ATTEMPTS) continue
      // A refresh that brought nothing new keeps the rows (and the snapshot) on screen, so subscribers do not all re-render for nothing.
      const now = get(table)
      const wasCopy = unconfirmed.delete(table) // before set(), so that fresh rows are saved as the new copy
      const discarded = takeServers.delete(table) // an edit made here leaves id and updated_at as they were, so sameRows cannot see it
      if (discarded || now.status !== 'ready' || now.error || now.cachedAt || !sameRows(now.rows, rows))
        set(table, { rows, status: 'ready', error: null, cachedAt: null })
      else if (wasCopy) sync.persist(table, now.rows) // keeps a change made in the meantime
      if (wasCopy) freshSubs.forEach((f) => f())
      if (stale) scheduleRefetch(table)
      return
    }
  }
  const p = run().finally(() => inflight.delete(table))
  inflight.set(table, p)
  return p
}

/** Same rows in the same order: compared by id and updated_at, or the whole row for tables without updated_at. */
function sameRows(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (x.id !== y.id) return false
    if (x.updated_at && y.updated_at ? x.updated_at !== y.updated_at : JSON.stringify(x) !== JSON.stringify(y)) return false
  }
  return true
}

export const refetch = (table) => load(table, { force: true })

/** Re-pull every table that has been loaded (used on focus / reconnect / realtime reconnect). */
export function refetchLoaded({ readyOnly = false } = {}) {
  const wanted = (t) => (readyOnly ? isReady(t) : get(t).status !== 'idle')
  return Promise.all([...state.keys()].filter(wanted).map((t) => refetch(t)))
}

export function scheduleRefetch(table) {
  clearTimeout(timers.get(table))
  timers.set(
    table,
    setTimeout(() => {
      if (state.has(table)) refetch(table)
    }, 250),
  )
}

// Demo mode swaps the data underneath the screen: everything cached is dropped so no row of the other database stays visible.
bindDemoStore({ reset: () => resetStore() })

export function resetStore() {
  epoch++
  emitChange('*')
  inflight.clear()
  dirty.clear()
  takeServers.clear()
  pending.clear()
  versions.clear()
  unconfirmed.clear()
  copyAsked.clear()
  timers.forEach(clearTimeout)
  const keys = [...state.keys()]
  state.clear()
  keys.forEach((t) => subs.get(t)?.forEach((f) => f()))
}

// ------------------------------------------------------------ cache patching
// Only a loaded table is patched. Putting rows into one that was never loaded (or is still on its first load) used to mark it 'ready'
// with just those rows, and its real load then never ran: a recurring charge posted while on /planner left Finance, its totals and its CSV
// export showing that one transaction. Such a table is left alone; its first load fetches everything, the new row included.
const loaded = (table) => {
  if (get(table).status === 'ready') return true
  bump(table) // a first load already in flight started before this write: it fetches again
  return false
}
const upsertLocal = (table, rows) => {
  if (!loaded(table)) return
  const cur = [...get(table).rows]
  for (const r of rows) {
    const i = cur.findIndex((x) => x.id === r.id)
    if (i >= 0) cur[i] = r
    else cur.push(r)
  }
  bump(table)
  set(table, { rows: cur, status: 'ready' })
}
const removeLocal = (table, ids) => {
  if (!loaded(table)) return
  const s = new Set(ids)
  bump(table)
  set(table, { rows: get(table).rows.filter((r) => !s.has(r.id)) })
}
/** Replace the cached rows matching `drop` with `rows` (used by operations that rewrite a group of rows atomically). */
export const patchGroup = (table, drop, rows) => {
  if (!loaded(table)) return
  const kept = get(table).rows.filter((r) => !drop(r))
  bump(table)
  set(table, { rows: [...kept, ...rows], status: 'ready' })
}
// The settings row holds many settings: what the server confirmed for one of them must not hide a change to another that is still waiting to be sent.
export const patch = (table, rows) => upsertLocal(table, table === 'user_settings' ? sync.overlay(table, rows) : rows)

let quiet = 0
/**
 * Runs something that writes thousands of rows past this store: their Realtime echoes would each copy and re-render a whole list. They are ignored, and
 * everything loaded is fetched once at the end.
 */
export async function quietly(fn) {
  quiet++
  try {
    return await tracked(fn)
  } finally {
    quiet--
    await refetchLoaded()
  }
}

const sameFields = (a, b) => Object.keys(b).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]))
/**
 * Apply a Realtime change straight to the cache instead of re-downloading the table.
 * Echoes of this device's own writes are recognised (the cached row already has those values) and ignored.
 * `payload` is absent for the local DEV adapter, which falls back to a refetch.
 */
export function applyChange(table, payload) {
  if (quiet) return
  if (isDemo()) return // live updates describe the real account; the demo shows only its own sample data
  const status = get(table).status
  if (status === 'loading') return void bump(table) // the snapshot being fetched may predate this change: fetch again when it lands
  if (status !== 'ready') return // not loaded: its first load will see the change
  if (!payload?.eventType) return scheduleRefetch(table)
  // A row with a change waiting to be sent is not overwritten by what Realtime says: the sync engine compares the two when it sends.
  const rowId = payload.eventType === 'DELETE' ? payload.old?.id : payload.new?.id
  if (rowId && sync.hasQueued(table, rowId)) return
  if (payload.eventType === 'DELETE') {
    const id = payload.old?.id
    if (!id) return scheduleRefetch(table)
    if (get(table).rows.some((r) => r.id === id)) removeLocal(table, [id])
    return
  }
  const row = payload.new
  if (!row?.id) return scheduleRefetch(table)
  const cached = get(table).rows.find((r) => r.id === row.id)
  if (!cached && payload.eventType === 'UPDATE') return scheduleRefetch(table) // we never saw this row: get the full record
  if (cached) {
    if (cached.updated_at && row.updated_at && Date.parse(cached.updated_at) > Date.parse(row.updated_at)) return // older than what we hold
    if (sameFields(cached, row)) return
    return upsertLocal(table, [{ ...cached, ...row }]) // merge: unchanged large (TOAST) columns may be missing from the payload
  }
  upsertLocal(table, [row])
}

// ---------------------------------------------------------------- save status
const save = { pending: 0, status: 'idle', error: null, savedAt: null }
const saveSubs = new Set()
let saveSnap = { ...save }
const emitSave = () => {
  saveSnap = { ...save }
  saveSubs.forEach((f) => f())
}
let savedTimer
export async function tracked(fn) {
  save.pending++
  save.status = 'saving'
  save.error = null
  emitSave()
  try {
    const out = await fn()
    save.pending--
    if (save.pending === 0) {
      save.status = 'saved'
      save.savedAt = Date.now()
      clearTimeout(savedTimer)
      savedTimer = setTimeout(() => {
        if (save.pending === 0 && save.status === 'saved') {
          save.status = 'idle'
          emitSave()
        }
      }, 2500)
    }
    emitSave()
    return out
  } catch (e) {
    save.pending--
    const err = toAppError(e)
    if (isSessionExpiredError(err)) void handleExpiredSession()
    save.status = 'error'
    save.error = err.message
    emitSave()
    throw err
  }
}
export const useSaveStatus = () =>
  useSyncExternalStore(
    (f) => {
      saveSubs.add(f)
      return () => saveSubs.delete(f)
    },
    () => saveSnap,
  )
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (e) => {
    if (save.pending > 0) {
      e.preventDefault()
      e.returnValue = ''
    }
  })
}

// Tables that database triggers write to as a side effect of writing another table.
const TRIGGER_TARGETS = { job_applications: ['application_history'] }
const afterWrite = (table) => {
  for (const t of TRIGGER_TARGETS[table] ?? []) if (state.has(t)) scheduleRefetch(t)
}

// ------------------------------------------------------------------ mutations
// Every write is optimistic: the cache changes at once, the request runs, and the confirmed row replaces the guess. If the request fails the
// guess is undone (only the fields this write touched, so a second write to the same row is not lost) and the error is rethrown to the caller.
// `pending` counts unconfirmed writes per table: a background refetch that would overwrite a guess is postponed until they settle.
const pending = new Map() // table -> number
const hold = (t) => pending.set(t, (pending.get(t) ?? 0) + 1)
const release = (t) => {
  const n = (pending.get(t) ?? 1) - 1
  if (n <= 0) {
    pending.delete(t)
    if (dirty.has(t)) scheduleRefetch(t)
  } else pending.set(t, n)
}
const settled = (t) => !pending.has(t)

const newId = () => {
  const c = globalThis.crypto
  if (c?.randomUUID) return c.randomUUID()
  const b = c.getRandomValues(new Uint8Array(16)) // plain-http pages have no randomUUID
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// Rows the app creates for itself, and that tell the person something when they appear (a notification toasts), are never guessed: if another
// device wins the race to create the same one, a guess would have told them twice.
const NO_GUESS = new Set(['notifications'])

/** Put back the old values of the fields `patched` changed, unless something newer has changed them since. */
function revertFields(table, id, before, patched) {
  const row = get(table).rows.find((r) => r.id === id)
  if (!row) return
  const back = { ...row }
  for (const k of Object.keys(patched)) if (same(row[k], patched[k])) back[k] = before[k]
  upsertLocal(table, [back])
}

/** A stand-in for a row the database has not confirmed yet: defaults and the input. For inserts it already carries the id the row will have. */
const guessRow = (table, input, id = newId()) => {
  const now = new Date().toISOString()
  const mine = getUserId()
  return {
    created_at: now,
    updated_at: now,
    ...(DEFAULTS[table] ?? {}),
    ...input,
    id,
    ...(mine ? { user_id: mine } : {}),
  }
}

// `unsent`: this one never left the device. Any other lost connection may have cut off only the answer.
const offlineError = () => Object.assign(new AppError("You're offline.", { isNetwork: true }), { unsent: true })
/**
 * Make these changes on the server, unless the device is known to be offline (then skip the wait and go straight to the outbox) or one of them has to go behind
 * a change that is still waiting there.
 */
const viaServer = (table, changes, call) =>
  !NO_GUESS.has(table) && (sync.knownOffline() || changes.some(sync.mustWait)) ? Promise.reject(offlineError()) : call()
/**
 * Resolves once the changes are written down on this device: until then the save counts as still running, so nothing says "saved" and closing the page asks first.
 */
const keepForLater = async (table, changes, e) => {
  await sync.keep(
    table,
    changes.map((c) => ({ ...c, tried: !e.unsent })),
  )
}

/** `opts.copyOf`, `opts.today`: the row is the next occurrence of that task (see api.setTaskStatus); it is made afresh if it has to wait. */
export const insert = (table, rows, opts = {}) =>
  tracked(async () => {
    const list = Array.isArray(rows) ? rows : [rows]
    // The id is chosen here and sent with the insert, so the stand-in IS the row: nothing is swapped, and anything watching ids sees one row, not two.
    const sent = NO_GUESS.has(table) ? list : list.map((r) => ({ ...r, id: r.id ?? newId() }))
    const change = { table, kind: 'insert', rowId: sent.length === 1 ? sent[0].id : undefined, rows: sent, ...opts }
    const my = epoch
    if (!NO_GUESS.has(table))
      upsertLocal(
        table,
        sent.map((r) => guessRow(table, r, r.id)),
      )
    hold(table)
    try {
      const out = await viaServer(table, [change], () => db.insert(table, sent))
      if (my !== epoch) return Array.isArray(rows) ? out : out[0] // signed out / locked meanwhile: the cache was reset, leave it empty
      patchGroup(table, (r) => sent.some((s) => s.id === r.id) || out.some((o) => o.id === r.id), out)
      afterWrite(table)
      return Array.isArray(rows) ? out : out[0]
    } catch (e) {
      if (my === epoch && !NO_GUESS.has(table) && sync.shouldQueue(table, e)) {
        // Saved on this device; goes to the server when it can be reached. The stand-in rows stay on screen.
        const kept = get(table).rows.filter((r) => sent.some((s) => s.id === r.id))
        await keepForLater(table, [change], e)
        return Array.isArray(rows) ? kept : kept[0]
      }
      if (!NO_GUESS.has(table) && my === epoch)
        removeLocal(
          table,
          sent.map((s) => s.id),
        )
      throw e
    } finally {
      release(table)
    }
  })

/** `newest`: gives what to send, worked out when it is sent (see upsert). `patch` is what is shown meanwhile, and what is queued when offline. */
export const update = (table, id, patch, { newest } = {}) =>
  tracked(async () => {
    const my = epoch
    const before = get(table).rows.find((r) => r.id === id)
    const change = { table, kind: 'update', rowId: id, patch, base: before ?? null }
    if (before) upsertLocal(table, [{ ...before, ...patch }])
    hold(table)
    try {
      const row = await viaServer(table, [change], async () => db.update(table, id, newest ? await newest() : patch))
      if (my !== epoch) return row
      upsertLocal(table, [row])
      afterWrite(table)
      return row
    } catch (e) {
      if (my === epoch && sync.shouldQueue(table, e, 'update')) {
        const kept = get(table).rows.find((r) => r.id === id) ?? { ...before, ...patch, id }
        await keepForLater(table, [change], e)
        return kept
      }
      if (before && my === epoch) revertFields(table, id, before, patch)
      throw e
    } finally {
      release(table)
    }
  })

export const upsert = (table, rows, opts) =>
  tracked(async () => {
    const list = Array.isArray(rows) ? rows : [rows]
    const keys = String(opts?.onConflict ?? '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean)
    // Match each row to the cached row the database will treat as the same one (same conflict columns), so toggling an existing row is a change, not a duplicate.
    const my = epoch
    const undo = []
    const guesses = []
    const shown = [] // what each row looks like now (for the return value when the write is queued)
    const changes = [] // one per row, each with the version it started from and the id it has on the screen
    for (const r of list) {
      const cached = keys.length
        ? get(table).rows.find((x) => keys.every((k) => k === 'user_id' || x[k] === r[k]))
        : r.id
          ? get(table).rows.find((x) => x.id === r.id)
          : null
      if (cached) {
        undo.push({ id: cached.id, before: cached, patched: r })
        upsertLocal(table, [{ ...cached, ...r }])
        shown.push({ ...cached, ...r })
      } else if (!NO_GUESS.has(table)) {
        const g = guessRow(table, r, r.id)
        guesses.push(g)
        upsertLocal(table, [g])
        shown.push(g)
      }
      const id = shown.at(-1)?.id
      changes.push({
        table,
        kind: 'upsert',
        rowId: id,
        rows: [{ ...r, id }],
        keys,
        ignoreDuplicates: !!opts?.ignoreDuplicates,
        base: cached ?? null,
      })
    }
    hold(table)
    try {
      // `newest`: what to send is worked out from the row as the server has it now; `rows` is what is shown meanwhile (and queued, when offline).
      const sent = opts?.newest ? [await opts.newest()] : list
      if (my !== epoch) throw new AppError('Signed out before this was saved.')
      const out = await viaServer(table, changes, () =>
        db.upsert(table, sent, { onConflict: opts?.onConflict, ignoreDuplicates: opts?.ignoreDuplicates }),
      )
      if (my !== epoch) return Array.isArray(rows) ? out : out[0]
      const temp = new Set(guesses.map((g) => g.id))
      const ids = new Set(out.map((r) => r.id))
      patchGroup(table, (r) => temp.has(r.id) || ids.has(r.id), out)
      afterWrite(table)
      return Array.isArray(rows) ? out : out[0]
    } catch (e) {
      if (my !== epoch) throw e
      if (sync.shouldQueue(table, e) && shown.length === list.length) {
        await keepForLater(table, changes, e)
        return Array.isArray(rows) ? shown : shown[0]
      }
      removeLocal(
        table,
        guesses.map((g) => g.id),
      )
      for (const u of undo) revertFields(table, u.id, u.before, u.patched)
      throw e
    } finally {
      release(table)
    }
  })

export const remove = (table, id) =>
  tracked(async () => {
    const my = epoch
    const before = get(table).rows.find((r) => r.id === id)
    const change = { table, kind: 'remove', rowId: id, base: before ?? null }
    if (before) removeLocal(table, [id])
    hold(table)
    try {
      await viaServer(table, [change], () => db.remove(table, id))
      if (my === epoch) removeLocal(table, [id])
    } catch (e) {
      if (my === epoch && sync.shouldQueue(table, e)) return await keepForLater(table, [change], e) // the row stays hidden; the delete is sent later
      if (before && my === epoch && !get(table).rows.some((r) => r.id === id)) upsertLocal(table, [before])
      throw e
    } finally {
      release(table)
    }
  })

export const removeMany = (table, ids) =>
  tracked(async () => {
    const my = epoch
    const gone = get(table).rows.filter((r) => ids.includes(r.id))
    const changes = ids.map((id) => ({ table, kind: 'remove', rowId: id, base: gone.find((r) => r.id === id) ?? null }))
    removeLocal(table, ids)
    hold(table)
    try {
      await viaServer(table, changes, () => db.removeMany(table, ids))
      if (my === epoch) removeLocal(table, ids)
    } catch (e) {
      if (my === epoch && sync.shouldQueue(table, e)) return await keepForLater(table, changes, e)
      if (my !== epoch) throw e
      const back = gone.filter((r) => !get(table).rows.some((x) => x.id === r.id))
      if (back.length) upsertLocal(table, back)
      throw e
    } finally {
      release(table)
    }
  })

// ---------------------------------------------------------------------- hooks
/**
 * Inside <CopyFirst.Provider value> the copy kept on this device is shown while the server is asked. Only the Dashboard asks for this: it is looked
 * at, and its buttons change single fields. Everywhere else a table counts as loading until the server has answered, because pages and background
 * jobs act on what they read (an edit form saves every field it was filled with, reminders fire, challenges close, a link opens the record it
 * names), and yesterday's rows are not good enough for that. Before giving it to another page, check all of these there.
 */
export const CopyFirst = createContext(false)
const NO_ROWS = Object.freeze([])
const subscribeFresh = (f) => (freshSubs.add(f), () => freshSubs.delete(f))
/** True while any of the rows on screen are the device's copy, so a change may be the server catching up and not something that just happened. */
export const useCopyOnScreen = () => useSyncExternalStore(subscribeFresh, () => unconfirmed.size > 0)

export function useTable(table) {
  const copyFirst = useContext(CopyFirst)
  const waiting = useSyncExternalStore(subscribeFresh, () => !copyFirst && unconfirmed.has(table))
  const snap = useSyncExternalStore(
    (f) => {
      let s = subs.get(table)
      if (!s) subs.set(table, (s = new Set()))
      s.add(f)
      return () => s.delete(f)
    },
    () => get(table),
  )
  useEffect(() => {
    load(table, { copyFirst })
  }, [table, snap.status, copyFirst])
  return {
    rows: waiting ? NO_ROWS : snap.rows,
    loading: waiting || snap.status === 'idle' || (snap.status === 'loading' && snap.rows.length === 0),
    error: snap.error,
    /** When these rows are from the copy kept on this device (no connection), the time it was saved; otherwise null. */
    cachedAt: snap.cachedAt ?? null,
    refetch: () => refetch(table),
  }
}

/** Load several tables at once. `data[table]` is always an array. */
export function useTables(...tables) {
  const parts = tables.map((t) => useTable(t)) // eslint-disable-line react-hooks/rules-of-hooks -- fixed list per call site
  const key = tables.join(',')
  return useMemo(
    () => ({
      data: Object.fromEntries(tables.map((t, i) => [t, parts[i].rows])),
      loading: parts.some((p) => p.loading),
      error: parts.find((p) => p.error)?.error ?? null,
      refetch: () => Promise.all(parts.map((p) => p.refetch())),
    }),
    // `tables` is a fixed list per call site and `parts` is derived from it; depending on each part's rows/loading/error keeps the memo exact.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, ...parts.map((p) => p.rows), ...parts.map((p) => p.loading), ...parts.map((p) => p.error)],
  )
}

// ------------------------------------------------------------------- realtime
const MIN_SYNC_GAP = 5_000
const POLL_MS = 90_000
const AWAY_REFRESH_MS = 60_000
let unsub = null
let pollTimer = null
let connected = false
let everConnected = false
let lastSync = 0
let stopFns = null

/** Refetch everything loaded, at most once per MIN_SYNC_GAP unless forced (focus + visibility fire together on tab switch). */
function syncAll({ force = false } = {}) {
  const now = Date.now()
  if (!force && now - lastSync < MIN_SYNC_GAP) return Promise.resolve()
  lastSync = now
  return refetchLoaded()
}

export function startSync(onStatus) {
  stopSync()
  unsub = db.subscribe(
    (table, payload) => applyChange(table, payload),
    (status) => {
      onStatus?.(status)
      connected = status === 'SUBSCRIBED'
      if (connected) {
        // Catch up on anything missed while disconnected (and in the gap before the first subscription).
        lastSync = Date.now()
        if (everConnected) refetchLoaded()
        else refetchLoaded({ readyOnly: true })
        everConnected = true
      }
    },
  )
  // Coming back to the tab re-downloads every loaded table. While Realtime is connected it has been delivering the changes, so a short
  // look away (another tab for a minute) is not worth a full re-download; a longer absence is, since a hidden tab's socket may be throttled.
  let awaySince = 0
  const markAway = () => {
    if (!awaySince) awaySince = Date.now()
  }
  const onVisible = () => {
    if (document.visibilityState === 'hidden') return markAway()
    const away = awaySince ? Date.now() - awaySince : 0
    awaySince = 0
    if (connected && away < AWAY_REFRESH_MS) return
    syncAll()
  }
  // Changes made offline go out first, so what is downloaded next already includes them.
  const onOnline = () => void Promise.resolve(sync.syncNow()).finally(() => syncAll({ force: true }))
  window.addEventListener('visibilitychange', onVisible)
  window.addEventListener('focus', onVisible)
  window.addEventListener('blur', markAway)
  window.addEventListener('online', onOnline)
  // Safety net only while Realtime is NOT delivering changes; when it is connected the poll would just re-download data.
  pollTimer = setInterval(() => {
    if (!connected && document.visibilityState === 'visible' && navigator.onLine) syncAll({ force: true })
  }, POLL_MS)
  stopFns = () => {
    window.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('focus', onVisible)
    window.removeEventListener('blur', markAway)
    window.removeEventListener('online', onOnline)
    clearInterval(pollTimer)
  }
}
export function stopSync() {
  unsub?.()
  unsub = null
  stopFns?.()
  stopFns = null
  connected = false
  everConnected = false
}

// ------------------------------------------------------------ server-side operations
/** Runs a database function (atomic multi-row / counter operations) and tracks it in the save indicator. */
export const rpc = (name, args) => tracked(() => db.rpc(name, args))

/** Synchronous read of the cached rows (for read-modify-write helpers). */
export const peek = (table) => get(table).rows
/** Whether the server's rows of a table are here (the device's copy, shown while it is asked, does not count). A background job must not act on a table that has not (an unloaded list reads as empty, not as unknown). */
export const isReady = (table) => get(table).status === 'ready' && !unconfirmed.has(table)
/** Loaded, and not the offline copy from an earlier visit: safe to say that something is no longer there. */
export const isFresh = (table) => isReady(table) && !get(table).cachedAt

// The sync engine hands back what the server confirmed; the screen shows it.
sync.bindStore({
  applied: (table, { rows, removedIds }) => {
    if (rows?.length) upsertLocal(table, rows)
    if (removedIds?.length) removeLocal(table, removedIds)
    afterWrite(table)
  },
  // After a change was discarded.
  reload: (table) => {
    takeServers.add(table)
    void refetch(table)
  },
})

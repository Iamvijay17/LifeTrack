import { classifyError } from '@lifetrack/core/offlineSync'
import type { Row } from './queryStore'

// The last rows the server gave for each table, kept encrypted on this phone so that opening the app shows them at once while the server is asked again
// (the web app's sync/snapshots.js and the "unconfirmed" tables of its hooks/store.js). Pure: the files and the cipher are injected (savedCopyDevice.ts).
//
// A copy is something to LOOK at, never something to ACT on. It is therefore kept here, beside the query cache and never inside it: whatever reads the cache
// (the store, the widget, the reminder and bill runners) sees only what the server has said since the app was opened. Screens lay the copy underneath
// (useTable, useTables) that asked for it.
//
// Only Home shows it (see freshOnly.ts for why), so only the tables Home reads are saved.
//
// Privacy: nothing is read or decrypted until `setAccess` says the app lock has been passed, nothing of a locked module is written or read, and `wipe`
// removes the files AND the key. Any failure (no key, a damaged file, a full disk) means "no copy": the app then opens as it did before.

/** Raise it when the meaning of what is saved changes: copies of another version are thrown away. */
export const COPY_VERSION = 1

/** What Home reads. tests-rn/startupLoad.test.tsx fails when Home starts reading a table that is missing here (it would then never open from the copy). */
export const HOME_TABLES: ReadonlySet<string> = new Set([
  'user_settings', 'tasks', 'study_sessions', 'workouts', 'health_logs', 'water_logs', 'transactions', 'job_applications', 'application_history', 'interview_events',
  'goals', 'milestones', 'habits', 'habit_logs', 'budgets', 'reminders', 'routines', 'learning_topics', 'recurring_rules', 'food_logs', 'nutrition_settings',
  'calendar_events', 'calendar_event_exceptions',
])

/** Rows that did not change are written again after this long: the file also says when the server last gave them, which is what the offline line shows. */
const SAME_ROWS_MS = 60 * 60_000

export interface Cipher {
  seal(text: string, boundTo: string): Promise<Uint8Array>
  /** Rejects when the bytes were damaged, belong to something else or were sealed with another key. */
  open(bytes: Uint8Array, boundTo: string): Promise<string>
}
export interface CopyFiles {
  read(name: string): Promise<Uint8Array | null>
  write(name: string, bytes: Uint8Array): Promise<void>
  remove(name: string): Promise<void>
  clear(): Promise<void>
}
export interface CopyVault {
  /** The key already on this phone, and whose it is. Null when there is none, or it cannot be read. */
  find(version: number): Promise<{ uid: string; cipher: Cipher } | null>
  create(version: number, uid: string): Promise<Cipher>
  destroy(): Promise<void>
}
export interface SavedCopyDeps {
  files: CopyFiles
  vault: CopyVault
  /** The only tables that are saved. All of them when left out. */
  tables?: ReadonlySet<string>
  now?: () => number
  /** Changes are gathered for a moment before they are written. */
  delayMs?: number
}
export interface Copy { rows: Row[]; savedAt: number }
export interface Access {
  /** The app lock has been passed (or there is none). */
  open: boolean
  /** Tables of modules that have a lock of their own. */
  closed?: (table: string) => boolean
}

/** The server answered, and the answer was no (a rule, a permission, a table that is not there), as opposed to not being reachable. */
export const refusedByServer = (e: unknown): boolean =>
  /^(PGRST\d|[0-9P][0-9A-Z]{4}$)/.test(String((e as { code?: unknown } | null)?.code ?? '')) && classifyError(e) === 'permanent'

/** Same rows in the same order: by id and updated_at, or the whole row for tables without updated_at. */
export function sameRows(a: Row[], b: Row[]): boolean {
  return a.length === b.length && a.every((x, i) => {
    const y = b[i]!
    if (x.id !== y.id) return false
    return x.updated_at && y.updated_at ? x.updated_at === y.updated_at : JSON.stringify(x) === JSON.stringify(y)
  })
}

const NONE_CLOSED = () => false

export function createSavedCopy({ files, vault, tables, now = Date.now, delayMs = 1500 }: SavedCopyDeps) {
  let owner: string | null = null
  let access: Required<Access> = { open: false, closed: NONE_CLOSED }
  let epoch = 0 // changes whenever what was allowed before may no longer be: a read that started earlier is dropped
  let version = 0
  const shown = new Map<string, Copy>() // copies on screen, for tables the server has not answered for yet
  const wanted = new Set<string>() // tables a screen shows and the cache does not have
  const answered = new Set<string>() // tables the server has answered for (or refused): their copy is not shown again
  const unreachable = new Set<string>() // tables whose copy stays because the server could not be asked
  const written = new Map<string, { rows: Row[]; at: number }>() // the rows each file holds and the time in it, to skip writing the same ones again
  const pending = new Map<string, Row[]>()
  const writes = new Map<string, number>() // changes made in the app to a table whose first download had not finished
  const listeners = new Set<() => void>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let cipher: Promise<Cipher | null> | null = null
  // Everything that changes the disk happens one after the other, so a wipe is never followed by a write that was already on its way.
  let disk: Promise<unknown> = Promise.resolve()
  const onDisk = <T>(job: () => Promise<T>): Promise<T | undefined> => {
    const run = disk.then(job).catch(() => undefined)
    disk = run
    return run
  }

  const emit = () => { version++; listeners.forEach((l) => l()) }
  const file = (table: string) => `${table}.copy`
  const boundTo = (uid: string, table: string) => `${COPY_VERSION}:${uid}:${table}`
  const mayUse = (table: string) => owner !== null && access.open && !access.closed(table) && (!tables || tables.has(table))

  /** The owner's key. Someone else's copy, or one made by another version of the app, is removed first. */
  const key = () => {
    const uid = owner!
    return (cipher ??= onDisk(async () => {
      const found = await vault.find(COPY_VERSION).catch(() => null)
      if (found?.uid === uid) return found.cipher
      await files.clear()
      return vault.create(COPY_VERSION, uid)
    }).then((c) => c ?? null))
  }

  /**
   * The copies of these tables, null where there is none. The files are read in one turn and opened together: one after the other, each step waited for the
   * JavaScript thread, which is at its busiest while the first screen is drawn, and the copy came seconds late.
   */
  async function readCopies(tables: string[]): Promise<(Copy | null)[]> {
    const uid = owner!
    const mine = epoch
    const waiting = tables.map((t) => { const rows = pending.get(t); return rows ? { rows, savedAt: now() } : null }) // newer than the file
    const c = await key()
    if (!c || mine !== epoch) return waiting
    // In turn with the writes, so a file is never read while it is being written.
    const found = await onDisk(() => Promise.all(tables.map((t, i) => (waiting[i] ? null : files.read(file(t)).catch(() => null)))))
    if (!found || mine !== epoch) return waiting
    return Promise.all(tables.map(async (table, i) => {
      const bytes = found[i]
      if (!bytes) return waiting[i] ?? null
      try {
        const saved = JSON.parse(await c.open(bytes, boundTo(uid, table)))
        if (!Array.isArray(saved.rows) || typeof saved.savedAt !== 'number') throw new Error('not a copy')
        return { rows: saved.rows, savedAt: saved.savedAt }
      } catch {
        if (mine === epoch) void onDisk(() => files.remove(file(table)))
        return null
      }
    }))
  }

  let reading = false
  /** Tables asked for together are shown together, in one render. */
  function readWanted() {
    if (reading || !access.open || owner === null) return
    reading = true
    queueMicrotask(async () => {
      reading = false
      const mine = epoch
      const tables = [...wanted].filter(mayUse)
      tables.forEach((t) => wanted.delete(t))
      if (!tables.length) return
      const copies = await readCopies(tables)
      if (mine !== epoch) return
      let any = false
      tables.forEach((t, i) => {
        const copy = copies[i]
        if (!copy || answered.has(t) || !mayUse(t)) return // the server was faster
        if (writes.get(t)) return // changed in the app since: the copy does not have that change
        shown.set(t, copy)
        if (!pending.has(t)) written.set(t, { rows: copy.rows, at: copy.savedAt })
        any = true
      })
      if (any) emit()
    })
  }

  function forgetShown() {
    epoch++
    wanted.clear(); answered.clear(); unreachable.clear(); written.clear(); writes.clear()
    if (shown.size) { shown.clear(); emit() }
  }
  const dropPending = () => { clearTimeout(timer); timer = undefined; pending.clear() }

  /** Writes what is waiting now. */
  function flush(): Promise<unknown> {
    const batch = [...pending]
    dropPending()
    const uid = owner
    if (!batch.length || !uid) return disk
    const savedAt = now()
    const ready = key()
    return Promise.all(batch.map(async ([table, rows]) => {
      const c = await ready
      if (!c) return
      await onDisk(async () => {
        if (owner !== uid || access.closed(table)) return
        await files.write(file(table), await c.seal(JSON.stringify({ savedAt, rows }), boundTo(uid, table)))
      })
    }))
  }

  const wipe = async (): Promise<void> => {
    owner = null
    access = { open: false, closed: NONE_CLOSED }
    cipher = null
    dropPending()
    forgetShown()
    await onDisk(async () => {
      // The key first: without it whatever is left of the files is noise.
      await vault.destroy().catch(() => {})
      await files.clear()
    })
  }

  return {
    /** Who is signed in. Null (not known, or the sign-in could not be read) stops everything and leaves the disk alone; see `wipe` for signing out. */
    setOwner(uid: string | null) {
      if (uid === owner) return
      dropPending()
      owner = uid
      access = { open: false, closed: NONE_CLOSED }
      cipher = null // for a different person, `key` removes the previous one's copy before anything else happens
      forgetShown()
    },
    /** What the app lock allows. Until the first call, and whenever the app is locked, nothing is read or shown. */
    setAccess({ open, closed = NONE_CLOSED }: Access) {
      if (owner === null) return
      if (!open) {
        if (access.open) void flush() // what was seen while unlocked is kept (encrypted), nothing of it stays in memory
        access = { open, closed: access.closed }
        forgetShown()
        return
      }
      access = { open, closed }
      void key() // ready by the time the first screen asks
      let hidden = false
      for (const t of [...shown.keys()]) if (closed(t)) { shown.delete(t); hidden = true }
      for (const t of [...pending.keys()]) if (closed(t)) pending.delete(t)
      if (hidden) emit()
      readWanted()
    },
    /** Removes the files of these tables (a module that was just given a lock of its own). */
    forget: (tables: readonly string[]) => onDisk(async () => {
      for (const t of tables) { written.delete(t); await files.remove(file(t)) }
    }),
    /** Signed out, account deleted: the files and the key are gone when this resolves. Never rejects. */
    wipe,
    flush,

    /** A screen shows this table and the cache has nothing: show the copy as soon as it is read. */
    want(table: string) {
      if (shown.has(table) || answered.has(table)) return
      wanted.add(table)
      readWanted()
    },
    /** The copy to show for a table the server has not answered for. The same object until it changes. */
    get: (table: string): Copy | undefined => shown.get(table),
    version: () => version,
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } },
    /** When the oldest copy still on screen for want of a connection was saved; null when nothing is out of date for that reason. */
    offlineSince(): number | null {
      let oldest: number | null = null
      for (const t of unreachable) {
        const at = shown.get(t)?.savedAt
        if (at !== undefined && (oldest === null || at < oldest)) oldest = at
      }
      return oldest
    },

    /** The cache holds the server's rows (a download, or a write it confirmed): the copy on screen has done its job, and the file follows. */
    confirmed(table: string, rows: Row[]) {
      if (!answered.has(table)) {
        answered.add(table)
        wanted.delete(table)
        writes.delete(table)
        const was = unreachable.delete(table)
        if (shown.delete(table) || was) emit()
      }
      if (!mayUse(table) || pending.get(table) === rows) return
      const has = written.get(table)
      if (has?.rows === rows && now() - has.at < SAME_ROWS_MS) return void pending.delete(table)
      pending.set(table, rows)
      written.set(table, { rows, at: now() })
      timer ??= setTimeout(() => { void flush() }, delayMs)
    },
    /** A download failed. Without a connection the copy stays on screen; a refusal by the server takes it away. */
    failed(table: string, error: unknown) {
      if (answered.has(table)) return
      if (refusedByServer(error)) {
        answered.add(table)
        wanted.delete(table)
        unreachable.delete(table)
        void onDisk(() => files.remove(file(table)))
        if (shown.delete(table)) emit()
      } else if (!unreachable.has(table)) {
        unreachable.add(table)
        emit()
      }
    },
    /** The cache let go of a table nobody was looking at: the next screen may start from the copy again. */
    released(table: string) { answered.delete(table) },

    /** The app changed a table whose first download has not finished: the copy on screen follows, and that download is repeated (see firstLoad). */
    changed(table: string, change: (rows: Row[]) => Row[]) {
      writes.set(table, (writes.get(table) ?? 0) + 1)
      const copy = shown.get(table)
      if (!copy) return
      shown.set(table, { ...copy, rows: change(copy.rows) })
      emit()
    },
    writes: (table: string) => writes.get(table) ?? 0,
  }
}
export type SavedCopy = ReturnType<typeof createSavedCopy>

const MAX_ATTEMPTS = 3
/**
 * Wraps the table download. A row changed in the app while a table's first download is under way may be missing from what that download brings, so it is
 * asked for again. Rows equal to the copy on screen are returned as that same array: the screens then have nothing to work out a second time.
 */
export const createFirstLoad = (list: (table: string) => Promise<Row[]>, saved: SavedCopy) => async (table: string): Promise<Row[]> => {
  let rows: Row[] = []
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const before = saved.writes(table)
    rows = await list(table)
    if (saved.writes(table) === before) break
  }
  const copy = saved.get(table)
  return copy && sameRows(copy.rows, rows) ? copy.rows : rows
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
/**
 * A change worked out from an old row, moved onto the current one. Settings are saved as whole objects ({ ...old, one: changed }), so sending one built from
 * the saved copy would undo what another device changed since. Only what differs from the old row is taken over: a form sends every field, also the ones nobody touched.
 */
export function rebase(patch: Record<string, unknown>, old: Record<string, unknown>, current: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(patch).map(([k, v]) => {
    const was = old[k]
    const is = current[k]
    if (k in old && k in current && JSON.stringify(v) === JSON.stringify(was)) return [k, is]
    if (!isPlain(v) || !isPlain(is)) return [k, v]
    const base = isPlain(was) ? was : {}
    const next: Record<string, unknown> = { ...is }
    for (const key of new Set([...Object.keys(base), ...Object.keys(v)])) {
      if (JSON.stringify(base[key]) === JSON.stringify(v[key])) continue
      if (key in v) next[key] = isPlain(v[key]) && isPlain(is[key]) ? rebase({ x: v[key] }, { x: base[key] }, { x: is[key] }).x : v[key]
      else delete next[key]
    }
    return [k, next]
  }))
}

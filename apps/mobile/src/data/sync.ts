import { createEngine, createQueue, toAppError } from '@lifetrack/data'
import { createLine, type Change, type Waiting } from '@lifetrack/data/offlineQueue'
import { backoffDelay } from '@lifetrack/core/offlineSync'
import { ask as askWithin, noAnswer, type Opts } from './ask'
import type { Connection } from './connection'
import type { Row } from './queryStore'
import type { WaitingDisk } from './waiting'

// Changes made without a connection: kept in the app (encrypted, see waiting.ts) and sent when the server answers again. What waits behind what, how a change
// is compared with what another device did, and what counts as refused is shared with the web (@lifetrack/data: offlineQueue, offlineEngine). This file is what
// a phone adds: who may see the waiting changes and when, what a save does when no answer comes, and when to try again. Pure: syncDevice.ts makes the real one.

/**
 * What may be saved without a connection. The rest needs one: water and savings are counted by the database, a workout is several requests that belong
 * together, and settings, bills, timers and calendar series are worked out from what the server has at that moment.
 */
export const WAITS: ReadonlySet<string> = new Set([
  'tasks', 'habit_logs', 'transactions', 'notes', 'journal_entries', 'food_logs', 'health_logs', 'sleep_sessions', 'body_measurements',
])

export type { Change, Opts, Waiting }
/** The requests the sending needs, each of which can be cut off. */
export interface SyncDb {
  get(table: string, id: string, opts?: Opts): Promise<Row | null>
  find(table: string, match: object, opts?: Opts): Promise<Row[]>
  insert(table: string, rows: object[], opts?: Opts & { as?: string }): Promise<Row[]>
  update(table: string, id: string, patch: object, opts?: Opts & { ifUpdatedAt?: string }): Promise<Row | null>
  remove(table: string, id: string, opts?: Opts & { ifUpdatedAt?: string }): Promise<void>
}
export interface SyncDeps {
  disk: WaitingDisk
  db: SyncDb
  connection: Connection
  /** May this person see the table right now? A locked one answers with nothing, which is not the same as "deleted". */
  isOpen: (table: string) => Promise<boolean>
  /** Called before the server is tried again: whatever would hold the request back for lack of a connection a moment ago is let go. */
  wake?: () => void
  now?: () => number
  rand?: () => number
  /** How long to wait for an answer: while the person is waiting for it, and when nobody is. */
  limits?: { save: number; send: number }
}
export interface SyncStatus {
  /** The last request got no answer. */
  offline: boolean
  sending: boolean
  /** The sign-in has run out: nothing is sent until there is a new one. */
  signIn: boolean
  waiting: number
  failed: number
  conflicts: number
  total: number
}
export interface Confirmed { rows: Row[]; removedIds: string[] }

/** After a change was kept; also the shortest pause of the engine. */
const SOON_MS = 250
const LONGEST_PAUSE_MS = 30_000
const NOTHING: Waiting[] = []
/** Would these changes give other rows on the screen? How often one was tried makes no difference to that. */
const sameRows = (a: Waiting[], b: Waiting[]) =>
  a.length === b.length && a.every((o, i) => (['id', 'kind', 'rowId', 'rows', 'patch'] as const).every((k) => o[k] === b[i]![k]))
const aboutTheSame = (earlier: Change[], later: Change[]) => {
  const line = createLine()
  earlier.forEach(line.add)
  return later.some(line.blocks)
}

export function createSync({ disk, db, connection, isOpen, wake = () => {}, now = Date.now, rand = Math.random, limits = { save: 10_000, send: 30_000 } }: SyncDeps) {
  const queue = createQueue({ disk: disk as never, now })
  let owner: string | null = null // who is signed in
  let open = false // and has passed the app lock
  /** Open on the server's last word about the lock only: this asks it again. Nothing is sent before it has answered; the person may have to unlock first. */
  let unsure: (() => void) | undefined
  let active = true // the app is on the screen
  let turn = 0 // changes with each opening and closing
  let ready: Promise<unknown> = Promise.resolve() // settles once the waiting changes have been read
  let engine: ReturnType<typeof createEngine> | null = null
  let confirmed: (table: string, what: Confirmed) => void = () => {}
  /** Saves that are waiting for the server's answer. */
  const direct = new Set<{ changes: Change[]; settled: Promise<void> }>()
  const listeners = new Set<() => void>()
  const tell = () => listeners.forEach((l) => l())

  // ------------------------------------------------------------ requests
  const ask = <T>(ms: number, send: (opts: Opts) => Promise<T>) => askWithin(connection, ms, send)
  const timed = {
    get: (t: string, id: string) => ask(limits.send, (o) => db.get(t, id, o)),
    find: (t: string, match: object) => ask(limits.send, (o) => db.find(t, match, o)),
    insert: (t: string, rows: object[], opts?: object) => ask(limits.send, (o) => db.insert(t, rows, { ...opts, ...o })),
    update: (t: string, id: string, patch: object, opts?: object) => ask(limits.send, (o) => db.update(t, id, patch, { ...opts, ...o })),
    remove: (t: string, id: string, opts?: object) => ask(limits.send, (o) => db.remove(t, id, { ...opts, ...o })),
  }

  // ------------------------------------------------------------ whose changes, and when
  function begin() {
    const mine = ++turn
    ready = queue.open(owner!).then(() => {
      if (mine !== turn) return
      engine = createEngine({
        db: timed,
        queue,
        applied: (table, what) => confirmed(table, what),
        online: () => active && !unsure && (knocking || !connection.isDown()), // nothing at all is sent while this says no
        isOpen: (table) => ask(limits.send, () => isOpen(table)),
        now,
        rand,
      })
      engine.subscribe(tell)
      tell()
      go() // what was left over from last time
    })
  }
  function shut() {
    const mine = ++turn
    engine?.stop()
    engine = null
    clearTimeout(timer)
    layers()
    tell()
    // A save under way at this very moment may still have to be kept, so the queue stays open (unseen) until that is known: 10 seconds at most.
    void Promise.all([...direct].map((d) => d.settled)).then(() => { if (mine === turn) queue.close() })
  }

  // ------------------------------------------------------------ when to try
  let timer: ReturnType<typeof setTimeout> | undefined
  let tries = 0
  let knocking = false
  /** Send everything that waits, if the app is on the screen. While the server cannot be reached, this is also how it is noticed that it can be again. */
  function go() {
    if (!engine) return
    tries = 0
    if (connection.isDown()) void knock()
    else void engine.flush({ force: true })
  }
  async function knock() {
    clearTimeout(timer)
    const e = engine
    if (!e) return
    wake()
    knocking = true
    const round = e.flush({ force: true }) // asks `online` before it returns
    knocking = false
    await round
    if (e === engine) again(Math.min(LONGEST_PAUSE_MS, backoffDelay(++tries, rand)))
  }
  /** While the server cannot be reached: later and later, and only as long as the app is on the screen and something waits. */
  function again(ms: number) {
    clearTimeout(timer)
    if (engine && active && !unsure && connection.isDown() && queue.all().some((o) => o.status === 'pending')) timer = setTimeout(() => void knock(), ms)
  }
  connection.subscribe(() => {
    tell()
    if (connection.isDown()) { tries = 0; again(SOON_MS * 4) } else go()
  })

  // ------------------------------------------------------------ what the screens show
  /** The waiting changes by table: a table's list stays the same array until its rows on the screen are different ones. */
  let byTable = new Map<string, Waiting[]>()
  let version = 0
  const laid = new Map<string, { rows: Row[]; over: Waiting[]; out: Row[] }>()
  const rowListeners = new Set<() => void>()
  function layers() {
    const next = new Map<string, Waiting[]>()
    for (const o of open ? queue.all() : NOTHING) next.set(o.table, [...(next.get(o.table) ?? []), o])
    let other = false
    for (const t of new Set([...byTable.keys(), ...next.keys()])) {
      const was = byTable.get(t) ?? NOTHING
      if (!sameRows(was, next.get(t) ?? NOTHING)) other = true
      else next.set(t, was)
    }
    byTable = next
    if (!other) return
    version++
    rowListeners.forEach((l) => l())
  }
  queue.subscribe(() => {
    layers()
    tell()
    // Something new, or something a round that belongs to an earlier opening has settled.
    if (!engine || engine.getSnapshot().running) return
    if (connection.isDown()) { tries = 0; again(SOON_MS) } else engine.schedule()
  })

  let status: SyncStatus = { offline: false, sending: false, signIn: false, waiting: 0, failed: 0, conflicts: 0, total: 0 }
  function getStatus(): SyncStatus {
    const s = engine?.getSnapshot()
    const is: SyncStatus = {
      offline: connection.isDown(), sending: !!s?.running && s.total > 0, signIn: s?.paused === 'auth',
      waiting: s?.pending ?? 0, failed: s?.failed ?? 0, conflicts: s?.conflicts ?? 0, total: s?.total ?? 0,
    }
    if ((Object.keys(is) as (keyof SyncStatus)[]).some((k) => is[k] !== status[k])) status = is
    return status
  }

  // ------------------------------------------------------------ saving
  /**
   * Saves changes with one request (`send`), or keeps them on the phone when there is no answer: then the result is null. Rejects when the server said no, and
   * when the changes could not be kept either, so "saved" is never said too early. `make` describes the changes, each with its row as it is at that moment.
   */
  async function save<T>(make: () => Change[], send: (opts: Opts) => Promise<T>): Promise<T | null> {
    const who = queue.owner()
    let settle = () => {}
    const mine = { changes: make(), settled: new Promise<void>((r) => { settle = r }) }
    // Two saves of the same row under way at once could arrive in the other order, or the first be kept and go out after the second.
    const earlier = [...direct].filter((d) => aboutTheSame(d.changes, mine.changes)).map((d) => d.settled)
    direct.add(mine)
    try {
      await Promise.all([ready, ...earlier])
      const changes = make() // again: an earlier save may have changed the row, and the person's own change is no question to ask them later
      let failure: Error | null = null
      if (open && !unsure && !connection.isDown() && !changes.some(queue.isBehind)) {
        try {
          return await ask(limits.save, send)
        } catch (e) {
          if (!toAppError(e).isNetwork) throw e
          failure = e as Error // it may have arrived all the same
        }
      }
      for (const change of changes) {
        const kept = who !== null && queue.owner() === who && (await queue.keep({ ...change, tried: failure !== null }))
        if (!kept) throw failure ?? noAnswer()
      }
      return null
    } finally {
      direct.delete(mine)
      settle()
    }
  }

  return {
    // --------------------------------- the app tells: who, may they, are they here
    /** Who is signed in. Called for every news about the sign-in: a renewed one lets go what waited for it. */
    setOwner(uid: string | null) {
      if (uid === owner) return void (engine?.getSnapshot().paused && engine.resume())
      if (open) { open = false; shut() }
      owner = uid
    },
    /**
     * Whether the app lock has been passed. Until then, and whenever the app is locked, nothing is read, shown or sent. `ask`: the app is open without an answer
     * from the server about its lock, and this asks again. Changes are then shown and kept as without a connection, and sent once it is left out.
     */
    setAccess(yes: boolean, ask?: () => void) {
      if (owner === null) return
      const waited = !!unsure
      unsure = ask
      if (yes !== open) {
        open = yes
        if (open) begin()
        else shut()
      } else if (open && waited && !unsure) go()
    },
    /** Whether the app is on the screen. Coming back to it is a good moment to try. */
    setActive(yes: boolean) {
      if (yes === active) return
      active = yes
      if (active) go()
      else clearTimeout(timer)
    },
    onConfirmed(show: typeof confirmed) { confirmed = show },

    // --------------------------------- the store
    /** Can a change to this table wait on the phone? */
    holds: (table: string) => open && WAITS.has(table),
    save,
    isDown: connection.isDown,
    whileUp: connection.whileUp,
    /** The waiting changes laid over the server's rows. The same array until one of the two changes. */
    overlay(table: string, rows: Row[]): Row[] {
      const over = byTable.get(table)
      if (!over?.length) return rows
      const last = laid.get(table)
      if (last?.rows === rows && last.over === over) return last.out
      const out = queue.overlay(table, rows) as Row[]
      laid.set(table, { rows, over, out })
      return out
    },
    /** For a screen of one table: changes only with the rows it shows. */
    waitingFor: (table: string) => byTable.get(table) ?? NOTHING,
    /** The same for a screen of several tables. */
    rowsVersion: () => version,
    subscribeRows: (l: () => void) => { rowListeners.add(l); return () => { rowListeners.delete(l) } },

    // --------------------------------- the person
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } },
    getStatus,
    entries: () => (open ? queue.all() : NOTHING),
    tryNow: () => (unsure ? unsure() : go()),
    retry: (id: string) => void engine?.retry(id),
    discard: (id: string) => void engine?.discard(id),
    resolve: (id: string, choice: 'mine' | 'theirs' | Record<string, 'mine' | 'theirs'>) => void engine?.resolve(id, choice),
    /** How many changes of this account are on the phone, known also while the app is locked. */
    count: async (uid: string) => (queue.owner() === uid && queue.isRead() ? queue.all().length : disk.count(uid)),
    /** The account is gone, and its changes and their key with it. */
    wipe: (uid: string) => queue.wipe(uid),
  }
}
export type Sync = ReturnType<typeof createSync>

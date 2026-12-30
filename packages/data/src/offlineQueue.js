// The queue of changes made while the server could not be reached, kept on the device until each one is confirmed. The web app and the phone share it; how it
// is encrypted and where it is written is theirs (`disk`). A change leaves ONLY when the server accepted it or the person threw it away.
import { MERGE_COLUMNS, coalesce, layOver, rowKey } from '@lifetrack/core/offlineSync'
import { CONFLICT_KEYS, DEFAULTS } from '@lifetrack/constants/schema'
import { uid } from '@lifetrack/utils'

/**
 * One waiting change. `rowId`: the row it is about (the id a new row will have). `base`: the row as this device last saw it, which is what the server's row is
 * compared with when the change is sent. `tried`: false only while it is certain that it never reached the server (see coalesce).
 * @typedef {{
 *   id: string, user: string, seq: number, createdAt: number, table: string, kind: 'insert' | 'update' | 'upsert' | 'remove',
 *   rowId?: string, rows?: any[], patch?: any, base?: any, keys?: string[], ignoreDuplicates?: boolean, copyOf?: string, today?: string,
 *   tried?: boolean, sending?: boolean, status: 'pending' | 'failed' | 'conflict', attempts: number, nextAt: number, netFails?: number, lastError?: string | null,
 *   conflict?: { reason: string, fields: { key: string, mine: any, theirs: any, base: any }[], rest?: any, server: any, found: number },
 * }} Waiting
 * @typedef {Pick<Waiting, 'table' | 'kind' | 'rowId' | 'rows' | 'patch' | 'base' | 'keys' | 'ignoreDuplicates' | 'copyOf' | 'today' | 'tried'>} Change
 */

/** Does this change make new rows? */
export const adds = (op) => op.kind === 'insert' || (op.kind === 'upsert' && !op.base)
/** What a change is about: ids, and the columns the database keeps unique (one habit log a day, whatever its id). */
function touches(op) {
  const cols = op.keys?.length ? op.keys : CONFLICT_KEYS[op.table]?.split(',')
  const ids = [op.rowId, op.copyOf, ...(op.rows?.map((r) => r.id) ?? [])].filter(Boolean)
  const keys = [...(op.rows ?? []), op.base, op.patch && { ...op.base, ...op.patch }].map((r) => rowKey(cols, r)).filter((k) => k !== null)
  return [...ids.map((id) => `${op.table}:${id}`), ...keys.map((k) => `${op.table}?${k}`)]
}
/**
 * Changes in the order they were made: `blocks` tells whether one has to wait for any added before it, because that is about the same row or the same unique
 * key, or makes a row that this one mentions (a note about a task made offline), or because this one deletes a row that the other mentions.
 */
export function createLine() {
  const held = new Set()
  const unborn = new Set()
  const ahead = []
  const named = new Set()
  /** Does a change ahead point to this row, or did its row until then? Every text in them is noted, once, and only when there is a delete to check. */
  const isNamed = (id) => {
    for (const { rows, patch, base } of ahead.splice(0)) JSON.stringify([rows, patch, base], (_, v) => (typeof v === 'string' && named.add(v), v))
    return named.has(id)
  }
  return {
    blocks(op) {
      if (touches(op).some((k) => held.has(k))) return true
      // Deleted first, it takes the other's row along (a milestone just moved to another goal), or that one is refused (a new note about it).
      if (op.kind === 'remove') return isNamed(op.rowId)
      const text = unborn.size ? JSON.stringify([op.rows, op.patch]) : ''
      return [...unborn].some((id) => text.includes(id))
    },
    add(op) {
      // One change to the settings that waits for the person holds up no other: each is merged on its own.
      if (op.status !== 'pending' && MERGE_COLUMNS[op.table]) return
      touches(op).forEach((k) => held.add(k))
      if (op.kind !== 'remove') ahead.push(op)
      if (adds(op)) for (const r of op.rows) if (r.id) unborn.add(r.id)
    },
  }
}
/** Does this change have to go behind one of `earlier`? */
const waitsFor = (earlier, change) => {
  const line = createLine()
  earlier.forEach(line.add)
  return line.blocks(change)
}

/**
 * @param {{
 *   disk: { read(user: string): Promise<Waiting[]>, write(entry: Waiting): Promise<any>, erase(entry: Waiting): Promise<any>, wipe(user?: string): Promise<any> },
 *   shared?: boolean, tell?: () => void, now?: () => number,
 * }} deps
 *   disk    where changes are kept. `read` leaves out what it cannot decrypt, and rejects when it cannot read at all
 *   shared  others write to the same disk (the web's tabs): it is read again before each round of sending
 *   tell    called once a change made here is on the disk (the web tells its other tabs, which read it there)
 */
export function createQueue({ disk, shared = false, tell = () => {}, now = Date.now }) {
  /** @type {string | null} */
  let owner = null
  /** @type {Waiting[]} this person's changes, oldest first; a new array each time something changes */
  let ops = []
  let read = false
  /** @type {Promise<any>} */
  let chain = Promise.resolve()
  /** @type {Set<() => void>} */
  const subs = new Set()
  const emit = () => subs.forEach((f) => f())

  // Changes whose latest version is not on the disk (yet, or because writing failed), and ones whose erasing is not done: reading the disk undoes neither.
  /** @type {Map<string, object>} */
  const unsaved = new Map()
  /** @type {Set<string>} */
  const gone = new Set()
  /** Disk work one after another, in the order the changes were made. Resolves to whether it worked; a failure never breaks the queue in memory. */
  const onDisk = (work, done) => {
    const p = chain.then(work).then(
      () => (done(), true),
      () => false,
    )
    chain = p
    return p
  }
  const write = (op) => {
    const version = {}
    unsaved.set(op.id, version)
    const { sending: _s, ...entry } = op
    return onDisk(
      () => disk.write(entry),
      () => unsaved.get(op.id) === version && unsaved.delete(op.id),
    )
  }
  const erase = (op) => {
    gone.add(op.id)
    unsaved.delete(op.id)
    return onDisk(
      () => disk.erase(op),
      () => gone.delete(op.id),
    )
  }
  /**
   * Replace the list: what is new or different is written down (`lastFirst`: beginning with the latest), what is no longer in it is erased. Resolves to
   * whether all of that worked.
   */
  function set(next, { lastFirst = false } = {}) {
    const was = new Set(ops)
    const have = new Set(next.map((o) => o.id))
    const changed = next.filter((o) => !was.has(o))
    const work = [...ops.filter((o) => !have.has(o.id)).map(erase), ...(lastFirst ? changed.reverse() : changed).map(write)]
    ops = next
    emit()
    return Promise.all(work).then((all) => {
      tell()
      return all.every(Boolean)
    })
  }

  /**
   * Read this person's changes from the disk (again). In turn with the writing: what changes here during the reading is written after it, so it still counts as
   * unsaved (or gone) when the two are put together. Written in between, it would be neither on the disk as read nor marked as newer, and be left out.
   */
  function reload() {
    const who = owner
    if (!who) return Promise.resolve()
    const reading = chain.then(() => disk.read(who)).then(
      (found) => combine(who, found),
      () => {}, // cannot be read now: keep what is in memory
    )
    chain = reading.catch(() => {})
    return reading
  }
  function combine(who, found) {
    if (owner !== who) return // signed out meanwhile
    // What changed here since the reading began wins over the disk, and a change being sent right now keeps its state in memory.
    const memory = new Map(ops.map((o) => [o.id, o]))
    const merged = found.filter((o) => !gone.has(o.id)).map((o) => ((unsaved.has(o.id) || memory.get(o.id)?.sending) && memory.get(o.id)) || o)
    const have = new Set(merged.map((o) => o.id))
    ops = [...merged, ...ops.filter((o) => !have.has(o.id) && unsaved.has(o.id))].sort((a, b) => a.seq - b.seq)
    read = true
    emit()
  }

  /** Whose changes are shown and sent from now on. Resolves once they have been read. */
  async function open(user) {
    if (owner === user) return
    owner = user
    read = false
    ops = []
    emit()
    await reload()
  }

  const enter = (change) => {
    const at = now()
    const seq = Math.max(at * 1000, (ops.at(-1)?.seq ?? 0) + 1) // in the order they were made, whatever the clock does
    return { id: uid(), user: owner, seq, createdAt: at, status: 'pending', attempts: 0, nextAt: 0, tried: false, ...change }
  }
  /**
   * Add a change (or fold it into an earlier one). Resolves to whether it is on the disk now; it is in the list at once either way.
   * @param {Change} change
   * @returns {Promise<boolean>}
   */
  function enqueue(change) {
    const entry = /** @type {Waiting} */ (enter(change))
    const { queue, merged } = coalesce(ops, entry, waitsFor)
    return set(merged ? queue : [...ops, entry])
  }
  /**
   * The same for a device that must not say "saved" before it is: a change that cannot be written down is taken back, and the answer is false.
   * @param {Change} change
   */
  async function keep(change) {
    const who = owner
    const before = ops
    const done = enqueue(change)
    const after = ops
    if (await done) return true
    if (owner !== who) return false // closed meanwhile (locked, signed out): it is neither on the disk nor in memory
    const mine = after.filter((o) => !before.includes(o))
    const lost = before.filter((o) => !after.includes(o))
    // Accepted by the server in the meantime, or on its way there: then it is saved, or will be.
    const left = (o) => {
      const is = ops.find((x) => x.id === o.id)
      return !is || is.sending || is.tried !== o.tried
    }
    if (mine.some(left)) return true
    const ids = new Set([...mine, ...lost].map((o) => o.id))
    lost.forEach((o) => gone.delete(o.id))
    void set([...ops.filter((o) => !ids.has(o.id)), ...lost].sort((a, b) => a.seq - b.seq))
    return false
  }

  return {
    subscribe(f) {
      subs.add(f)
      return () => void subs.delete(f)
    },
    /** The list, oldest first: a new array on every change (for useSyncExternalStore). */
    all: () => ops,
    /** How many of them are not on the disk yet (or could not be written): closing the app now would lose those. */
    unwritten: () => ops.filter((o) => unsaved.has(o.id)).length,
    owner: () => owner,
    /** False while the disk could not be read: "nothing is waiting" is not known then. */
    isRead: () => read,
    open,
    /** Stop showing and sending them. They stay on the disk, encrypted, until this person signs in again. */
    close() {
      owner = null
      ops = []
      emit()
    },
    reload,
    /** Before a round of sending: look at the disk if someone else writes to it, or if it could not be read before. */
    refresh: async () => void ((shared || !read) && (await reload())),
    /** Resolves once everything so far is on the disk. */
    settled: () => chain,
    /** Delete a person's changes (their account was deleted). Without one: everybody's. */
    async wipe(user) {
      await onDisk(
        () => disk.wipe(user),
        () => {},
      )
      if (user && user !== owner) return
      ops = []
      emit()
    },
    enqueue,
    keep,
    /** Change fields of one entry (status, attempts, nextAt …). Resolves to whether it is on the disk. */
    patch: (id, fields) => set(ops.map((o) => (o.id === id ? { ...o, ...fields } : o))),
    /** Settled one way or the other. Takes the entry, which may have left the list when the person signed out while it was being sent. */
    drop: (entry) => (ops.some((o) => o.id === entry.id) ? set(ops.filter((o) => o.id !== entry.id)) : erase(entry)),
    /** Marks an entry as being sent (in memory only). */
    setSending(id, on) {
      ops = ops.map((o) => (o.id === id ? { ...o, sending: on || undefined } : o))
      emit()
    },
    /**
     * The row `from` (a stand-in) turned out to be there as `to`: whatever waits means that one. Ids are uuids, so a text replacement is exact. The change
     * that found out is written last: if the app is closed in between, it finds out again.
     */
    rename: (from, to) =>
      set(
        ops.map((o) => {
          const text = JSON.stringify(o)
          return text.includes(from) ? JSON.parse(text.replaceAll(from, to)) : o
        }),
        { lastFirst: true },
      ),
    forTable: (table) => ops.filter((o) => o.table === table),
    /**
     * Does this change have to go behind one that is waiting? Sent at once, it would be undone when that one arrives, or be refused.
     * @param {Change} change
     */
    isBehind: (change) => waitsFor(ops, change),
    /** Is a change to this row waiting? */
    hasQueued: (table, rowId) => ops.some((o) => o.table === table && (o.rowId === rowId || !!o.rows?.some((r) => r.id === rowId))),
    stateOfRow: (table, rowId) => ops.find((o) => o.table === table && (o.rowId === rowId || !!o.rows?.some((r) => r.id === rowId)))?.status ?? null,
    /** The waiting changes laid over rows from the server (see layOver). */
    overlay: (table, rows, options = {}) =>
      layOver(
        ops.filter((o) => o.table === table),
        rows,
        { defaults: DEFAULTS[table], ...options },
      ),
  }
}

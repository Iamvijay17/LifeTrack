// Sends the queue of waiting changes (offlineQueue) to the server in order, once each, and decides what to do with every answer. Shared by the web app and the phone.
//  · Nothing is dropped unless the server accepted it or the person threw it away.
//  · Every send is safe to repeat: new rows carry their final id (a repeat that finds the row already there counts as done), edits are checked against the
//    row's updated_at so they never overwrite a newer version, deletes of rows that are gone are done.
//  · Errors are sorted (see classifyError): no connection waits and tries again; a server hiccup backs off 2s, 4s, 8s … up to 5 minutes; an expired sign-in
//    waits for a new one; a locked app or module waits until it is open; anything the server will never accept stops and asks the person.
import { BACKOFF, MERGE_COLUMNS, backoffDelay, classifyError, planRemove, planUpdate, resolvePatch, rowKey } from '@lifetrack/core/offlineSync'
import { followingTask } from '@lifetrack/core/recurrence'
import { CONFLICT_KEYS } from '@lifetrack/constants/schema'
import { AppError, toAppError } from './errors'

const NETWORK_WAIT_MS = 30_000
const LOCKED_WAIT_MS = 60_000
const again = (message) => Object.assign(new AppError(message), { status: 503 })
const LOCKED = 'LifeTrack is locked. This is saved to your account once it is unlocked.'
const STOPPED = new AppError('Signed out.')
const REFUSED = /^2[23]/ // the database checked the values and said no: the row is certainly not there

/** New rows as they are sent: with the time they were made here, and nothing the database sets itself (every table but the history has created_at). */
const asNew = (op) => op.rows.map(({ user_id: _u, updated_at: _t, ...r }) => (op.table === 'application_history' ? r : { created_at: new Date(op.createdAt).toISOString(), ...r }))
const adds = (op) => op.kind === 'insert' || (op.kind === 'upsert' && !op.base)
/** What a change is about: ids, and the columns the database keeps unique (one habit log a day, whatever its id). Later changes to any of it wait for it. */
function touches(op) {
  const cols = op.keys?.length ? op.keys : CONFLICT_KEYS[op.table]?.split(',')
  const ids = [op.rowId, op.copyOf, ...(op.rows?.map((r) => r.id) ?? [])].filter(Boolean)
  const keys = [...(op.rows ?? []), op.base, op.patch && { ...op.base, ...op.patch }].map((r) => rowKey(cols, r)).filter((k) => k !== null)
  return [...ids.map((id) => `${op.table}:${id}`), ...keys.map((k) => `${op.table}?${k}`)]
}
/** An occurrence of something that repeats exists once, whoever adds it first. */
const OCCURRENCE = { tasks: ['series_id', 'due_date'], transactions: ['recurring_rule_id', 'recurring_date'] }

/**
 * @param {{
 *   db: any,
 *   queue: ReturnType<typeof import('./offlineQueue').createQueue>,
 *   applied: (table: string, confirmed: { rows: any[], removedIds: string[] }) => void,
 *   online?: () => boolean,
 *   exclusive?: (run: () => Promise<void>) => Promise<any>,
 *   isOpen?: (table: string) => Promise<boolean>,
 *   report?: (e: Error) => void,
 *   now?: () => number, rand?: () => number,
 * }} deps
 *   db         the data adapter (get/find/insert/update/remove)
 *   applied    called with what the server confirmed, so the screen can show it
 *   online     false: known to have no connection, so nothing is tried
 *   exclusive  runs a round while no other tab does (or not at all)
 *   isOpen     may this person see the table right now? A locked one answers with nothing, which must not be taken for "deleted on another device"
 */
export function createEngine({ db, queue, applied, online = () => true, exclusive = (run) => run(), isOpen = async () => true, report = () => {}, now = Date.now, rand = Math.random }) {
  const state = { running: false, paused: /** @type {'auth' | null} */ (null), lastSyncAt: /** @type {number | null} */ (null) }
  const listeners = new Set()
  /** @type {any} */
  let timer
  let stopped = false
  let reached = false // has the server answered in this round?
  /** @type {Map<string, number>} tables that were locked when last tried, and when to try again */
  const lockedUntil = new Map()
  const dueAt = (op) => Math.max(op.nextAt, lockedUntil.get(op.table) ?? 0)

  // ------------------------------------------------------------ whose turn it is
  /** The changes with nothing earlier in their way: none waits for the same row, or for a new row that they mention (a note about a task made offline). */
  function inTurn() {
    const out = []
    const held = new Set()
    const unborn = new Set()
    for (const op of queue.all()) {
      const keys = touches(op)
      const text = unborn.size ? JSON.stringify([op.rows, op.patch]) : ''
      if (op.status === 'pending' && !op.sending && !keys.some((k) => held.has(k)) && ![...unborn].some((id) => text.includes(id))) out.push(op)
      // One change to the settings that waits for the person holds up no other: each is merged on its own.
      if (op.status === 'pending' || !MERGE_COLUMNS[op.table]) keys.forEach((k) => held.add(k))
      if (adds(op)) for (const r of op.rows) if (r.id) unborn.add(r.id)
    }
    return out
  }

  function view() {
    const ops = queue.all()
    const count = (status) => ops.filter((o) => o.status === status).length
    return {
      running: state.running,
      paused: state.paused,
      pending: count('pending'),
      failed: count('failed'),
      conflicts: count('conflict'),
      total: ops.length,
      lastSyncAt: state.lastSyncAt,
      nextAt: ops.filter((o) => o.status === 'pending' && o.nextAt > now()).reduce((m, o) => Math.min(m, o.nextAt), Infinity),
    }
  }
  let snap = view()
  const refresh = () => {
    const v = view()
    if (JSON.stringify(v) === JSON.stringify(snap)) return
    snap = v
    listeners.forEach((f) => f())
  }
  const unsubscribe = queue.subscribe(refresh)

  // ------------------------------------------------------------ one change
  const ask = async (name, ...args) => {
    if (stopped) throw STOPPED
    const out = await db[name](...args)
    reached = true
    return out
  }
  /** From here on it may have reached the server, and that is written down before it is sent: the app can be closed at any moment. */
  const write = async (op, name, ...args) => {
    if (op.tried !== true) await queue.patch(op.id, { tried: true })
    return ask(name, ...args)
  }
  const mustBeOpen = async (table) => {
    if (!(await isOpen(table))) throw Object.assign(new AppError(LOCKED), { isLocked: true })
  }
  /** The row was made here under an id of its own, but it is `row` on the server: all that waits for the stand-in is meant for that one. */
  const adopt = (table, from, row) => {
    if (!from || from === row.id || stopped) return
    void queue.rename(from, row.id)
    applied(table, { rows: [row], removedIds: [from] })
  }
  const done = (rows, removedIds = []) => ({ rows, removedIds })

  /** Resolves to what the server confirmed, or null when the person has to choose (which is on the entry then). */
  function attempt(op) {
    if (op.kind === 'insert') return sendInsert(op)
    if (op.kind === 'update') return sendUpdate(op, op.rowId, op.patch, op.base)
    if (op.kind === 'remove') return sendRemove(op)
    return sendUpsert(op)
  }

  async function sendInsert(op) {
    let rows = asNew(op)
    if (op.copyOf) {
      // The next occurrence of a repeating task: a copy of the task as the server has it, not as an old screen showed it.
      const task = await ask('get', 'tasks', op.copyOf)
      if (!task) await mustBeOpen('tasks')
      const series = task?.series_id ? await ask('find', 'tasks', { series_id: task.series_id }) : []
      const next = task && followingTask(task, series, op.today)
      if (!next) return done([], [rows[0].id]) // it does not repeat any more, or is gone
      const { id, created_at } = rows[0]
      rows = [{ ...asNew({ ...op, rows: [next] })[0], id, created_at }]
    }
    // Look first, unless it is certain that this would be a waste: the answer to an earlier try may have been lost, and without a connection a look fails
    // before anything counts as tried.
    const ids = rows.map((r) => r.id)
    const there = async () => {
      const have = (await Promise.all(ids.map((id) => ask('get', op.table, id)))).filter(Boolean)
      // They were added in one go, so one of them is enough: the others have been deleted since.
      return have.length ? done(have, ids.filter((id) => !have.some((h) => h.id === id))) : null
    }
    if (op.tried !== false || !reached) {
      const found = (await ask('get', op.table, ids[0])) && (await there())
      if (found) return found
    }
    try {
      return done(await write(op, 'insert', op.table, rows, { as: op.user }))
    } catch (e) {
      if (e?.code !== '23505') throw e
      const found = await there()
      if (found) return found
      const cols = OCCURRENCE[op.table]
      const [twin] = cols && rows.length === 1 && cols.every((c) => rows[0][c]) ? await ask('find', op.table, Object.fromEntries(cols.map((c) => [c, rows[0][c]]))) : []
      if (!twin) throw e // a unique rule on other columns: that is a real refusal
      // Another device (or the server) added this occurrence meanwhile: theirs stands, never both.
      adopt(op.table, ids[0], twin)
      return done([twin], [ids[0]])
    }
  }

  async function sendUpdate(op, rowId, patch, base) {
    const server = await ask('get', op.table, rowId)
    if (!server) await mustBeOpen(op.table)
    const plan = planUpdate({ table: op.table, base, patch, server })
    if (plan.action === 'noop') return done([plan.row])
    if (plan.action === 'conflict') return choose(op, plan, server)
    try {
      return done([await write(op, 'update', op.table, rowId, plan.patch, { ifUpdatedAt: plan.ifUpdatedAt })])
    } catch (e) {
      if (e?.code !== 'CONFLICT') throw e
      throw again('The row changed while saving; trying again.') // the next look plans with the newer row
    }
  }

  async function sendRemove(op) {
    const server = await ask('get', op.table, op.rowId)
    if (!server) await mustBeOpen(op.table)
    const plan = planRemove({ base: op.base, server })
    if (plan.action === 'conflict') return choose(op, plan, server)
    if (plan.action === 'apply') {
      try {
        await write(op, 'remove', op.table, op.rowId, { ifUpdatedAt: plan.ifUpdatedAt })
      } catch (e) {
        if (e?.code !== 'CONFLICT') throw e
        const still = await ask('get', op.table, op.rowId)
        // Unchanged, yet the delete was refused: a locked module or a rule, not a conflict. Say so and keep the row.
        if (still?.updated_at === plan.ifUpdatedAt) throw new AppError('This could not be deleted. It may be locked: unlock it and try again.', { code: '42501' })
        if (still) throw again('The row changed while deleting; trying again.')
      }
    }
    return done([], [op.rowId])
  }

  // An upsert is stored one row per entry. It becomes an insert if no row matches its key, otherwise an edit of the row that does.
  async function sendUpsert(op) {
    const [row] = asNew(op)
    const keys = op.keys ?? []
    // A table with one row per person (its key is user_id alone) has nothing to match on: the only row it returns is the person's own.
    const [server] = await ask('find', op.table, keys.length ? Object.fromEntries(keys.filter((k) => k !== 'user_id').map((k) => [k, row[k]])) : { id: row.id })
    if (!server) {
      try {
        return done(await write(op, 'insert', op.table, [row], { as: op.user }))
      } catch (e) {
        if (e?.code !== '23505') throw e
        throw again('A matching row appeared while saving; trying again.')
      }
    }
    adopt(op.table, op.rowId, server)
    // Ours, from an earlier try whose answer was lost: what it looks like now is what somebody made of it since.
    if (op.ignoreDuplicates || (op.tried !== false && !op.base && row.id && server.id === row.id)) return done([server])
    const { id: _id, created_at: _c, ...patch } = row
    // No remembered version means this device never saw the row: any difference is a conflict, never a silent overwrite.
    return sendUpdate(op, server.id, patch, op.base ?? {})
  }

  async function choose(op, { reason, fields, rest }, server) {
    void queue.patch(op.id, { status: 'conflict', conflict: { reason, fields, rest, server: server ?? null, found: now() } })
    return null
  }

  /** Send one change. Returns 'done', 'next' (something else may go) or 'stop' (this round is over). */
  async function send(op, closed) {
    try {
      const out = await attempt(op)
      if (!out) return 'next'
      void queue.drop(op)
      if (stopped) return 'stop' // somebody else may be signed in by now: it is saved, but not theirs to see
      state.lastSyncAt = now()
      state.paused = null
      lockedUntil.delete(op.table)
      applied(op.table, out)
      return 'done'
    } catch (raw) {
      let e = toAppError(raw)
      if (e.code === '42501' && !stopped) e = await mustBeOpen(op.table).then(() => e, toAppError)
      if (stopped) return 'stop' // it stays on the device and goes out after the next sign-in
      if (e.isLocked) {
        closed.add(op.table)
        lockedUntil.set(op.table, now() + LOCKED_WAIT_MS)
        void queue.patch(op.id, { lastError: e.message })
        return 'next'
      }
      const kind = classifyError(e)
      if (kind === 'network') {
        // Not the change's fault: it is not counted as an attempt, but retries still space out (2s … 30s) while the connection stays down.
        const netFails = (op.netFails ?? 0) + 1
        void queue.patch(op.id, { lastError: e.message, netFails, nextAt: now() + Math.min(NETWORK_WAIT_MS, backoffDelay(netFails, rand)) })
        return 'stop'
      }
      if (kind === 'auth') {
        state.paused = 'auth'
        void queue.patch(op.id, { lastError: e.message })
        return 'stop'
      }
      const attempts = (op.attempts ?? 0) + 1
      if (kind === 'transient' && attempts < BACKOFF.maxAttempts) {
        void queue.patch(op.id, { attempts, lastError: e.message, nextAt: now() + backoffDelay(attempts, rand) })
        return 'next'
      }
      // Never accepted, or out of attempts: keep the change, tell the person, let them retry or throw it away.
      void queue.patch(op.id, { status: 'failed', attempts, lastError: e.message, ...(REFUSED.test(e.code ?? '') ? { tried: false } : {}) })
      report(new Error(`Sync of ${op.table} ${op.kind} failed: ${e.message}`))
      return 'next'
    }
  }

  // -------------------------------------------------------------- the round
  /** @type {Promise<any> | null} */
  let flushing = null
  async function round(force) {
    state.running = true
    reached = false
    refresh()
    try {
      await queue.refresh()
      const seen = new Set()
      const closed = new Set()
      while (!stopped) {
        const next = inTurn().find((op) => !seen.has(op.id) && !closed.has(op.table) && (force || dueAt(op) <= now()))
        if (!next) break
        seen.add(next.id)
        queue.setSending(next.id, true)
        const r = await send(next, closed)
        queue.setSending(next.id, false)
        if (r === 'stop') break
      }
    } finally {
      state.running = false
      flushing = null
      schedule()
      refresh()
    }
  }
  /** Send everything that is due (`force`: also what is waiting for its next try). One round at a time. */
  function flush({ force = false } = {}) {
    if (flushing) return flushing
    if (stopped || !online()) return Promise.resolve()
    const p = exclusive(() => round(force)).finally(() => {
      if (flushing === p) flushing = null // another tab was at it: nothing ran here
    })
    flushing = p
    return p
  }

  /** Wake up when the earliest retry is due. A change that waits for an earlier one, or for the person, wakes nobody. */
  function schedule() {
    clearTimeout(timer)
    if (stopped || state.paused) return
    const due = Math.min(...inTurn().map(dueAt))
    if (due !== Infinity) timer = setTimeout(() => void flush(), Math.max(250, due - now()))
  }

  // --------------------------------------------------- the person's choices
  const find = (id) => queue.all().find((o) => o.id === id)

  /** Try a failed change again now. */
  function retry(id) {
    void queue.patch(id, { status: 'pending', attempts: 0, nextAt: 0, lastError: null })
    return flush()
  }

  /** Throw a change away; with a new row go the changes made to it since. The row goes back to what the server has. */
  function discard(id, reload) {
    const op = find(id)
    if (!op) return undefined
    const rows = adds(op) ? op.rows.map((r) => r.id).filter(Boolean) : []
    for (const o of queue.all()) if (o.id === id || (o.table === op.table && o.seq > op.seq && rows.includes(o.rowId))) void queue.drop(o)
    reload?.(op.table)
    return flush()
  }

  /**
   * Settle a conflict. `choice` is 'mine' (send this device's values), 'theirs' (keep the server's row) or an object { field: 'mine' | 'theirs' } to take each
   * field from one side. What nobody was asked about is sent either way. All of it is checked against the server row as it is by THEN, so even "mine" can
   * never silently overwrite something newer.
   */
  function resolve(id, choice) {
    const op = find(id)
    if (!op?.conflict) return undefined
    const { fields, server, reason, rest } = op.conflict
    const requeue = (extra) => void queue.patch(id, { status: 'pending', conflict: undefined, attempts: 0, nextAt: 0, lastError: null, ...extra })
    const keepServer = () => {
      void queue.drop(op)
      applied(op.table, server ? done([server]) : done([], [op.rowId ?? op.rows?.[0]?.id]))
    }
    if (op.kind === 'remove') {
      if (choice === 'theirs') keepServer()
      else requeue({ base: server ?? op.base })
    } else if (reason === 'deleted') {
      if (choice === 'theirs') keepServer()
      // Bring the row back with this device's version: a new row under the same id.
      else requeue({ kind: 'insert', rows: [{ ...op.base, ...op.patch, ...op.rows?.[0], id: op.rowId ?? op.rows?.[0]?.id }], patch: undefined, base: undefined, tried: false })
    } else {
      const picks = typeof choice === 'object' ? choice : Object.fromEntries(fields.map((f) => [f.key, choice]))
      const patch = { ...rest, ...resolvePatch(fields, picks) }
      if (!Object.keys(patch).length) keepServer()
      else requeue({ kind: 'update', rowId: server.id, rows: undefined, patch, base: server })
    }
    return flush()
  }

  return {
    flush,
    retry,
    discard,
    resolve,
    schedule,
    /** Signed in again, or unlocked: what waited for that goes now. */
    resume() {
      state.paused = null
      lockedUntil.clear()
      refresh()
      return flush({ force: true })
    },
    getSnapshot: () => snap,
    subscribe(f) {
      listeners.add(f)
      return () => void listeners.delete(f)
    },
    /** For good (signed out, or somebody else signed in). What is on its way is finished, and shown to nobody. */
    stop() {
      stopped = true
      clearTimeout(timer)
      unsubscribe()
    },
  }
}

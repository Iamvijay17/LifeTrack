import { FIELD_SETS } from './formChanges.js'

// Offline sync rules, as plain functions with no I/O: how a failed request is classified, when to retry, how queued changes merge,
// and how a queued change is checked against what the server holds now. The queue and the engine in @lifetrack/data (offlineQueue, offlineEngine), which the
// web and the phone share, call these.

// ------------------------------------------------------------------ errors
/**
 * What to do about a failed request.
 *  network    no connection: keep the change, wait for 'online', do not count it as an attempt
 *  auth       the session needs refreshing / signing in again: keep the change, pause until it does
 *  transient  the server had a hiccup (5xx, 429, timeout): retry later with backoff
 *  conflict   the row changed somewhere else (CONFLICT from a guarded write)
 *  permanent  the server will never accept this as it is (validation, permission, locked module): needs the person
 */
export function classifyError(e) {
  const code = String(e?.code ?? '')
  const status = Number(e?.status ?? e?.cause?.status ?? 0)
  const msg = String(e?.message ?? '')
  if (code === 'CONFLICT') return 'conflict'
  if (e?.isNetwork) return 'network'
  if (code === 'jwt' || code === 'PGRST301' || status === 401 || /JWT|token.*expired|session.*expired/i.test(msg)) return 'auth'
  if (status === 429 || status === 408 || status >= 500 || /timeout|timed out|temporarily|rate limit/i.test(msg)) return 'transient'
  if (/^08|^53|^57/.test(code)) return 'transient' // connection / resource / operator-intervention classes
  return 'permanent'
}

// ----------------------------------------------------------------- backoff
export const BACKOFF = { baseMs: 2_000, maxMs: 5 * 60_000, maxAttempts: 8 }

/** Exponential backoff with jitter (±20%): 2s, 4s, 8s … capped at 5 minutes. `rand` is injectable for tests. */
export function backoffDelay(attempts, rand = Math.random, cfg = BACKOFF) {
  const raw = Math.min(cfg.maxMs, cfg.baseMs * 2 ** Math.max(0, attempts - 1))
  return Math.round(raw * (0.8 + rand() * 0.4))
}

// ------------------------------------------------------------ row helpers
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
// The database returns the keys of a JSON column in its own order, so objects are compared whatever the order of their keys.
const sorted = (_, v) => (isObject(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)
const CLOCK = /^(\d\d:\d\d)(?::(\d\d)(?:\.0+)?)?$/
const INSTANT = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)(?::(\d\d)(?:\.(\d+))?)?(Z|[+-]\d\d:?\d\d)$/
/**
 * A time of day or a moment in one spelling. The database hands '10:30' back as '10:30:00' and '…10:00:00.120Z' as '…10:00:00.12+00:00'. Compared as text, a
 * change whose answer got lost looked like someone else's when it was checked again, and the person was asked to choose between their own two values.
 */
function plain(v) {
  if (typeof v !== 'string') return v
  const clock = CLOCK.exec(v)
  if (clock) return `${clock[1]}:${clock[2] ?? '00'}`
  const at = INSTANT.exec(v)
  if (!at) return v
  const [, day, time, seconds = '00', part = '', zone] = at
  const ms = Date.parse(`${day}T${time}:${seconds}.${part.padEnd(3, '0').slice(0, 3)}${zone}`)
  return Number.isNaN(ms) ? v : ms
}
const same = (a, b) => JSON.stringify(plain(a) ?? null, sorted) === JSON.stringify(plain(b) ?? null, sorted)
export { same as sameValue }
/** Columns the database owns: never part of a person's edit, never compared. */
export const SERVER_FIELDS = ['id', 'user_id', 'created_at', 'updated_at']
const editable = (o = {}) => Object.fromEntries(Object.entries(o).filter(([k]) => !SERVER_FIELDS.includes(k)))

const isBlank = (v) => v == null || v === '' || v === 0 || (typeof v === 'object' && !Object.keys(v).length)

// ----------------------------------------------------------- queue merging
/** The columns a table's rows are told apart by, as one text: how a row is recognised that may have another id on the server. Null: a part is missing. */
export function rowKey(cols, row) {
  if (!cols?.length || !row) return null
  const own = cols.filter((c) => c !== 'user_id') // a queue belongs to one account
  return own.every((c) => row[c] != null) ? JSON.stringify(own.map((c) => plain(row[c]))) : null
}
const without = (row, ...keys) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)))
const holds = (op, id) => id != null && (op.rowId === id || !!op.rows?.some((r) => r.id === id))
const sameRow = (q, change) => {
  if (q.table !== change.table) return false
  if (holds(q, change.rowId)) return true
  const key = q.kind === 'upsert' && change.kind === 'upsert' ? rowKey(change.keys, change.rows[0]) : null
  return key !== null && key === rowKey(q.keys, q.rows[0])
}
/** What the server refused is tried again once the person has changed it. */
const AGAIN = { status: 'pending', attempts: 0, nextAt: 0, lastError: null }

/** `prev` with `change` taken into it, null when nothing is left to send, undefined when the two have to stay apart. */
function fold(prev, change) {
  // Each change to the settings is compared key by key with what the person was looking at when they made it; two of them have two such rows.
  if (MERGE_COLUMNS[prev.table]) return undefined
  const adds = prev.kind === 'insert' || prev.kind === 'upsert'
  if (adds && prev.rows.length !== 1) return undefined
  // Another device may have added the same occurrence: then that row stays, and what was folded into this one would be lost with it.
  if (prev.copyOf || prev.rows?.[0].recurring_rule_id) return undefined
  if (prev.ignoreDuplicates || change.ignoreDuplicates) return undefined
  if (change.kind === 'remove') {
    if (!adds) return prev.kind === 'update' ? { ...change, base: prev.base } : undefined
    return prev.base ? { ...change, rowId: prev.base.id, base: prev.base } : null
  }
  const patch = change.kind === 'update' ? change.patch : change.kind === 'upsert' ? without(change.rows[0], 'id', 'created_at') : null
  if (!patch) return undefined
  if (adds) return { ...prev, rows: [{ ...prev.rows[0], ...patch }] }
  return prev.kind === 'update' ? { ...prev, patch: { ...prev.patch, ...patch } } : undefined
}

/**
 * Fold a new change into the last one waiting for the same row where that cannot change the outcome, so a burst of edits is sent as one request and a row that
 * was created and deleted offline never reaches the server. Never into one that may have reached the server (`tried` is not false, or it is being sent): a
 * repeat of that one counts as done as soon as the row is found there, and whatever was folded into it would be lost. Nor when that would take it ahead of one
 * it has to wait for (`waitsFor`): a link would be sent before the row it points to, a delete before the note about what is deleted.
 * Returns { queue, merged }. merged=false means the change must be appended as its own entry.
 * @param {any[]} queue
 * @param {any} change
 * @param {(later: any[], change: any) => boolean} [waitsFor] does it have to go behind one of these, made after the one it would be folded into?
 * @returns {{ queue: any[], merged: boolean, cancelled?: boolean }}
 */
export function coalesce(queue, change, waitsFor = () => false) {
  const ix = queue.map((q) => sameRow(q, change)).lastIndexOf(true)
  const prev = queue[ix]
  if (!prev || prev.sending || prev.tried !== false || prev.status === 'conflict') return { queue, merged: false }
  if (waitsFor(queue.slice(ix + 1), change)) return { queue, merged: false }
  const one = fold(prev, change)
  if (one === undefined) return { queue, merged: false }
  if (one === null) return { queue: queue.filter((_, i) => i !== ix), merged: true, cancelled: true }
  // Under the first change's name, place and time: later ones wait behind it.
  const kept = { ...one, id: prev.id, seq: prev.seq, createdAt: prev.createdAt, ...(prev.status === 'failed' ? AGAIN : {}) }
  return { queue: queue.map((q, i) => (i === ix ? kept : q)), merged: true }
}

/**
 * Lay waiting changes (of one table, oldest first) over rows fresh from the server, so a refresh while changes are waiting does not make them vanish:
 * created rows appear, edits show, deleted rows stay hidden. `defaults` fill in what the database will add to a new row; without `add` only the given rows
 * are changed.
 */
export function layOver(ops, rows, { defaults = {}, add = true } = {}) {
  let out = rows
  const fresh = (o, r) => {
    const at = new Date(o.createdAt).toISOString()
    return { ...defaults, created_at: at, updated_at: at, ...r }
  }
  for (const o of ops) {
    if (o.kind === 'update') out = out.map((r) => (r.id === o.rowId ? { ...r, ...o.patch } : r))
    else if (o.kind === 'remove') out = out.filter((r) => r.id !== o.rowId)
    else if (o.kind === 'insert') {
      const have = new Set(out.map((r) => r.id))
      if (add) out = [...out, ...o.rows.filter((r) => !have.has(r.id)).map((r) => fresh(o, r))]
    } else if (o.kind === 'upsert') {
      const [row] = o.rows
      const key = rowKey(o.keys, row)
      const i = out.findIndex((x) => (o.keys.length ? key !== null && rowKey(o.keys, x) === key : x.id === row.id))
      if (i < 0) out = add ? [...out, fresh(o, row)] : out
      else if (!o.ignoreDuplicates) out = out.map((x, j) => (j === i ? { ...x, ...without(row, 'id', 'created_at') } : x))
    }
  }
  return out
}

// -------------------------------------------------------- conflict planning
/**
 * JSON columns whose keys are settings of their own: two devices that changed different keys did not touch the same thing.
 * Not here: `score_weights` (a balance chosen as a whole), `dashboard_widgets` (its builder has a revision and asks), `banner_state` and
 * `onboarding_state` (their own stores merge them) and `automation_prefs` (one switch).
 */
export const MERGE_COLUMNS = {
  user_settings: [
    'notification_settings', 'notification_prefs', 'habit_prefs', 'calendar_prefs', 'workout_plan', 'focus_prefs', 'report_prefs', 'appearance_prefs',
  ],
}
/** A list of things with ids (quick-log reminders, saved reports): one that was added, changed or removed is a change to that one only. */
const isList = (v) => Array.isArray(v) && v.every((x) => isObject(x) && typeof x.id === 'string')
const byId = (list) => new Map((list ?? []).map((x) => [x.id, x]))
/**
 * `theirs` with what changed from `base` to `mine` laid over it. `clash`: both sides changed the same thing to different values (mine is in `value`).
 * `depth`: how many levels of keys are told apart; below that a value counts as one thing.
 */
export function mergeJson(base, mine, theirs, depth = Infinity) {
  if (same(mine, base) || same(mine, theirs)) return { value: theirs, clash: false }
  if (isList(mine) && isList(base ?? []) && isList(theirs ?? [])) {
    const [was, is, now] = [byId(base), byId(mine), byId(theirs)]
    let clash = false
    for (const id of new Set([...was.keys(), ...is.keys()])) {
      const r = mergeJson(was.get(id), is.get(id), now.get(id), 1) // an item's own parts (a schedule) belong together
      if (r.value === undefined) now.delete(id)
      else now.set(id, r.value)
      clash ||= r.clash
    }
    return { value: [...now.values()], clash }
  }
  if (depth < 1 || !isObject(mine) || !isObject(theirs)) return { value: mine, clash: !same(theirs, base) }
  const was = isObject(base) ? base : {}
  const value = { ...theirs }
  let clash = false
  for (const key of new Set([...Object.keys(was), ...Object.keys(mine)])) {
    const r = mergeJson(was[key], mine[key], theirs[key], depth - 1)
    if (r.value === undefined) delete value[key]
    else value[key] = r.value
    clash ||= r.clash
  }
  return { value, clash }
}

/**
 * A change to the account's settings, moved onto the row as it is now. Forms send whole objects ({ ...shown, one: changed }) and fields nobody touched,
 * so sending `patch` as it is would undo what was changed since. Only what differs from `shown` (what the person was looking at) is taken over.
 * @param {Record<string, any>} patch
 * @param {Record<string, any>} shown
 * @param {Record<string, any>} current
 * @returns {Record<string, any>}
 */
export function mergeSettings(patch, shown, current) {
  return Object.fromEntries(
    Object.entries(patch).map(([k, v]) => {
      if (k in shown && k in current && same(v, shown[k])) return [k, current[k]]
      return [k, MERGE_COLUMNS.user_settings.includes(k) ? mergeJson(shown[k], v, current[k]).value : v]
    }),
  )
}
/** Whether a settings change has to be worked out from the row as it is now (see mergeSettings). */
export const needsCurrentSettings = (patch) => MERGE_COLUMNS.user_settings.some((k) => k in patch)

/** Columns the app fills in along with another one: they go where that one goes, and nobody is asked about them. */
const FOLLOWS = { tasks: { status: ['started_at', 'completed_at'] } }

/**
 * Decide how a queued edit meets the row as the server holds it now.
 *  table  whose rules apply (see MERGE_COLUMNS, FIELD_SETS and FOLLOWS)
 *  base   the row as this device last saw it (before the edit); {} for a row it never saw
 *  patch  the fields this device sends
 *  server the row on the server now, or null if it is gone
 *  merge  the JSON columns to compare key by key
 * Returns one of:
 *  { action: 'apply', patch, ifUpdatedAt }       safe to send (the server changed other fields, or nothing)
 *  { action: 'noop', row }                       the server already holds exactly these values
 *  { action: 'conflict', reason, fields, rest }  the same field changed on both sides to different values, or the row was deleted. `rest`: the part of the
 *                                                edit that nobody has to be asked about; it is sent with the answer
 */
export function planUpdate({ table, base, patch, server, merge = MERGE_COLUMNS[table] ?? [] }) {
  const mine = editable(patch)
  if (!server)
    return {
      action: 'conflict',
      reason: 'deleted',
      fields: Object.keys(mine).map((key) => ({ key, mine: mine[key], theirs: undefined, base: base?.[key] })),
    }
  const clashes = []
  const send = {}
  const clash = (key, value) => clashes.push({ key, mine: value, theirs: server[key], base: base?.[key] })
  // First, and even when the row looks unchanged: what this device saw may have been an earlier waiting change laid over a newer row.
  for (const key of base ? merge : []) {
    if (!(key in mine)) continue
    const merged = mergeJson(base[key], mine[key], server[key])
    if (merged.clash) clash(key, merged.value)
    else send[key] = merged.value
    delete mine[key]
  }
  const follows = Object.entries(FOLLOWS[table] ?? {}).filter(([lead]) => lead in mine)
  const sets = FIELD_SETS[table] ?? []
  // Forms send fields nobody touched: what is there now stays. Except where they belong to one that was changed: those are sent, and asked about, together.
  const touched = Object.keys(mine).filter((k) => !base || !(k in base ? same(mine[k], base[k]) : isBlank(mine[k])))
  const wanted = new Set([...touched, ...sets.filter((set) => set.some((k) => touched.includes(k))).flat()])
  for (const [, keys] of follows) keys.forEach((k) => wanted.delete(k))
  const unchanged = !base || base.updated_at === server.updated_at
  for (const key of wanted) {
    if (!(key in mine) || same(server[key], mine[key])) continue // already what we want
    // A link that was cleared there: the database does that itself when the row it pointed to is deleted. The new one is not in its way, whoever cleared it.
    const free = key.endsWith('_id') && server[key] == null
    if (unchanged || free || (key in base ? same(server[key], base[key]) : isBlank(server[key]))) send[key] = mine[key]
    else clash(key, mine[key])
  }
  for (const set of sets) {
    if (!set.some((k) => clashes.some((f) => f.key === k))) continue
    for (const key of set.filter((k) => k in send)) {
      clash(key, send[key])
      delete send[key]
    }
  }
  for (const [lead, keys] of follows) {
    const also = Object.fromEntries(keys.filter((k) => k in mine).map((k) => [k, mine[k]]))
    const asked = clashes.find((f) => f.key === lead)
    if (asked) asked.also = also
    else if (lead in send) Object.assign(send, also)
  }
  if (clashes.length) return { action: 'conflict', reason: 'edited', fields: clashes, rest: send }
  const need = Object.fromEntries(Object.entries(send).filter(([k, v]) => !same(server[k], v)))
  return Object.keys(need).length ? { action: 'apply', patch: need, ifUpdatedAt: server.updated_at } : { action: 'noop', row: server }
}

/** A queued delete: safe if the row is unchanged since it was seen, a no-op if already gone, a conflict if someone edited it meanwhile. */
export function planRemove({ base, server }) {
  if (!server) return { action: 'noop' }
  if (!base || base.updated_at === server.updated_at) return { action: 'apply', ifUpdatedAt: server.updated_at }
  const changed = Object.keys(editable(server)).filter((k) => k in base && !same(server[k], base[k]))
  if (!changed.length) return { action: 'apply', ifUpdatedAt: server.updated_at } // only the timestamp moved
  return {
    action: 'conflict',
    reason: 'edited-before-delete',
    fields: changed.map((key) => ({ key, mine: undefined, theirs: server[key], base: base[key] })),
  }
}

/** Build the patch to send once a person has chosen per field: picks = { field: 'mine' | 'theirs' }. */
export function resolvePatch(fields, picks) {
  const out = {}
  for (const f of fields) if ((picks[f.key] ?? 'mine') === 'mine') Object.assign(out, { [f.key]: f.mine }, f.also)
  return out
}

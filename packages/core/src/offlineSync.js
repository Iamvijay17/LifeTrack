// Offline sync rules, as plain functions with no I/O: how a failed request is classified, when to retry, how queued changes merge,
// and how a queued change is checked against what the server holds now. The web sync engine (apps/web/src/sync) does the I/O and calls these.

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
const same = (a, b) => JSON.stringify(a ?? null, sorted) === JSON.stringify(b ?? null, sorted)
/** Columns the database owns: never part of a person's edit, never compared. */
export const SERVER_FIELDS = ['id', 'user_id', 'created_at', 'updated_at']
const editable = (o = {}) => Object.fromEntries(Object.entries(o).filter(([k]) => !SERVER_FIELDS.includes(k)))

// ----------------------------------------------------------- queue merging
/**
 * Fold a new change into the queue where that cannot change the outcome, so a burst of edits is sent as one request and a row that was
 * created and deleted offline never reaches the server. `queue` holds changes that have NOT started sending (pending, no attempt in flight).
 * Returns { queue, merged } — merged=false means the change must be appended as its own entry.
 */
export function coalesce(queue, change) {
  const ix = queue.findIndex((q) => q.table === change.table && (q.rowId === change.rowId || q.rows?.some?.((r) => r.id === change.rowId)))
  const prev = ix < 0 ? null : queue[ix]
  if (!prev || prev.status !== 'pending' || change.rowId == null) return { queue, merged: false }
  const swap = (op) => queue.map((q, i) => (i === ix ? op : q))

  if (change.kind === 'update' && prev.kind === 'update')
    return { queue: swap({ ...prev, patch: { ...prev.patch, ...change.patch } }), merged: true }
  if (change.kind === 'update' && prev.kind === 'insert' && prev.rows.length === 1)
    return { queue: swap({ ...prev, rows: [{ ...prev.rows[0], ...change.patch }] }), merged: true }
  if (change.kind === 'remove' && prev.kind === 'insert' && prev.rows.length === 1)
    return { queue: queue.filter((_, i) => i !== ix), merged: true, cancelled: true }
  if (change.kind === 'remove' && prev.kind === 'update') return { queue: swap({ ...change, base: prev.base }), merged: true }
  return { queue, merged: false }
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

/**
 * Decide how a queued edit meets the row as the server holds it now.
 *  base   the row as this device last saw it (before the edit)
 *  patch  the fields this device changed
 *  server the row on the server now, or null if it is gone
 *  merge  the JSON columns to compare key by key (see MERGE_COLUMNS)
 * Returns one of:
 *  { action: 'apply', patch, ifUpdatedAt }   safe to send (the server changed other fields, or nothing)
 *  { action: 'noop', row }                   the server already holds exactly these values
 *  { action: 'conflict', reason, fields }    the same field changed on both sides to different values, or the row was deleted
 */
export function planUpdate({ base, patch, server, merge = [] }) {
  const mine = editable(patch)
  if (!server)
    return {
      action: 'conflict',
      reason: 'deleted',
      fields: Object.keys(mine).map((key) => ({ key, mine: mine[key], theirs: undefined, base: base?.[key] })),
    }
  const clashes = []
  const send = {}
  // First, and even when the row looks unchanged: what this device saw may have been an earlier waiting change laid over a newer row.
  for (const key of base ? merge : []) {
    if (!(key in mine)) continue
    const { value, clash } = mergeJson(base[key], mine[key], server[key])
    if (clash) clashes.push({ key, mine: value, theirs: server[key], base: base[key] })
    else send[key] = value
    delete mine[key]
  }
  const unchanged = !base || base.updated_at === server.updated_at
  for (const [key, value] of Object.entries(mine)) {
    if (unchanged) {
      send[key] = value
      continue
    }
    if (same(server[key], value)) continue // already what we want
    const serverChanged = !same(server[key], base[key])
    if (serverChanged) clashes.push({ key, mine: value, theirs: server[key], base: base[key] })
    else send[key] = value
  }
  if (clashes.length) return { action: 'conflict', reason: 'edited', fields: clashes }
  return finish(send, server)
}
function finish(send, server) {
  const need = Object.fromEntries(Object.entries(send).filter(([k, v]) => !same(server[k], v)))
  return Object.keys(need).length ? { action: 'apply', patch: need, ifUpdatedAt: server.updated_at } : { action: 'noop', row: server }
}

/** A queued delete: safe if the row is unchanged since it was seen, a no-op if already gone, a conflict if someone edited it meanwhile. */
export function planRemove({ base, server }) {
  if (!server) return { action: 'noop' }
  if (!base || base.updated_at === server.updated_at) return { action: 'apply', ifUpdatedAt: server.updated_at }
  const changed = Object.keys(editable(server)).filter((k) => !same(server[k], base[k]))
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
  for (const f of fields) if ((picks[f.key] ?? 'mine') === 'mine') out[f.key] = f.mine
  return out
}

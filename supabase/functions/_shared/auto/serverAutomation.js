// GENERATED from packages/data/src/serverAutomation.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Routine Automation, the server side: what the `run-automations` Edge Function does once a minute with the app closed.
// It runs the SAME executor the apps use (createAutomationApi), so a routine behaves identically wherever it runs; this file only adds
//   * a store over the database for one person (every read and write is scoped to that person's id, because the service role bypasses RLS),
//   * the decision of which people need a check at all (most minutes nothing is due, and nothing is loaded),
//   * fair, time-boxed batching across people.
// Duplicate prevention is not done here: it is the executor's claim-first insert under a unique key, so an app that is open at the same
// moment, an overlapping server run, or a retried invocation can never run the same occurrence twice.
//
// `db` is the only thing that touches the network, which keeps this testable in Node (see tests/serverAutomation.test.js):
//   list(table, userId)                  -> rows of that person
//   insert(table, row)                   -> the inserted row   (a unique violation must throw an error with code '23505')
//   update(table, id, userId, patch)     -> the updated row
//   updateIf(table, id, userId, patch, updatedAt) -> the updated row, or null when it changed since `updatedAt` (optional)
//   listEnabledWorkflows()               -> every switched-on routine of everybody (with user_id)
//   listSettings(userIds)                -> Map(userId -> { timezone, week_starts_on, currency, automation_prefs })
//   recentSlotKeys(workflowIds, sinceIso)-> Set of `${workflow_id}|${dedupe_key}` already claimed for schedule slots
//   usersWithOpenRuns(userIds, sinceIso) -> Set of ids with a run (from the last day) left pending/running or failed and retryable
import { dateStrInTz } from '@lifetrack/utils'
import { isScheduleTrigger, triggerNode, validateWorkflow } from './automation.js'
import { dueSlot } from './automationEngine.js'
import { nextOccurrence, nextDueDate } from './recurrence.js'
import { createAutomationApi } from './executor.js'

const SLOT_LOOKBACK_MS = 13 * 3600_000 // a little more than the 12 h catch-up window

/** A cache/mutation store for ONE person, over `db`. Implements what the executor uses of the apps' store. */
export function createServerStore(db, userId) {
  const cache = new Map()
  const ready = new Set()
  const rows = (t) => cache.get(t) ?? []
  const put = (t, r) => {
    const cur = [...rows(t)]
    const i = cur.findIndex((x) => x.id === r.id)
    if (i >= 0) cur[i] = r
    else cur.push(r)
    cache.set(t, cur)
  }
  const fill = async (t) => { cache.set(t, await db.list(t, userId)); ready.add(t) }
  return {
    peek: rows,
    isReady: (t) => ready.has(t),
    load: async (t) => { if (!ready.has(t)) await fill(t) },
    refetch: fill,
    insert: async (t, row) => { const out = await db.insert(t, { ...row, user_id: userId }); put(t, out); return out },
    update: async (t, id, patch) => { const out = await db.update(t, id, userId, patch); put(t, out); return out },
    upsert: async (t, row) => { const out = await db.upsert(t, { ...row, user_id: userId }); put(t, out); return out },
    // Claims a row for a retry: two overlapping invocations cannot both take the same failed run.
    ...(db.updateIf ? { updateIf: async (t, id, patch, updatedAt) => { const out = await db.updateIf(t, id, userId, patch, updatedAt); if (out) put(t, out); return out } } : {}),
  }
}

/** The two things the executor needs from the rest of the app, for the server: raising a notification and completing a task. */
export function serverDeps(store) {
  const nowIso = () => new Date().toISOString()
  async function raiseNotification({ key, kind, title, body = '', link = '', priority = 'normal', dueAt = null }) {
    try {
      return await store.insert('notifications', { kind, title: title.slice(0, 200), body, link, priority, due_at: dueAt, dedupe_key: key })
    } catch (e) {
      if (e?.code === '23505') return null // already raised
      throw e
    }
  }
  // The same rule as setTaskStatus in api.js (a recurring task spawns its next occurrence, never one in the past).
  async function setTaskStatus(task, status, today) {
    const patch = { status }
    if (status === 'in_progress') patch.started_at = task.started_at ?? nowIso()
    if (status === 'done') { patch.completed_at = nowIso(); patch.started_at = task.started_at ?? patch.completed_at }
    if (status === 'pending') patch.completed_at = null
    const updated = await store.update('tasks', task.id, patch)
    if (status === 'done' && task.status !== 'done') {
      const first = task.series_id ? store.peek('tasks').reduce((m, t) => (t.series_id === task.series_id && t.due_date && t.due_date < m ? t.due_date : m), task.due_date ?? '') : task.due_date
      const anchorDay = first ? Number(first.slice(8)) : undefined
      let next = nextOccurrence(task, anchorDay)
      while (next && today && next < today) next = nextDueDate(next, task.recurrence, anchorDay)
      if (next && (!task.recurrence_until || next <= task.recurrence_until)) {
        const { id, created_at, updated_at, user_id, ...rest } = task
        try {
          await store.insert('tasks', { ...rest, due_date: next, status: 'pending', started_at: null, completed_at: null })
        } catch (e) {
          if (e?.code !== '23505') throw e
        }
      }
    }
    return updated
  }
  return { raiseNotification, setTaskStatus }
}

/**
 * Does this person need a check right now? Anything that reacts to what happened (a task completed, a habit missed) always does; a schedule
 * only when one of its slots is due and has not been claimed yet; and a person with a run left half-finished does, so it can be picked up.
 * @param {string} tz  the person's time zone (a routine may have its own)
 */
export function needsCheck(workflows, { tz, nowMs, taken = new Set(), hasOpenRuns = false }) {
  if (hasOpenRuns) return true
  for (const w of workflows) {
    const t = triggerNode(w.graph)
    if (!t || !validateWorkflow(w).ok) continue
    if (!isScheduleTrigger(t.kind)) return true
    const slot = dueSlot(t.kind, t.config ?? {}, { tz: w.timezone || tz, nowMs, activatedMs: Date.parse(w.activated_at) })
    if (slot && !taken.has(`${w.id}|slot:${slot.date}@${slot.time}`)) return true
  }
  return false
}

/** One person's check, with the executor the apps use. */
export async function runUser({ db, userId, settings, nowMs }) {
  const store = createServerStore(db, userId)
  const api = createAutomationApi(store, serverDeps(store), { source: 'server' })
  const tz = settings?.timezone || 'Asia/Kolkata'
  return api.runAutomations({ today: dateStrInTz(nowMs, tz), tz, nowMs, weekStartsOn: settings?.week_starts_on === 0 ? 0 : 1, currency: settings?.currency || 'INR' })
}

/**
 * The whole job. Safe to run every minute and to overlap itself.
 * @param {{ db: object, nowMs?: number, deadlineMs?: number, concurrency?: number, log?: (msg: string) => void }} o
 * @returns {{ users: number, checked: number, ran: number, skipped: number, failed: { userId: string, error: string }[] }}
 */
export async function runAll({ db, nowMs = Date.now(), deadlineMs = 45_000, concurrency = 4, log = () => {} }) {
  const started = Date.now()
  const workflows = (await db.listEnabledWorkflows()).filter((w) => w.activated_at)
  const byUser = new Map()
  for (const w of workflows) (byUser.get(w.user_id) ?? byUser.set(w.user_id, []).get(w.user_id)).push(w)
  const userIds = [...byUser.keys()].sort()
  const out = { users: userIds.length, checked: 0, ran: 0, skipped: 0, failed: [] }
  if (!userIds.length) return out
  const [settings, taken, open] = await Promise.all([
    db.listSettings(userIds),
    db.recentSlotKeys(workflows.map((w) => w.id), new Date(nowMs - SLOT_LOOKBACK_MS).toISOString()),
    db.usersWithOpenRuns(userIds, new Date(nowMs - 24 * 3600_000).toISOString()),
  ])
  const due = userIds.filter((id) => {
    const s = settings.get(id)
    if (s?.automation_prefs?.paused) return false
    return needsCheck(byUser.get(id), { tz: s?.timezone || 'Asia/Kolkata', nowMs, taken, hasOpenRuns: open.has(id) })
  })
  out.skipped = userIds.length - due.length
  // Start at a different person every minute, so if a minute ever runs out of time the same people are not always the ones left waiting.
  const rotate = due.length ? Math.floor(nowMs / 60_000) % due.length : 0
  const queue = [...due.slice(rotate), ...due.slice(0, rotate)]
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      if (Date.now() - started > deadlineMs) { log(`deadline reached, ${queue.length + 1} left for the next run`); return }
      try {
        const r = await runUser({ db, userId: id, settings: settings.get(id), nowMs })
        out.checked++
        out.ran += r?.ran ?? 0
      } catch (e) {
        out.failed.push({ userId: id, error: String(e?.message ?? e).slice(0, 300) })
        log(`user ${id} failed: ${e?.message ?? e}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, due.length) }, worker))
  return out
}

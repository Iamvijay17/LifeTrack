// GENERATED from packages/data/src/automation.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Personal Automation Studio: the part that WRITES. The rules (what is due, what a workflow would do) are pure and live in
// @lifetrack/core/automationEngine; this file claims a run, applies its plan one step at a time, and records what happened.
//
// Reliability, in the order things happen:
//   1. CLAIM: a row in automation_executions is inserted first, under a key naming the occurrence ("this task, completed at this moment").
//      The key is unique per workflow, so two devices, two tabs or a restart can never start the same run twice (the second insert gets 23505).
//   2. PLAN: planRun() decides what every action would do from the rows as they are now. Nothing is written yet.
//   3. APPLY: each step is applied and its result saved at once (ids it created included), so a crash never repeats a step that worked.
//   4. FINISH: completed, failed or skipped. A temporary failure (network, a busy database) is retried by itself, with a growing pause, from
//      the step that failed; a permanent one (the record is gone, a rule refused it) is not retried unless the person asks.
// It never deletes anything: actions insert rows, or change a task/goal the workflow was pointed at.
import { LIMITS, REPORT_TABLES, optionalTablesFor, privateTablesFor, tablesFor, triggerNode, validateWorkflow } from './automation.js'
import { dateStrInTz } from '@lifetrack/utils'
import { createdIds, findOccurrences, planRun, runAllowance } from './automationEngine.js'
import { AppError, toAppError } from './errors.js'

const TEMPORARY = new Set(['40001', '40P01', '57014', '53300', '08006', '08001', 'PGRST000', 'PGRST002'])

/** Is this failure worth trying again later? Network trouble and a busy database are; a refused or vanished record is not. */
export function isTemporary(e) {
  const err = toAppError(e)
  return !!err.isNetwork || TEMPORARY.has(err.code) || (Number(e?.status) >= 500 && Number(e?.status) < 600)
}
/** How long to wait before attempt n+1 (1 min, 2 min, 4 min). */
export const backoffMs = (attempt) => 60_000 * 2 ** Math.max(0, attempt - 1)
/** Extra wait before the OTHER kind of runner (app or server) retries a run, so the two do not pick it up in the same minute. */
export const HANDOVER_MS = 120_000

/** The tables applying these steps READS (to find a row, or to see that it is already there). A retry must have them loaded. */
function tablesReadBy(steps) {
  const out = new Set()
  for (const { status, effect: e } of steps) {
    if (status !== 'planned' || !e) continue
    if (e.op === 'update_task') out.add('tasks')
    else if (e.op === 'report') out.add('notes')
    else if (e.op === 'insert_many' || e.op === 'update_many') out.add(e.table)
  }
  return [...out]
}

/**
 * @param store the app's cache/mutation layer (insert, update, upsert, remove, load, peek)
 * @param deps  { raiseNotification, setTaskStatus } from createApi, so a status change goes through the same path as the Planner's checkbox
 * @param opts  { source: 'app' | 'server' }  who is running the check. A server run is stamped on the run's row (`source`), so the history can say
 *              "ran with the app closed". An app run leaves the column to its default, so an older database without it keeps working.
 */
export function createAutomationApi(store, { raiseNotification, setTaskStatus }, { source = 'app' } = {}) {
  /** An ISO timestamp for `ms` (the check's own clock, so retries and tests agree on time); the real time when not given. */
  const nowIso = (ms) => new Date(ms ?? Date.now()).toISOString()

  // ----------------------------------------------------------------------------------------- workflows
  /**
   * Creates (no `existing`) or updates a workflow. A workflow that is on but no longer valid is switched off rather than left half-working;
   * `result.switchedOff` says so. The trigger kind is copied out of the graph for the list.
   * @returns {Promise<{ workflow: any, switchedOff: boolean }>}
   */
  async function saveWorkflow(existing, values) {
    const row = { ...values }
    const merged = { ...(existing ?? {}), ...row }
    row.trigger_kind = triggerNode(merged.graph ?? { nodes: [] })?.kind ?? ''
    let switchedOff = false
    if (existing?.enabled ?? row.enabled) {
      if (!validateWorkflow(merged).ok) { row.enabled = false; row.activated_at = null; switchedOff = true }
    }
    const workflow = existing ? await store.update('automation_workflows', existing.id, row) : await store.insert('automation_workflows', row)
    return { workflow, switchedOff }
  }

  /** Switches a workflow on (after validating it) or off. Switching on also starts the clock: it only reacts to what happens from now on. */
  async function setWorkflowEnabled(workflow, enabled) {
    if (enabled) {
      const v = validateWorkflow(workflow)
      if (!v.ok) throw new AppError(`This workflow is not ready: ${v.errors[0].message}`)
      if (workflow.enabled) return workflow
      return store.update('automation_workflows', workflow.id, { enabled: true, activated_at: nowIso() })
    }
    return store.update('automation_workflows', workflow.id, { enabled: false, activated_at: null })
  }

  /** The "pause all automations" switch. Runs already started finish; nothing new starts while it is on. */
  async function setAutomationsPaused(paused) {
    await store.load('user_settings')
    const prev = store.peek('user_settings')[0]?.automation_prefs ?? {}
    return store.upsert('user_settings', { automation_prefs: { ...prev, paused: !!paused } }, { onConflict: 'user_id' })
  }

  // ------------------------------------------------------------------------------------------ applying
  /** Applies one planned effect. Resolves to the id of the row it created (or null). */
  async function applyEffect(effect, today) {
    switch (effect.op) {
      case 'notify': {
        const n = await raiseNotification({ key: effect.key, kind: 'system', title: effect.title, body: effect.body, link: effect.link ?? '/automation/history', priority: effect.priority })
        return n?.id ?? null // null: this notification was already raised (a retry)
      }
      case 'insert': return (await store.insert(effect.table, effect.row)).id
      case 'insert_many': {
        // One row per entry, each skipped when the same thing is already there, so a retry after a crash half way through adds only what is missing.
        const refs = []
        for (const row of effect.rows) {
          const have = store.peek(effect.table).some((r) => effect.match.every((k) => String(r[k] ?? '').trim().toLowerCase() === String(row[k] ?? '').trim().toLowerCase()))
          if (!have) refs.push((await store.insert(effect.table, row)).id)
        }
        return { refs }
      }
      case 'update_many': {
        for (const id of effect.ids) if (store.peek(effect.table).some((r) => r.id === id)) await store.update(effect.table, id, effect.patch)
        return null
      }
      case 'report': {
        // The note may already be there: a retry after the notification below failed must not write it twice.
        const note = store.peek('notes').find((n) => n.title === effect.note.title) ?? (await store.insert('notes', effect.note))
        if (effect.notify) await raiseNotification({ key: effect.notify.key, kind: 'system', title: effect.notify.title, body: effect.notify.body, link: effect.notify.link, priority: 'normal' })
        return note.id
      }
      case 'update': await store.update(effect.table, effect.id, effect.patch); return null
      case 'update_task': {
        const task = store.peek('tasks').find((t) => t.id === effect.id)
        if (!task) throw new AppError('The task no longer exists.', { code: 'gone' })
        if (Object.keys(effect.patch).length) await store.update('tasks', task.id, effect.patch)
        if (effect.status) await setTaskStatus({ ...task, ...effect.patch }, effect.status, today)
        return null
      }
      default: return null
    }
  }

  const persist = (exec, patch) => store.update('automation_executions', exec.id, patch)

  /**
   * Tells the person how a run ended, as the routine's own preference says ('always', 'failure' (the default) or 'never'). The key is per run and
   * outcome, so a retry or a second device cannot announce it twice. Never throws: a notification must not turn a good run into a failed one.
   */
  async function announce(exec, finished) {
    try {
      const status = finished?.status ?? exec.status
      const w = store.peek('automation_workflows').find((x) => x.id === exec.workflow_id)
      const pref = w?.notify_on ?? 'never'
      if (pref === 'never' || (status !== 'failed' && !(pref === 'always' && status === 'completed'))) return
      const name = exec.workflow_name || w?.name || 'A routine'
      const ok = status === 'completed'
      await raiseNotification({
        key: `autorun:${exec.id}:${status}`, kind: 'system', link: '/automation/history', priority: ok ? 'low' : 'high',
        title: ok ? `Routine ran: ${name}` : `Routine failed: ${name}`,
        body: ok ? 'It finished without problems.' : String(finished?.error || exec.error || 'Open the history to retry it.').slice(0, 300),
      })
    } catch { /* see above */ }
  }

  async function execute(exec, steps, opts) {
    const done = await executeSteps(exec, steps, opts)
    await announce(exec, done)
    return done
  }

  /** Runs the steps of `exec` that still need doing. Saves each step as it finishes. */
  async function executeSteps(exec, steps, { today, attempt, nowMs }) {
    const deadline = Date.now() + LIMITS.timeoutMs
    const list = steps.map((s) => ({ ...s }))
    await persist(exec, { status: 'running', attempt, steps: list, started_at: exec.started_at ?? nowIso(nowMs), error: '', retryable: false })
    for (let i = 0; i < list.length; i++) {
      const s = list[i]
      if (s.type !== 'action' || (s.status !== 'planned' && s.status !== 'failed') || !s.effect) continue
      if (Date.now() > deadline) {
        list[i] = { ...s, status: 'failed', error: 'Timed out before this step ran.' }
        return persist(exec, { status: 'failed', steps: list, error: 'The run took too long and was stopped.', retryable: attempt < LIMITS.maxAttempts, finished_at: nowIso(nowMs) })
      }
      try {
        const ref = await applyEffect(s.effect, today)
        list[i] = { ...s, status: 'ok', ...(typeof ref === 'string' ? { ref } : ref?.refs ? { refs: ref.refs } : {}), error: undefined }
        await persist(exec, { steps: list })
      } catch (e) {
        const err = toAppError(e)
        list[i] = { ...s, status: 'failed', error: err.message }
        return persist(exec, { status: 'failed', steps: list, error: `${s.detail}: ${err.message}`.slice(0, 1000), retryable: isTemporary(e) && attempt < LIMITS.maxAttempts, finished_at: nowIso(nowMs) })
      }
    }
    return persist(exec, { status: 'completed', steps: list, finished_at: nowIso(nowMs) })
  }

  // --------------------------------------------------------------------------------------------- runs
  async function startRun(workflow, occ, src, ctx) {
    const executions = store.peek('automation_executions')
    const allowance = runAllowance(workflow, executions, ctx)
    const base = {
      workflow_id: workflow.id, workflow_name: workflow.name.slice(0, 120), trigger_kind: triggerNode(workflow.graph)?.kind ?? '',
      trigger_info: { label: String(occ.label ?? '').slice(0, 160), subject: occ.subject?.type ?? null, subject_id: occ.subject?.row?.id ?? null, key: occ.key },
    }
    if (!allowance.ok) {
      // One "limit reached" row per workflow per day, so a flood leaves a trace without leaving a thousand rows.
      try { await store.insert('automation_executions', { ...base, status: 'skipped', reason: allowance.reason, dedupe_key: `limit:${ctx.today}`, finished_at: nowIso(ctx.nowMs) }) } catch (e) { if (e?.code !== '23505') throw e }
      return 'limited'
    }
    let exec
    try {
      exec = await store.insert('automation_executions', { ...base, status: 'pending', attempt: 1, dedupe_key: occ.key, ...(source === 'server' ? { source } : {}) })
    } catch (e) {
      if (e?.code === '23505') return 'duplicate' // another device or tab already started this one
      throw e
    }
    try {
      const plan = planRun(workflow, occ, src, ctx)
      if (plan.status === 'skipped') {
        await persist(exec, { status: 'skipped', reason: plan.reason.slice(0, 500), steps: plan.steps, started_at: nowIso(ctx.nowMs), finished_at: nowIso(ctx.nowMs) })
        return 'skipped'
      }
      const done = await execute(exec, plan.steps, { today: ctx.today, attempt: 1, nowMs: ctx.nowMs })
      return done?.status ?? 'completed'
    } catch (e) {
      // The bookkeeping itself failed (e.g. offline between the claim and the plan): leave a retryable failure rather than a run stuck "pending".
      const failed = await persist(exec, { status: 'failed', error: toAppError(e).message.slice(0, 1000), retryable: isTemporary(e), finished_at: nowIso(ctx.nowMs) }).catch(() => null)
      await announce(exec, failed ?? { status: 'failed', error: toAppError(e).message })
      return 'failed'
    }
  }

  /** Fetches these tables afresh. Throws 'not_loaded' when one cannot be: an unloaded table reads as empty, not as unknown. */
  async function loadFresh(tables) {
    for (const t of tables) {
      let cause
      try { await store.refetch(t) } catch (e) { cause = e }
      if (cause || (store.isReady && !store.isReady(t))) throw new AppError("The data for this run couldn't be loaded. Try again in a moment.", { code: 'not_loaded', cause })
    }
  }
  const taken = () => new AppError('This run is already being retried.', { code: 'taken' })

  /**
   * Picks the run up again from the step that failed. Steps that already worked are NOT repeated.
   * Safe for any failed run: a notification has a fixed key, and a created row is recorded the moment it exists.
   */
  async function retryExecution(id, { today, nowMs }) {
    const read = async () => {
      await store.refetch('automation_executions')
      const exec = store.peek('automation_executions').find((e) => e.id === id)
      if (!exec) throw new AppError('That run no longer exists.')
      if (exec.status !== 'failed') throw new AppError('Only a failed run can be retried.')
      return exec
    }
    const first = await read()
    if (first.attempt >= 10) throw new AppError('This run has been retried too many times.')
    const attempt = first.attempt + 1
    const steps = (first.steps ?? []).map((s) => (s.status === 'failed' ? { ...s, status: 'planned' } : s))
    if (!steps.some((s) => s.status === 'planned')) {
      // The failure came before any step was planned (the bookkeeping failed). Nothing was done, so there is nothing to resume: say so.
      throw new AppError('This run failed before it did anything. It will start again by itself when the trigger comes round.')
    }
    await loadFresh([...tablesReadBy(steps), 'automation_workflows'])
    // Loading took a moment: look again, and take the run only if nobody else has. Where the store can write conditionally, that is atomic.
    let exec = await read()
    if (exec.attempt !== first.attempt) throw taken()
    if (store.updateIf) {
      exec = await store.updateIf('automation_executions', id, { status: 'running', attempt, retryable: false }, exec.updated_at)
      if (!exec) throw taken()
    }
    return execute(exec, steps, { today, attempt, nowMs })
  }

  /** Fails runs left "running" by a closed tab, and lets temporary failures try again after their pause. */
  async function sweep({ today, nowMs, blocked }) {
    const rows = store.peek('automation_executions')
    for (const e of rows) {
      // A retried run is old by its creation time while it is running: judge it by when it was last written.
      const since = e.attempt > 1 ? (e.updated_at ?? e.created_at) : e.created_at
      if ((e.status === 'running' || e.status === 'pending') && nowMs - Date.parse(since) > LIMITS.timeoutMs * 2) {
        await persist(e, { status: 'failed', error: 'The app was closed before this run finished.', retryable: (e.steps ?? []).some((s) => s.status === 'planned' || s.status === 'failed'), finished_at: nowIso(nowMs) }).catch(() => {})
      }
    }
    const workflows = new Map(store.peek('automation_workflows').map((w) => [w.id, w]))
    let retried = 0
    for (const e of store.peek('automation_executions')) {
      if (e.status !== 'failed' || !e.retryable || e.attempt >= LIMITS.maxAttempts) continue
      const wait = backoffMs(e.attempt) + ((e.source ?? 'app') === source ? 0 : HANDOVER_MS)
      if (nowMs - Date.parse(e.finished_at ?? e.updated_at) < wait) continue
      const w = workflows.get(e.workflow_id)
      if (!w?.enabled || blocked(w)) continue
      try {
        await retryExecution(e.id, { today, nowMs })
        retried++
      } catch (err) {
        // Not loaded, taken by another runner, or the network: leave it for later. Anything else will not get better by itself.
        if (err?.code !== 'not_loaded' && err?.code !== 'taken' && !isTemporary(err)) await persist(e, { retryable: false }).catch(() => {})
      }
    }
    return retried
  }

  /**
   * One check: for every switched-on workflow, start a run for each occurrence that has not run yet. Safe to call as often as you like and from
   * any number of devices. A workflow whose data could not be loaded is skipped (never treated as "nothing happened").
   * A routine with its own time zone is judged in that zone (its "today", its 08:00); the others use the account's.
   * `closedTables` are those a module lock is hiding from this session. They read as empty, so a workflow that needs one is left unclaimed, for
   * after the unlock or for the server job.
   * @param {{ today: string, tz: string, nowMs?: number, weekStartsOn?: 0 | 1, currency?: string, closedTables?: string[] }} opts
   */
  async function runAutomations({ today, tz, nowMs = Date.now(), weekStartsOn = 1, currency = 'INR', closedTables = [] }) {
    await Promise.all([store.load('automation_workflows'), store.load('automation_executions'), store.load('user_settings')])
    if (store.peek('user_settings')[0]?.automation_prefs?.paused) return { ran: 0, paused: true }
    const workflows = store.peek('automation_workflows').filter((w) => w.enabled && w.activated_at && validateWorkflow(w).ok)
    if (!workflows.length) return { ran: 0 }
    const closed = new Set(closedTables)
    const blocked = (w) => privateTablesFor(w).some((t) => closed.has(t))
    const retried = await sweep({ today, nowMs, blocked })
    const failedTables = new Set()
    const need = new Set(workflows.flatMap((w) => tablesFor(w)))
    await Promise.all([...need].map((t) => store.load(t).then(() => { if (!store.isReady?.(t) && store.isReady) failedTables.add(t) }).catch(() => failedTables.add(t))))
    // Tables a routine reads when they exist but can do without (time entries, budgets): a missing one is simply empty, never a reason to skip.
    await Promise.all([...new Set(workflows.flatMap((w) => optionalTablesFor(w)))].map((t) => store.load(t).catch(() => {})))
    const src = () => ({
      // Every table a summary report reads, by name (built only when something asks for it).
      get raw() { return Object.fromEntries([...REPORT_TABLES, 'budgets', 'time_entries', 'time_categories', 'habit_pauses'].map((t) => [t, store.peek(t)])) },
      tasks: store.peek('tasks'), habits: store.peek('habits'), habitLogs: store.peek('habit_logs'), habitPauses: store.peek('habit_pauses'),
      goals: store.peek('goals'), milestones: store.peek('milestones'), sessions: store.peek('study_sessions'), reminders: store.peek('reminders'),
      events: store.peek('calendar_events'), exceptions: store.peek('calendar_event_exceptions'),
      healthLogs: store.peek('health_logs'), waterGoal: store.peek('user_settings')[0]?.water_goal_ml ?? 0,
    })
    let ran = 0
    let started = 0
    for (const w of workflows) {
      if (blocked(w) || tablesFor(w).some((t) => failedTables.has(t))) continue
      const executions = store.peek('automation_executions')
      const taken = new Set(executions.filter((e) => e.workflow_id === w.id).map((e) => e.dedupe_key))
      const wtz = w.timezone || tz
      const ctx = { today: wtz === tz ? today : dateStrInTz(nowMs, wtz), tz: wtz, nowMs, weekStartsOn, currency, automationIds: createdIds(executions) }
      const fresh = findOccurrences(w, src(), ctx).filter((o) => !taken.has(o.key)).slice(0, LIMITS.maxPerTick)
      for (const occ of fresh) {
        if (started >= LIMITS.maxPerTick) break
        const result = await startRun(w, occ, src(), { ...ctx, automationIds: createdIds(store.peek('automation_executions')) })
        if (result === 'duplicate') continue
        started++
        if (result === 'completed' || result === 'failed') ran++
      }
    }
    return { ran, retried }
  }

  return { saveWorkflow, setWorkflowEnabled, setAutomationsPaused, runAutomations, retryExecution }
}

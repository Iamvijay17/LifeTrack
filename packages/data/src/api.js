// Domain operations that span more than one row. UI components call these (never the adapters directly).
import { followingTask } from '@lifetrack/core/recurrence'
import { dueReminders, afterFire, reminderNotification, withAnchorDay } from '@lifetrack/core/reminders'
import { dismissPatch, isUnread, readPatch, restorePatch, snoozePatch, unreadPatch, validateSnooze } from '@lifetrack/core/notifications'
import { afterPost, dueOccurrences, dueRules, occurrenceRow, togglePatch as recurringTogglePatch } from '@lifetrack/core/recurring'
import { cancelPatch, canMarkPaid, paymentRow, restartPatch } from '@lifetrack/core/bills'
import { MIN_RECORD_SECONDS } from '@lifetrack/core/focus'
import { DEFAULT_TOPICS, DEFAULT_EXERCISES } from '@lifetrack/constants/defaults'
import { CONFLICT_KEYS } from '@lifetrack/constants/schema'
import { uid, isValidDay, zonedToMs, addDays, diffDays } from '@lifetrack/utils'
import { changedFields } from '@lifetrack/core/formChanges'
import { classifyError } from '@lifetrack/core/offlineSync'
import { AppError, SET_TYPES_MISSING } from './errors'
import { createAutomationApi } from './automation'
import { createCalendarApi } from './calendar'
import { createChallengeApi } from './challenges'
import { createLifeMapApi } from './lifeMap'
import { createRecoveryApi } from './recovery'
import { createTimeAuditApi } from './timeAudit'

/**
 * Domain operations that span more than one row. `store` is the app's cache/mutation layer and must provide
 * insert, update, upsert, remove, removeMany, rpc, patch, patchGroup, peek, load and refetch (web: hooks/store.js; mobile: TanStack Query adapter).
 * When a table cannot be fetched, refetch rejects or resolves to the error.
 */
export function createBaseApi(store) {
  const nowIso = () => new Date().toISOString()

  // ------------------------------------------------------------ generic rows
  /** Create (no `entity`) or update (with `entity`) a row. Forms call this instead of reaching into the store. */
  const saveRow = (table, entity, values) => (entity ? store.update(table, entity.id, values) : store.insert(table, values))
  /**
   * Save an edit form: only what differs from `before` is sent, so a value another device saved while the form was open stays. Nothing changed: no request.
   * `edit` comes from the form hook (`form.edit(toRow)`) and holds the row as it was when the form was filled, never the row as the list has it now.
   * @param {string} table
   * @param {{ row: any, before: object }} edit
   * @param {object} values
   */
  async function saveEdit(table, edit, values) {
    const patch = changedFields(table, edit.before, values)
    return Object.keys(patch).length ? store.update(table, edit.row.id, patch) : edit.row
  }
  /**
   * Add a row from a form. `id` is a fresh uuid made when the form opened. When the answer to a save gets lost, the person is told that it failed and saves
   * again: under the same id that is the same row, as the form has it by then, and never a second one.
   * @param {string} table
   * @param {string} id
   * @param {object} values
   */
  async function addRow(table, id, values) {
    try { return await store.insert(table, { ...values, id }) }
    catch (e) {
      if (e?.code !== '23505') throw e
      // The first one had arrived after all. Or nothing has this id, and what is there already is another record (a nap at the same time): then say that.
      return store.update(table, id, values).catch((none) => { throw none?.code === 'PGRST116' ? e : none })
    }
  }
  const deleteRow = (table, id) => store.remove(table, id)

  /** Additions that got no answer: what was added to what → when, and how to find it. */
  const unanswered = new Map()
  const SAME_ONE_MS = 5 * 60_000
  /**
   * A drink, or money for a savings goal, is added inside the database, under no id from here that would tell that it is the same one (addRow). When the
   * answer gets lost, the person is told that it failed and adds it again. So the same on what still looks the same is looked for first: it may have arrived.
   * Once the screen shows it, or some minutes later, it is another one.
   * @param {unknown[]} what the addition, and the rows or the total it was added to as the person saw them
   * @param {() => any} find looks for it in the rows, after they have been fetched
   * @param {string[]} tables
   * @param {() => Promise<any>} add
   */
  async function addOnce(what, find, tables, add) {
    const key = JSON.stringify(what)
    const last = unanswered.get(key)
    if (last && Date.now() - last.at < SAME_ONE_MS) {
      last.at = Date.now()
      const failed = (await Promise.all(tables.map((t) => store.refetch(t)))).find((e) => e instanceof AppError)
      if (failed) throw failed // it may be there or not: nothing is added
      const there = last.find()
      if (there) { unanswered.delete(key); return there }
    }
    try {
      const out = await add()
      unanswered.delete(key)
      return out
    } catch (e) {
      if (['network', 'transient'].includes(classifyError(e))) unanswered.set(key, { at: Date.now(), find })
      throw e
    }
  }

  // ------------------------------------------------------------------- tasks
  /** `id`: from a form, as in addRow. */
  function createTask(input) {
    const { id, ...row } = input
    if (row.recurrence && row.recurrence !== 'none') {
      if (!row.due_date) throw new AppError('Recurring tasks need a due date.')
      row.series_id = row.series_id ?? uid()
    }
    return id ? addRow('tasks', id, row) : store.insert('tasks', row)
  }

  async function setTaskStatus(task, status, today) {
    const patch = { status }
    if (status === 'in_progress') patch.started_at = task.started_at ?? nowIso()
    if (status === 'done') { patch.completed_at = nowIso(); patch.started_at = task.started_at ?? patch.completed_at }
    if (status === 'pending') patch.completed_at = null
    const updated = await store.update('tasks', task.id, patch)
    if (status === 'done' && task.status !== 'done') {
      task = updated ?? task // as the database has it now: the screen may still show it as it was before a change on another device
      const next = followingTask(task, store.peek('tasks'), today)
      // Reopened and completed again: the next occurrence is already there. Do not even try (the database would refuse it, and the screen would show a copy until it did).
      const known = next?.series_id && store.peek('tasks').some((t) => t.series_id === next.series_id && t.due_date === next.due_date)
      if (next && !known) {
        try {
          await store.insert('tasks', next, { copyOf: task.id, today }) // without a connection it is made afresh, from the task as the server has it, when it is sent
        } catch (e) {
          if (e.code !== '23505') throw e // 23505: another device already created this occurrence
        }
      }
    }
    return updated
  }

  // ------------------------------------------------------------------ habits
  /** status: 'done' | 'skipped' | 'rest' | null (null clears the log). Unique(habit,date) guarantees one record per day. */
  async function setHabitStatus(habitId, date, status) {
    if (status == null) {
      const existing = store.peek('habit_logs').find((l) => l.habit_id === habitId && l.log_date === date)
      if (existing) await store.remove('habit_logs', existing.id)
      return null
    }
    return store.upsert('habit_logs', { habit_id: habitId, log_date: date, status }, { onConflict: CONFLICT_KEYS.habit_logs })
  }

  // ------------------------------------------------------ consistency protection
  /** Pause a habit from `today`: from then on its days are neutral. A second call while paused is a no-op. Existing check-ins are untouched. */
  async function pauseHabit(habitId, today, reason = '') {
    const open = store.peek('habit_pauses').find((p) => p.habit_id === habitId && p.end_date == null)
    if (open) return open
    return store.insert('habit_pauses', { habit_id: habitId, start_date: today, reason: String(reason).slice(0, 200) })
  }

  /** End the open pause so the habit is expected again from `today`. Pausing and resuming on the same day leaves no trace. */
  async function resumeHabit(habitId, today) {
    const open = store.peek('habit_pauses').find((p) => p.habit_id === habitId && p.end_date == null)
    if (!open) return null
    const end = addDays(today, -1)
    if (end < open.start_date) return store.remove('habit_pauses', open.id)
    return store.update('habit_pauses', open.id, { end_date: end })
  }

  /**
   * Make up a missed day: records a check-in for a PAST day, marked as recovered so it shows in the recovery history. It only ever adds a check-in
   * where there is none (an existing log, even a skipped one, is never overwritten), and only inside the recovery window.
   */
  async function recoverHabitDay(habitId, date, today, window = 7) {
    const habit = store.peek('habits').find((h) => h.id === habitId)
    if (!habit || habit.archived_at) throw new AppError('That habit is not active.')
    if (!isValidDay(date) || date >= today) throw new AppError('Only a past day can be made up.')
    if (diffDays(today, date) > window) throw new AppError(`Days older than ${window} days can no longer be recovered.`)
    if (date < habit.start_date) throw new AppError('That day is before the habit started.')
    if (store.peek('habit_logs').some((l) => l.habit_id === habitId && l.log_date === date)) throw new AppError('That day already has a check-in.')
    return store.upsert('habit_logs', { habit_id: habitId, log_date: date, status: 'done', recovered_at: nowIso() }, { onConflict: CONFLICT_KEYS.habit_logs })
  }

  // ------------------------------------------------------------ study sessions
  /** @param {{ goal_id?: string | null, topic_id?: string | null }} target @param {string} today */
  async function startStudy({ goal_id = null, topic_id = null }, today) {
    if (store.peek('study_sessions').some((s) => s.status === 'running')) throw new AppError('A study timer is already running.')
    try { return await store.insert('study_sessions', { status: 'running', source: 'timer', session_date: today, started_at: nowIso(), goal_id, topic_id }) }
    catch (e) { // another device started one first: the database's one-running-timer index refuses the second
      if (e?.code === '23505') { await store.refetch('study_sessions').catch(() => {}); throw new AppError('A study timer is already running (it may have been started on another device).', { code: '23505' }) }
      throw e
    }
  }
  /**
   * `minutes` lets you correct a forgotten timer downwards; it can never exceed the real elapsed time.
   * @param {any} session the running study_sessions row
   * @param {{ problems_solved?: number, notes?: string, minutes?: number }} [opts]
   */
  function stopStudy(session, { problems_solved = 0, notes = '', minutes } = {}) {
    const ended = new Date()
    const elapsed = Math.max(0, Math.round((ended.getTime() - new Date(session.started_at).getTime()) / 1000))
    const secs = minutes == null ? elapsed : Math.min(elapsed, Math.round(minutes * 60))
    return store.update('study_sessions', session.id, { status: 'completed', ended_at: ended.toISOString(), duration_seconds: secs, problems_solved, notes })
  }
  const discardStudy = (session) => store.update('study_sessions', session.id, { status: 'discarded', ended_at: nowIso() })

  // ----------------------------------------------------------------- workouts
  async function saveWorkout(workout, sets, existing, newId = uid()) {
    const full = sets.map((s) => ({ ...s, set_type: s.set_type ?? 'normal', superset: s.superset ?? null }))
    const marked = full.some((s) => s.set_type !== 'normal' || s.superset != null)
    if (!existing) {
      let w
      try { w = await store.insert('workouts', { ...workout, id: newId }) }
      catch (e) {
        if (e?.code !== '23505') throw e
        return saveWorkout(workout, sets, { id: newId }) // the first one had arrived after all, maybe with its sets: from here on it is an edit
      }
      if (sets.length) {
        // Both columns came with migration 0043. An unmarked workout does not name them, so it is saved without that migration too. A marked one names
        // them on every row: in one insert, a key that only some rows have is stored as null on the others.
        const rows = marked ? full : full.map(({ set_type: _type, superset: _superset, ...s }) => s)
        try { await store.insert('exercise_logs', rows.map((s) => ({ ...s, workout_id: w.id }))) }
        catch (e) { await store.remove('workouts', w.id).catch(() => {}); throw e } // no half-saved workouts
      }
      return w
    }
    const w = await store.update('workouts', existing.id, workout)
    // One database transaction swaps every set, so a failure or retry can never leave duplicate or missing sets. Every set names its type: one without
    // it comes from an older app, and the function then keeps what the replaced set was marked with.
    const fresh = await store.rpc('replace_exercise_logs', { p_workout: existing.id, p_sets: full })
    store.patchGroup('exercise_logs', (l) => l.workout_id === existing.id, fresh ?? [])
    if (marked && fresh?.length && !('set_type' in fresh[0])) throw new AppError(`The workout was saved without its set types and supersets. ${SET_TYPES_MISSING} Then mark them again.`)
    return w
  }

  // ------------------------------------------------------------------- health
  /**
   * A day's health log. With `before` (what the form would have saved untouched) only what was changed is sent, so a weight never puts back the water,
   * steps or notes another device saved meanwhile. A day that has no log yet gets one, also when nothing was filled in.
   * @param {string} date
   * @param {object} values
   * @param {object | null} [before]
   */
  async function saveHealth(date, values, before = null) {
    const patch = before ? changedFields('health_logs', before, values) : values
    if (!Object.keys(patch).length && store.peek('health_logs').some((h) => h.log_date === date)) return null
    return store.upsert('health_logs', { log_date: date, ...patch }, { onConflict: CONFLICT_KEYS.health_logs })
  }
  /**
   * A day's journal entry. Only what differs from `before` (the entry as the form last showed it) is sent, so a mood never puts back, or empties, a text
   * written on another device. Nothing changed: no request.
   */
  async function saveJournal(date, before, values) {
    const patch = changedFields('journal_entries', before, values)
    return Object.keys(patch).length ? store.upsert('journal_entries', { entry_date: date, ...patch }, { onConflict: CONFLICT_KEYS.journal_entries }) : null
  }
  /** Atomic on the server (`water_ml = water_ml + ml`), so two devices adding water at once never lose an increment. */
  async function addWater(date, ml) {
    const day = () => store.peek('health_logs').find((h) => h.log_date === date)
    const before = day()?.water_ml ?? 0
    return addOnce(['water total', date, before, ml], () => (day()?.water_ml === Math.max(0, before + ml) ? day() : null), ['health_logs'], async () => {
      const row = await store.rpc('add_water', { p_date: date, p_ml: ml })
      store.patch('health_logs', [row])
      return row
    })
  }

  /**
   * Writes a planned Health Connect import (planImport in @lifetrack/core/healthImport) in one transaction. The database checks again that it only fills
   * empty values or refreshes its own (migration 0042), so nothing a person typed is overwritten.
   * @param {object[]} days
   * @param {{ save?: object[], remove?: string[] }} [sessions]
   */
  async function importHealth(days, sessions = {}) {
    let out
    try {
      out = await store.rpc('import_health', { p_days: days, p_sessions: sessions })
    } catch (e) {
      if (e?.code === 'PGRST202' || e?.code === '42883')
        throw new AppError('Your database cannot store imported health data yet. In Supabase → SQL Editor, run supabase/migrations/0042_health_import.sql once, then sync again.', { code: e.code, cause: e })
      throw e
    }
    if (out.days.length) store.patch('health_logs', out.days)
    if (out.sessions.length || out.removed.length) store.patchGroup('sleep_sessions', (s) => out.removed.includes(s.id) || out.sessions.some((x) => x.id === s.id), out.sessions)
    return out
  }

  // ---------------------------------------------------------------- nutrition
  /**
   * Logs one drink of water. The database writes the entry AND raises the day's total in health_logs in one transaction, so the entry list
   * and Sleep & Health can never disagree and two devices adding at once never lose an increment.
   * @param {string} date
   * @param {number} ml
   * @param {string | null} [time] HH:mm, in the user's timezone
   */
  async function logWater(date, ml, time = null) {
    if (!Number.isInteger(ml) || ml < 1 || ml > 5000) throw new AppError('Enter an amount between 1 and 5000 ml.')
    const drinks = () => store.peek('water_logs').filter((w) => w.log_date === date)
    const before = drinks().map((w) => w.id)
    const minute = (t) => (t ?? '').slice(0, 5)
    const find = () => drinks().find((w) => !before.includes(w.id) && w.amount_ml === ml && minute(w.log_time) === minute(time))
    return addOnce(['water', date, before, ml], find, ['water_logs', 'health_logs'], async () => {
      const { entry, health } = await store.rpc('log_water', { p_date: date, p_ml: ml, p_time: time })
      store.patch('water_logs', [entry])
      store.patch('health_logs', [health]) // the function also raised the day's total there
      return entry
    })
  }
  /** Removes one water entry and takes its amount off the day's total (same transaction). Use this, never a plain delete. */
  async function removeWaterLog(entry) {
    const health = await store.rpc('delete_water_log', { p_id: entry.id })
    store.patchGroup('water_logs', (w) => w.id === entry.id, [])
    if (health) store.patch('health_logs', [health])
    return health
  }
  /** Changes one entry's amount or time and moves the day's total by the difference (same transaction, migration 0034).
   * @param {any} entry
   * @param {number} ml
   * @param {string | null} [time]
   */
  async function editWaterLog(entry, ml, time = null) {
    if (!Number.isInteger(ml) || ml < 1 || ml > 5000) throw new AppError('Enter an amount between 1 and 5000 ml.')
    const out = await store.rpc('update_water_log', { p_id: entry.id, p_ml: ml, p_time: time })
    store.patchGroup('water_logs', (w) => w.id === entry.id, [out.entry])
    store.patch('health_logs', [out.health])
    return out.entry
  }
  /**
   * Saves the daily targets; an empty one is stored as null ("not set"). `water_goal_ml` lives in user_settings, shared with Sleep & Health. `before`: the
   * targets as the form was filled with them; then only those that were changed are sent (see saveHealth).
   * @param {any} targets
   * @param {object | null} [before]
   */
  async function saveNutritionGoals(targets, before = null) {
    const { water_goal_ml, ...goals } = before ? changedFields('nutrition_settings', before, targets) : targets
    const row = Object.keys(goals).length ? await store.upsert('nutrition_settings', goals, { onConflict: CONFLICT_KEYS.nutrition_settings }) : null
    if (water_goal_ml !== undefined) await store.upsert('user_settings', { water_goal_ml: water_goal_ml ?? 0 }, { onConflict: 'user_id' })
    return row
  }
  /**
   * Saves the user's own copy of a built-in starter food (edit it, or favourite-and-tweak). One copy per starter food: if it already exists
   * it is updated, so double clicks or two devices never create two. `before` = the food as the form opened with it: an existing copy then gets
   * only what was changed (see saveEdit).
   * @param {string} baseKey
   * @param {any} values
   * @param {object | null} [before]
   */
  async function saveFoodCopy(baseKey, values, before = null) {
    const existing = store.peek('foods').find((f) => f.base_key === baseKey)
    const update = (row) => (before ? saveEdit('foods', { row, before }, values) : store.update('foods', row.id, values))
    if (existing) return update(existing)
    try { return await store.insert('foods', { ...values, base_key: baseKey }) }
    catch (e) {
      if (e?.code !== '23505') throw e // another device saved a copy first: update that one instead
      await store.refetch('foods')
      const theirs = store.peek('foods').find((f) => f.base_key === baseKey)
      if (!theirs) throw e
      return update(theirs)
    }
  }
  /** Deleting a user's copy of a starter food brings the original back; deleting a custom food keeps the entries already logged with it. */
  const deleteFood = (food) => store.remove('foods', food.id)

  // ---------------------------------------------------------------- job board
  function setApplicationStatus(app, status, today) {
    const patch = { status }
    if (status === 'applied' && !app.applied_date) patch.applied_date = today
    return store.update('job_applications', app.id, patch) // the history row is written by the database trigger
  }

  // ------------------------------------------------------------------ finance
  /** Sets a month's budget: the overall one (category '') or one category's. `month` is 'yyyy-MM-01'; `paise` an integer >= 0. */
  function setMonthBudget(month, paise, category = '') {
    return store.upsert('budgets', { month, category, amount_paise: paise }, { onConflict: CONFLICT_KEYS.budgets })
  }
  /**
   * Adds budgets copied from another month (budgetsToCopy). One that another device has set for the month meanwhile stays, and is shown.
   * @param {any[]} rows
   */
  async function copyBudgets(rows) {
    const added = await store.upsert('budgets', rows, { onConflict: CONFLICT_KEYS.budgets, ignoreDuplicates: true })
    if (added.length < rows.length) await store.refetch('budgets')
    return added
  }
  /** Adds to a savings goal inside the database (add_savings), so additions from several devices never overwrite each other. `goal`: as the person sees it. */
  async function addSavingsFunds(goal, paise) {
    if (!Number.isInteger(paise) || paise <= 0) throw new AppError('Enter an amount greater than 0.')
    const now = () => store.peek('savings_goals').find((g) => g.id === goal.id)
    const after = (now() ?? goal).saved_paise + paise
    return addOnce(['savings', goal.id, goal.saved_paise, paise], () => (now()?.saved_paise === after ? now() : null), ['savings_goals'], async () => {
      const row = await store.rpc('add_savings', { p_goal: goal.id, p_paise: paise }) // atomic on the server
      store.patch('savings_goals', [row])
      return row
    })
  }

  // ------------------------------------------------------------------ seeding
  async function seedDefaults() {
    const topics = Object.entries(DEFAULT_TOPICS).flatMap(([group_name, names]) => names.map((name) => ({ group_name, name })))
    await store.upsert('learning_topics', topics, { onConflict: CONFLICT_KEYS.learning_topics, ignoreDuplicates: true })
    await store.upsert('exercises', DEFAULT_EXERCISES.map(([name, muscle_group, equipment]) => ({ name, muscle_group, equipment })), { onConflict: CONFLICT_KEYS.exercises, ignoreDuplicates: true })
    await store.upsert('user_settings', { defaults_seeded: true }, { onConflict: 'user_id' })
    await Promise.all([store.refetch('learning_topics'), store.refetch('exercises')])
  }

  // -------------------------------------------------------------------- goals
  async function setGoalStatus(goal, status) {
    return store.update('goals', goal.id, { status, completed_at: status === 'completed' ? nowIso() : null })
  }
  async function toggleMilestone(m) {
    return store.update('milestones', m.id, { done: !m.done, completed_at: m.done ? null : nowIso() })
  }

  // ------------------------------------------------------------ focus sessions
  /** Records a finished (or stopped-early) focus block. Blocks shorter than a minute are discarded as accidental.
   * `id`: for a caller that may try again. A block that was saved under it already is not saved twice.
   * @param {{ id?: string, plannedMinutes: number, actualSeconds: number, completed: boolean, taskId?: string | null, topicId?: string | null, label?: string, date: string, startedAt?: number }} input
   */
  async function recordFocus({ id, plannedMinutes, actualSeconds, completed, taskId = null, topicId = null, label = '', date, startedAt }) {
    if (actualSeconds < MIN_RECORD_SECONDS && !completed) return null
    const row = {
      session_date: date, kind: 'focus', planned_minutes: plannedMinutes, actual_seconds: Math.min(actualSeconds, plannedMinutes * 60 + 5),
      completed, task_id: taskId, topic_id: topicId, label: label.slice(0, 120),
      ...(id && { id }), ...(startedAt && { started_at: new Date(startedAt).toISOString() }),
    }
    try { return await store.insert('focus_sessions', row) }
    catch (e) {
      if (!id || e?.code !== '23505') throw e
      await store.refetch('focus_sessions').catch(() => {}) // an earlier try had arrived after all
      return row
    }
  }

  // ------------------------------------------------------------- recurring
  /**
   * Posts what recurring rules owe as transactions, each dated the day it fell due, so a device that was closed for a week catches up on the right days.
   * Safe to run from several devices at once: the occurrence's unique index lets only the first insert win (the loser gets 23505 and is ignored), and
   * next_date only moves after the inserts, so a run that dies half way simply repeats and skips what it already posted.
   * Runs while LifeTrack is open on any device: nothing is posted until one of them opens, which the back-dating makes invisible.
   */
  async function postDueRecurring(today) {
    await store.load('recurring_rules')
    if (!dueRules(store.peek('recurring_rules'), today).length) return 0
    // A device waking from sleep may hold an old next_date; re-read so it can't re-post an occurrence the user deleted meanwhile.
    await store.refetch('recurring_rules')
    let posted = 0
    for (const rule of dueRules(store.peek('recurring_rules'), today)) {
      const dates = dueOccurrences(rule, today)
      try {
        for (const date of dates) {
          try {
            await store.insert('transactions', occurrenceRow(rule, date))
            posted++
          } catch (e) { if (e.code !== '23505') throw e }
        }
        await store.update('recurring_rules', rule.id, afterPost(rule, dates.at(-1)))
      } catch (e) {
        if (e.code !== '23503') throw e // 23503: another device deleted this rule just now; nothing left to do for it
      }
    }
    return posted
  }
  const toggleRecurringRule = (rule, today) => store.update('recurring_rules', rule.id, recurringTogglePatch(rule, today))
  /**
   * Marks a bill's next charge as paid: posts that occurrence now and moves the rule on. `rule` is the row the person was looking at, and its next_date
   * says which charge they meant: if the automatic poster or another device recorded it first, nothing is added and `posted` is false. Two devices at the
   * same instant are settled by the occurrence's unique index, exactly as in postDueRecurring; if the run dies between the two writes, the next one
   * finds the occurrence taken and only advances the rule.
   */
  async function payRecurring(rule, today) {
    await store.load('recurring_rules')
    await store.refetch('recurring_rules')
    const now = store.peek('recurring_rules').find((r) => r.id === rule.id)
    if (!now) throw new AppError('This bill was deleted on another device.')
    if (now.next_date !== rule.next_date) return { posted: false, rule: now }
    if (!canMarkPaid(now, today)) throw new AppError('This bill cannot be marked as paid yet.')
    let posted = true
    try {
      await store.insert('transactions', paymentRow(now, today))
    } catch (e) {
      if (e.code === '23503') throw new AppError('This bill was deleted on another device.')
      if (e.code !== '23505') throw e
      posted = false
    }
    return { posted, rule: await store.update('recurring_rules', now.id, afterPost(now, now.next_date)) }
  }
  const cancelRecurringRule = (rule, today) => store.update('recurring_rules', rule.id, cancelPatch(rule, today))
  const restartRecurringRule = (rule, today) => store.update('recurring_rules', rule.id, restartPatch(rule, today))

  // ------------------------------------------------------------- reminders
  /**
   * Turns due reminders into notifications. Safe to run from several devices at once: the notification's dedupe_key is
   * unique per user, so only the first insert wins (the loser gets 23505 and is ignored).
   * Reminders fire from the send-reminders Edge Function when it is running, and otherwise from any open app. `opts.tz` lets the
   * notification record when the reminder was meant to go off (`due_at`), so one that fires late is shown as missed.
   */
  async function fireDueReminders(today, nowTime, prefs = {}, opts = {}) {
    await store.load('reminders')
    let fired = 0
    for (const r of dueReminders(store.peek('reminders'), today, nowTime)) {
      if (prefs[r.kind] !== false) {
        try {
          await store.insert('notifications', reminderNotification(r, today, opts.tz))
          fired++
        } catch (e) { if (e.code !== '23505') throw e }
      }
      await store.update('reminders', r.id, afterFire(r, today))
    }
    return fired
  }
  /** Pause/resume a reminder. Resuming also clears "already fired" so it can fire again. */
  const toggleReminder = (r) => store.update('reminders', r.id, { active: !r.active, ...(!r.active ? { last_fired_on: null } : {}) })
  /**
   * Moves a reminder to a new date and time and arms it again (the series carries on from there). `tz` is the person's timezone: a time that has
   * already passed there is refused, because the reminder would fire at once and look like a mistake.
   */
  async function rescheduleReminder(r, { date, time, tz, nowMs = Date.now() }) {
    if (!isValidDay(date)) throw new AppError('Pick a date.')
    if (!/^\d{2}:\d{2}$/.test(time ?? '')) throw new AppError('Pick a time.')
    const problem = validateSnooze(zonedToMs(date, time, tz), nowMs)
    if (problem) throw new AppError(problem)
    return store.update('reminders', r.id, withAnchorDay({ remind_date: date, remind_time: time, active: true, last_fired_on: null }))
  }

  // ----------------------------------------------------------- notifications
  // A notification is read, snoozed (hidden until a time) or dismissed (out of the inbox, kept in the history). The columns each action writes are
  // in @lifetrack/core/notifications so the web app, the mobile app and the tests agree on them.
  const markNotificationRead = (n) => (n.read_at ? Promise.resolve(n) : store.update('notifications', n.id, readPatch(Date.now())))
  /** Brings a notification's words up to date (see staleSources in @lifetrack/core/notificationSources). */
  const refreshNotification = (n, { title, body }) => store.update('notifications', n.id, { title, body })
  const markNotificationUnread = (n) => (n.read_at ? store.update('notifications', n.id, unreadPatch()) : Promise.resolve(n))
  /** Hides a notification until `untilMs`, then it is back in the inbox as unread. Use it for "snooze" and for "reschedule" alike. */
  async function snoozeNotification(n, untilMs, nowMs = Date.now()) {
    const problem = validateSnooze(untilMs, nowMs)
    if (problem) throw new AppError(problem)
    return store.update('notifications', n.id, snoozePatch(untilMs))
  }
  const dismissNotification = (n, nowMs = Date.now()) => store.update('notifications', n.id, dismissPatch(n, nowMs))
  const restoreNotification = (n) => store.update('notifications', n.id, restorePatch())
  /** Dismisses several at once; resolves to how many. */
  async function dismissNotifications(rows, nowMs = Date.now()) {
    await Promise.all(rows.map((n) => store.update('notifications', n.id, dismissPatch(n, nowMs))))
    return rows.length
  }
  /** Permanently deletes notifications (from the history). */
  async function deleteNotifications(ids) {
    if (ids.length) await store.removeMany('notifications', ids)
    return ids.length
  }
  /** Deletes read notifications (unread are kept). */
  async function clearReadNotifications() {
    const ids = store.peek('notifications').filter((n) => n.read_at).map((n) => n.id)
    if (ids.length) await store.removeMany('notifications', ids)
    return ids.length
  }
  /** Marks everything you can see in the inbox as read. A snoozed notification stays unread, so it is noticed when it comes back. */
  async function markAllRead(nowArg) {
    const nowMs = typeof nowArg === 'number' ? nowArg : Date.now() // (a click handler may hand over an event)
    const unread = store.peek('notifications').filter((n) => isUnread(n, nowMs))
    await Promise.all(unread.map((n) => store.update('notifications', n.id, readPatch(nowMs))))
    return unread.length
  }
  /**
   * Raises one notification under a key that names what it is about and when. The key is unique per user, so with the app open on several devices
   * (or tabs) only the first insert wins. Resolves to the notification, or null if another device already raised it.
   * @param {{ key: string, kind: string, title: string, body?: string, link?: string, priority?: string, dueAt?: string | null }} notice
   */
  async function raiseNotification({ key, kind, title, body = '', link = '', priority = 'normal', dueAt = null }) {
    try {
      return await store.insert('notifications', { kind, title: title.slice(0, 200), body, link, priority, due_at: dueAt, dedupe_key: key })
    } catch (e) {
      if (e?.code === '23505') return null
      throw e
    }
  }

  return {
    saveRow, saveEdit, addRow, deleteRow,
    createTask, setTaskStatus,
    setHabitStatus, pauseHabit, resumeHabit, recoverHabitDay,
    startStudy, stopStudy, discardStudy, recordFocus,
    saveWorkout, saveHealth, saveJournal, importHealth,
    addWater, logWater, removeWaterLog, editWaterLog, saveNutritionGoals, saveFoodCopy, deleteFood,
    setApplicationStatus,
    setMonthBudget, copyBudgets, addSavingsFunds, postDueRecurring, toggleRecurringRule, payRecurring, cancelRecurringRule, restartRecurringRule,
    seedDefaults, setGoalStatus, toggleMilestone,
    fireDueReminders, toggleReminder, rescheduleReminder,
    raiseNotification, refreshNotification, markNotificationRead, markNotificationUnread, markAllRead, snoozeNotification,
    dismissNotification, dismissNotifications, restoreNotification, deleteNotifications, clearReadNotifications,
  }
}

/** All of it, for the phone, its widget and the MCP server. The web app takes the parts one by one, so that no page downloads the rules of another. */
export function createApi(store) {
  const base = createBaseApi(store)
  return {
    ...base,
    ...createCalendarApi(store, base),
    ...createRecoveryApi(store),
    ...createChallengeApi(store),
    ...createTimeAuditApi(store),
    ...createLifeMapApi(store),
    ...createAutomationApi(store, base),
  }
}

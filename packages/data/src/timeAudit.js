// Time Audit: the operations that WRITE the 24-hour time log. The rules (what a valid block is, what overlaps, where a timer may stop) are pure
// and live in @lifetrack/core/timeAudit; the database enforces the same ones (migration 0036: an overlap trigger, one running timer per person).
// This file checks them first, in words a person can read, and only then writes - so the usual refusal never costs a round trip.
//
//   * Nothing is changed silently: a clash with another entry is refused (with the free time offered), a second timer is refused, and a
//     timer is only stopped by the person (or by `stopCurrent: true` when they asked to switch).
//   * A race the cached rows could not see (another device logged the same time) is refused by the database with 23P01 / 23505; the cache is
//     refreshed and the person gets the same kind of sentence.
import { changedFields } from '@lifetrack/core/formChanges'
import { categoryProblems, entryProblems, fitToFreeTime, findOverlaps, overlapMessage, categoryIndex, entryKey, stopTimeFor } from '@lifetrack/core/timeAudit'
import { AppError } from './errors'

const ENTRY_FIELDS = ['category', 'custom_category_id', 'start_at', 'end_at', 'note']
const first = (list) => list[0]

export function createTimeAuditApi(store) {
  const entries = () => store.peek('time_entries')
  const categories = () => store.peek('time_categories')
  const loadAll = () => Promise.all([store.load('time_entries'), store.load('time_categories')])
  const overlapSentence = (clashes) => `That overlaps ${clashes.length} other ${clashes.length === 1 ? 'entry' : 'entries'}.`
  const refresh = () => store.refetch('time_entries').catch(() => {})

  /** Category fields that go together: a built-in key, or 'custom' with an id of the person's own category. */
  function normalise(input) {
    const row = Object.fromEntries(ENTRY_FIELDS.filter((k) => k in input).map((k) => [k, input[k]]))
    if ('note' in row) row.note = String(row.note ?? '').trim()
    if ('category' in row || 'custom_category_id' in row) {
      if (row.custom_category_id) row.category = 'custom'
      else row.custom_category_id = null // 'custom' without an id is left as it is: the check then asks for a category
    }
    return row
  }

  /** Turns a database refusal into the sentence the form shows; anything else is passed on untouched. */
  async function explain(e, forTimer = false) {
    if (forTimer && (e?.code === '23P01' || e?.code === '23505')) { await refresh(); throw new AppError('A timer is already running (it may have been started on another device).', { code: '23505', cause: e }) }
    if (e?.code === '23P01') { await refresh(); throw new AppError('That time was just logged somewhere else. Your list has been refreshed; shorten the entry or pick a free time.', { code: '23P01', cause: e }) }
    if (e?.code === '23505') { await refresh(); throw new AppError('A timer is already running (it may have been started on another device).', { code: '23505', cause: e }) }
    throw e
  }

  // -------------------------------------------------------------------------------------------------- entries
  /**
   * Creates (no `existing`) or edits an entry. Refuses a block that overlaps another with an error carrying `overlaps` and `fit` (the free part
   * of the block, or null); with `fit: true` the block is shortened to that free time instead, so the person decides, not the code.
   * @param {object | null} existing the cached row being edited
   * @param {{ start_at: string, end_at?: string | null, category?: string, custom_category_id?: string | null, note?: string }} values
   * @param {{ fit?: boolean, nowMs?: number, tz?: string, before?: object | null }} [opts] `tz` words the clash message in the person's local times;
   *   `before` = what an edit form opened with (see saveEdit): only what differs from it is saved
   */
  async function saveTimeEntry(existing, values, { fit = false, nowMs = Date.now(), tz, before = null } = {}) {
    await loadAll()
    const row = normalise(before ? changedFields('time_entries', before, values) : values)
    if (existing && !Object.keys(row).length) return existing
    const cand = { ...(existing ?? {}), ...row, id: existing?.id }
    if (!existing && !cand.end_at) throw new AppError('Start a timer to log time that is still running.')
    const problem = first(entryProblems(cand, { nowMs, custom: categories() }))
    if (problem) throw new AppError(problem)
    const clashes = findOverlaps(entries(), cand, nowMs)
    if (clashes.length) {
      const free = cand.end_at ? fitToFreeTime(entries().filter((o) => o.id !== cand.id), cand, nowMs) : null
      if (!(fit && free)) {
        const err = new AppError(tz ? overlapMessage(clashes, categoryIndex(categories()), tz, nowMs) : overlapSentence(clashes), { code: '23P01' })
        err.overlaps = clashes
        err.fit = free
        throw err
      }
      row.start_at = free.start_at
      row.end_at = free.end_at
    }
    try {
      return existing ? await store.update('time_entries', existing.id, row) : await store.insert('time_entries', { source: 'manual', ...row })
    } catch (e) { return explain(e) }
  }
  const deleteTimeEntry = (id) => store.remove('time_entries', id)

  // -------------------------------------------------------------------------------------------------- timer
  /**
   * Starts a timer now. One timer runs at a time: if one does, this refuses, unless `stopCurrent` is set (the person chose "stop it and start this").
   * @param {{ category?: string, custom_category_id?: string | null, note?: string }} what
   * @param {{ stopCurrent?: boolean, nowMs?: number }} [opts]
   */
  async function startTimer(what = {}, { stopCurrent = false, nowMs = Date.now() } = {}) {
    await loadAll()
    const running = entries().find((e) => !e.end_at)
    if (running) {
      if (!stopCurrent) throw new AppError('A timer is already running. Stop it first, or stop it and start this one.', { code: '23505' })
      await stopTimer(running, { nowMs })
    }
    const row = normalise({ category: 'other', ...what, start_at: new Date(nowMs).toISOString() })
    const cand = { ...row, id: undefined, end_at: null }
    const problem = first(entryProblems(cand, { nowMs, custom: categories() }))
    if (problem) throw new AppError(problem)
    const clashes = findOverlaps(entries(), cand, nowMs)
    if (clashes.length) { const err = new AppError('That time is already logged, so a timer cannot start now.', { code: '23P01' }); err.overlaps = clashes; throw err }
    try { return await store.insert('time_entries', { source: 'timer', ...row, end_at: null }) } catch (e) { return explain(e, true) }
  }

  /**
   * Stops a running timer. It ends now, but never inside the next entry (logged by hand while it ran) and never after 24 hours. A timer that
   * ran for no time at all (stopped in the same second) is removed instead of saved as an empty block; the result is then null.
   * @param {any} entry
   * @param {{ nowMs?: number, note?: string, category?: string, custom_category_id?: string | null }} [opts]
   * @returns {Promise<any | null>} the finished entry
   */
  async function stopTimer(entry, { nowMs = Date.now(), note, category, custom_category_id } = {}) {
    await loadAll()
    const { endMs } = stopTimeFor(entries(), entry, nowMs)
    if (endMs <= Date.parse(entry.start_at)) { await store.remove('time_entries', entry.id); return null }
    const patch = { end_at: new Date(endMs).toISOString() }
    if (note != null) patch.note = String(note).trim()
    if (category != null || custom_category_id != null) Object.assign(patch, normalise({ category: category ?? entry.category, custom_category_id: custom_category_id ?? null }))
    try { return await store.update('time_entries', entry.id, patch) } catch (e) { return explain(e) }
  }

  // ------------------------------------------------------------------------------------------------- categories
  /** `existing` = the category as it was when the form was opened: only what differs from it is saved. */
  async function saveCategory(existing, values) {
    await loadAll()
    const row = { name: String(values.name ?? '').trim(), color: values.color || existing?.color || '#7c5cff', productive: !!values.productive }
    const problem = first(categoryProblems(row, categories(), existing?.id ?? null))
    if (problem) throw new AppError(problem)
    const patch = existing ? changedFields('time_categories', existing, row) : row
    if (!Object.keys(patch).length) return existing
    try { return existing ? await store.update('time_categories', existing.id, patch) : await store.insert('time_categories', row) }
    catch (e) { if (e?.code === '23505') throw new AppError('A category with that name already exists.', { code: '23505', cause: e }); throw e }
  }
  const archiveCategory = (category, archived = true) => store.update('time_categories', category.id, { archived })
  /** Deletes a category nothing uses; one with entries must be archived (the database refuses too: ON DELETE RESTRICT). */
  async function deleteCategory(category) {
    await loadAll()
    const used = entries().filter((e) => entryKey(e) === `custom:${category.id}`).length
    if (used) throw new AppError(`${used} ${used === 1 ? 'entry uses' : 'entries use'} this category. Archive it instead; it keeps its colour in old entries.`, { code: '23503' })
    return store.remove('time_categories', category.id)
  }

  return { saveTimeEntry, deleteTimeEntry, startTimer, stopTimer, saveCategory, archiveCategory, deleteCategory }
}

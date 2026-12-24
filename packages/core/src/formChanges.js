// Saving an edit form: send only what the person changed, so a value another device saved while the form was open is not put back.
// Used by both apps through api.saveEdit (packages/data) and the form hooks (web useDialogForm, phone useZodForm).

/**
 * Columns that only make sense together. When one of them changed, the others in its set are sent with it, as the form shows them.
 * A column can be in several sets: changing it sends all of them, but the sets do not pull each other in (a new category sends the type,
 * not the amount).
 */
export const FIELD_SETS = {
  tasks: [['due_date', 'recurrence', 'recurrence_until'], ['due_date', 'start_time', 'end_time']],
  transactions: [['type', 'category'], ['type', 'amount_paise']],
  recurring_rules: [['type', 'category'], ['type', 'amount_paise'], ['frequency', 'next_date', 'anchor_day', 'end_date']],
  habits: [['frequency', 'days_of_week', 'weekly_target', 'rest_days']],
  goals: [['start_date', 'due_date'], ['topic_id', 'category']],
  study_sessions: [['goal_id', 'topic_id']],
  reminders: [['remind_date', 'remind_time', 'repeat', 'anchor_day', 'active', 'last_fired_on']],
  sleep_sessions: [['log_date', 'start_time', 'end_time', 'duration_minutes']],
  health_logs: [['bedtime', 'wake_time', 'sleep_minutes']],
  time_entries: [['start_at', 'end_at'], ['category', 'custom_category_id']],
  challenges: [['kind', 'target', 'unit', 'habit_id'], ['start_date', 'end_date']],
  food_logs: [['quantity', 'serving_label', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g']],
  foods: [['serving_label', 'serving_g', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'servings']],
}

/** Strictly the same value. Anything doubtful is a difference ('09:00' and '09:00:00', 5 and '5', null and ''); only the order of an object's keys is ignored. */
export function sameValue(a, b) {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false
  if (!Array.isArray(a) && Object.getPrototypeOf(a) !== Object.prototype) return false // a Date, a Map: not compared, so changed
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && sameValue(a[k], b[k]))
}

/** The part of `values` that differs from `before` (see formBaseline), with the rest of each set it touches. A key `before` lacks counts as changed. */
export function changedFields(table, before, values) {
  const changed = Object.keys(values).filter((k) => !Object.hasOwn(before, k) || !sameValue(before[k], values[k]))
  const send = new Set(changed)
  for (const set of FIELD_SETS[table] ?? []) if (set.some((k) => changed.includes(k))) set.forEach((k) => send.add(k))
  return Object.fromEntries(Object.entries(values).filter(([k]) => send.has(k)))
}

/**
 * What an edit is compared with: the row as it was when the form was filled, written the way the form itself writes it. A form shows '09:00' for
 * '09:00:00' and whole minutes for seconds; saving it untouched must not look like a change.
 * `untouched()` gives the row the form would save from the values it opened with. When it cannot (an old row the form now refuses), the stored
 * row is used as it is, so more counts as changed, never less.
 * @param {object} row the row as it was when the form was filled
 * @param {() => object | null | undefined} untouched
 */
export function formBaseline(row, untouched) {
  let own = null
  try { own = untouched() } catch { /* see above */ }
  return { ...row, ...own }
}

/**
 * Saving a reminder that is off switches it on again, even when nothing else was changed. One that is on is re-armed only with a new date, time
 * or repeat, so correcting its wording does not put its old date back.
 * @param {{ row: any, before: any }} edit
 */
export const reminderEdit = ({ row, before }) => ({ row, before: { ...before, active: row.active, last_fired_on: null } })

/** The same comparison for a sleep session, whose form shows '23:00' for '23:00:00'. `row` = the session as it was when the form was opened. */
export const sleepEdit = (row) => ({
  row,
  before: { ...row, start_time: row.start_time.slice(0, 5), end_time: row.end_time.slice(0, 5), notes: String(row.notes ?? '').trim() },
})

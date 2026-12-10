// GENERATED from packages/core/src/logNudge.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// "You have not logged today" nudge. One evening notification that names what is still missing, for the things the person actually keeps up:
// expenses, food and health. Pure: it only reads rows it is given and stores nothing.
//
// Rules, so it helps people who log and never nags people who do not:
//  - A module is only checked when the person logged in it during the previous 7 days ("habitual"). Someone who never tracks food is never told to.
//  - A module whose rows are unknown (`null`: locked, switched off or not loaded) is skipped. Unknown is never read as "nothing logged".
//  - Charges that LifeTrack posts by itself from a recurring bill do not count as the person logging an expense.
import { addDays, dateStrInTz, zonedToMs } from '@lifetrack/utils'
import { categoryEnabled } from './notifications.js' // with the extension: the Edge Function runs this same file under Deno, which needs it

/** Tables the nudge reads. The web app loads them for this nudge only when it is switched on. */
export const LOG_TABLES = ['health_logs', 'food_logs', 'transactions']
/** How many days before today count as "the person keeps this up". */
export const HABIT_DAYS = 7

/** Each module: its label, where to log, and which rows count as a log made by the person, with the date they belong to. */
const MODULES = [
  { id: 'expenses', label: 'expenses', link: '/finance', rows: 'transactions', day: (r) => r.txn_date, counts: (r) => !r.recurring_rule_id },
  { id: 'food', label: 'food', link: '/nutrition', rows: 'food', day: (r) => r.log_date, counts: () => true },
  {
    id: 'health',
    label: 'health',
    link: '/health',
    rows: 'health',
    day: (r) => r.log_date,
    // A row can exist with only defaults; it counts when something was really recorded.
    counts: (r) => r.sleep_minutes != null || r.weight_kg != null || r.mood != null || r.energy_level != null || (r.water_ml ?? 0) > 0 || (r.steps ?? 0) > 0,
  },
]

/** Whether `rows` (an array, or null when unknown) hold a person-made log on `day`. */
const hasLogOn = (m, rows, day) => rows.some((r) => m.day(r) === day && m.counts(r))
/** Whether the person logged on any of the HABIT_DAYS before `today`. */
function isHabitual(m, rows, today) {
  const from = addDays(today, -HABIT_DAYS)
  return rows.some((r) => {
    const d = m.day(r)
    return d >= from && d < today && m.counts(r)
  })
}

/** The modules still to log today, as [{ id, label, link }]. `data` is { transactions, food, health }, each an array or null. */
export function missingLogs(data, today) {
  const out = []
  for (const m of MODULES) {
    const rows = data?.[m.rows]
    if (!Array.isArray(rows)) continue
    if (isHabitual(m, rows, today) && !hasLogOn(m, rows, today)) out.push({ id: m.id, label: m.label, link: m.link })
  }
  return out
}

/** Whether the nudge may run at all: Smart notifications on, its own switch on, and the Habits category (where it is listed) not switched off. */
export const logNudgeEnabled = (settings, prefs) => Boolean(settings?.smart && settings?.log_nudge && categoryEnabled(prefs, 'habit'))

/**
 * @param data { transactions, food, health }: rows, or null when they are locked or not loaded
 * @param ctx  { nowMs, tz, settings: notificationSettings(), prefs }
 * @returns candidates in the shape sourceCandidates returns (an empty list when nothing is missing)
 */
export function loggingCandidates(data, { nowMs, tz, settings, prefs = {} }) {
  if (!logNudgeEnabled(settings, prefs)) return []
  const today = dateStrInTz(nowMs, tz)
  const missing = missingLogs(data, today)
  if (!missing.length) return []
  const names = missing.map((m) => m.label)
  return [
    {
      key: `src:log:${today}`,
      kind: 'habit', // the Habits category: it is the evening check-in, and it needs no new notification type in the database
      priority: 'normal',
      title: missing.length === 1 ? `Log today’s ${names[0]}` : 'Still to log today',
      body: missing.length === 1 ? 'You usually log it every day' : names.map((n) => n[0].toUpperCase() + n.slice(1)).join(' · '),
      link: missing[0].link,
      dueMs: zonedToMs(today, settings.evening, tz),
      expiresMs: zonedToMs(addDays(today, 1), '00:00', tz),
    },
  ]
}

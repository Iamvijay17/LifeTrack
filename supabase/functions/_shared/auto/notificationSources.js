// GENERATED from packages/core/src/notificationSources.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Notifications that come from the other modules, worked out from the same rows the screens use. Nothing here stores anything: a source says "this is
// worth a notification, at this time, under this key", and the key is what keeps it from being raised twice (it becomes the notification's
// unique `dedupe_key`). Reminders and calendar alerts have their own paths and are not repeated here.
//
// Each source is one notification per day (a digest) or per event, never one per row, so a long task list is a single "5 tasks due today".
import { addDays, dateStrInTz, fmtClock, fmtDay, formatMoney, localDayMinutes, monthEnd, monthKey, monthStart, weekday, zonedToMs } from '@lifetrack/utils'
import { todayAgenda } from './agenda.js'
import { clockOf } from './clock.js'
import { isBill } from './bills.js'
import { budgetAlert, budgetForMonth, categoryBudgets, summarize } from './finance.js'
import { overdueLine } from './overdueLine.js'
import { healthCandidates } from './healthWellness.js'
import { healthRecapCandidates, healthRecapPrefs } from './healthInsights.js'
import { LOG_TABLES, loggingCandidates, logNudgeEnabled } from './logNudge.js'
import { categoryEnabled, categoryLabel, fromItemPriority, topPriority } from './notifications.js'
import { ruleStatus, ruleTitle } from './recurring.js'
import { CLIENT_GRACE_MINUTES } from './reminders.js'
import { withPauses } from './streaks.js'
import { isOpen } from './tasks.js'

/** The tables each category needs, so the app only loads what the person has not switched off. */
export const SOURCE_TABLES = {
  task: ['tasks'],
  habit: ['habits', 'habit_logs'],
  workout: ['workouts', 'routines'],
  job: ['interview_events', 'job_applications'],
  bill: ['recurring_rules', 'transactions', 'budgets'],
  study: ['learning_topics'],
  goal: ['goals', 'milestones'],
  health: ['health_logs'],
  // Not a notification category: the "you have not logged today" nudge (see logNudge.js). It is raised under Habits and has its own switch.
  log: LOG_TABLES,
}
/** Categories that smart notifications can come from, in the order the preferences list them. */
export const SOURCE_KINDS = Object.keys(SOURCE_TABLES)
const kindOn = (prefs, settings, k) => (k === 'log' ? logNudgeEnabled(settings, prefs) : categoryEnabled(prefs, k))
/** The lockable module (moduleLocks.js) behind a category. The other categories belong to none, so a lock never closes their rows. */
export const SOURCE_MODULES = { workout: 'fitness', job: 'jobs', bill: 'finance', health: 'health' }
export const sourceTables = (prefs, settings) => (settings.smart ? [...new Set(SOURCE_KINDS.filter((k) => kindOn(prefs, settings, k)).flatMap((k) => SOURCE_TABLES[k]))] : [])

/** How many days before it is due a monthly or yearly bill is announced. */
export const BILL_NOTICE_DAYS = 3
const BILLS_TOMORROW = 'src:bills-tomorrow:'
const BILLS_SOON = 'src:bills-soon:'

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** "A, B, C +2 more" */
const names = (list, max = 3) => list.slice(0, max).join(' · ') + (list.length > max ? ` · +${list.length - max} more` : '')

/**
 * @param d    raw rows, named as todayAgenda names them: { tasks, habits, habitLogs, habitPauses, workouts, routines, interviews, applications, topics,
 *             recurringRules, goals, milestones, transactions, budgets }. Anything missing counts as empty (no pauses: habits count as never paused).
 *             `logData` ({ transactions, food, health }, each rows or null) feeds the "not logged today" nudge; null means locked or not loaded.
 * @param ctx  { nowMs, tz, settings: notificationSettings(), prefs: notification_prefs, user: { week_starts_on, workout_plan, monthly_budget_paise, currency, appearance_prefs, calendar_prefs } }
 * @returns candidates: { key, kind, priority, title, body, link, dueMs, expiresMs }. One is due when dueMs <= now < expiresMs (see dueCandidates).
 */
export function sourceCandidates(d, { nowMs, tz, settings, prefs = {}, user = {} }) {
  if (!settings.smart) return []
  const today = dateStrInTz(nowMs, tz)
  const tomorrow = addDays(today, 1)
  const at = (day, time) => zonedToMs(day, time, tz)
  const morning = at(today, settings.morning)
  const evening = at(today, settings.evening)
  const endOfDay = at(tomorrow, '00:00')
  const on = (kind) => categoryEnabled(prefs, kind)
  const money = (paise) => formatMoney(paise, user.currency)
  const out = []
  const push = (c) => out.push({ priority: 'normal', body: '', ...c })

  // The agenda already knows what is on for today (tasks, habits, the planned workout, revisions, follow-ups, bills); ask it rather than re-deciding.
  // A category that is switched off is passed in empty, so it can't leak into a digest.
  const agenda = todayAgenda(
    {
      tasks: on('task') ? d.tasks : [],
      habits: on('habit') ? withPauses(d.habits ?? [], d.habitPauses) : [],
      habitLogs: on('habit') ? d.habitLogs : [],
      workouts: on('workout') ? d.workouts : [],
      routines: on('workout') ? d.routines : [],
      applications: on('job') ? d.applications : [],
      topics: on('study') ? d.topics : [],
      recurringRules: on('bill') ? d.recurringRules : [],
    },
    { today, tz, weekStartsOn: user.week_starts_on ?? 1, workoutPlan: user.workout_plan ?? {} },
  )
  const open = [...agenda.timed, ...agenda.anytime]
  const ofKind = (kind) => open.filter((i) => i.kind === kind)

  // ---- tasks
  if (on('task')) {
    const due = ofKind('task')
    if (due.length)
      push({
        key: `src:tasks-today:${today}`,
        kind: 'task',
        priority: topPriority(due.map((i) => fromItemPriority(i.priority))),
        title: due.length === 1 ? `Due today: ${due[0].title}` : `${due.length} tasks due today`,
        body: due.length === 1 ? '' : names(due.map((i) => i.title)),
        link: '/planner',
        dueMs: morning,
        expiresMs: endOfDay,
      })
    const late = (d.tasks ?? []).filter((t) => isOpen(t) && t.due_date && t.due_date < today)
    if (late.length)
      push({
        key: `src:tasks-overdue:${today}`,
        kind: 'task',
        priority: 'high',
        title: plural(late.length, 'overdue task'),
        body: overdueLine(late),
        link: '/planner',
        dueMs: morning,
        expiresMs: endOfDay,
      })
  }

  // ---- habits: a check-in in the evening, only if some are still to do
  if (on('habit')) {
    const left = ofKind('habit')
    if (left.length)
      push({
        key: `src:habits:${today}`,
        kind: 'habit',
        title: plural(left.length, 'habit') + ' left today',
        body: names(left.map((i) => i.title)),
        link: '/habits',
        dueMs: evening,
        expiresMs: endOfDay,
      })
  }

  // ---- fitness: the planned workout, if it has not been done
  if (on('workout')) {
    const w = ofKind('workout')[0]
    if (w) push({ key: `src:workout:${today}`, kind: 'workout', title: `Today’s workout: ${w.title}`, body: 'Planned for today', link: '/fitness', dueMs: morning, expiresMs: endOfDay })
  }

  // ---- jobs: an interview heads-up, and the day's follow-ups
  if (on('job')) {
    const lead = settings.lead_minutes * 60_000
    const company = (id) => (d.applications ?? []).find((a) => a.id === id)?.company
    for (const e of d.interviews ?? []) {
      if (e.status !== 'scheduled' || !e.scheduled_at) continue
      const start = Date.parse(e.scheduled_at)
      if (start <= nowMs || start - lead > nowMs + 86_400_000) continue // already begun, or more than a day away
      const when = localDayMinutes(start, tz)
      const day = when.date === today ? 'today' : when.date === tomorrow ? 'tomorrow' : fmtDay(when.date, 'd MMM')
      push({
        key: `src:interview:${e.id}:${settings.lead_minutes}`,
        kind: 'job',
        priority: 'high',
        title: `Interview: ${[company(e.application_id), e.round_name].filter(Boolean).join(' · ') || 'scheduled'}`,
        body: `Starts ${day} at ${fmtClock(when.minutes, clockOf(user) === '12h')}`,
        link: '/jobs',
        dueMs: start - lead,
        expiresMs: start,
      })
    }
    const follow = ofKind('followup')
    if (follow.length)
      push({
        key: `src:followups:${today}`,
        kind: 'job',
        title: follow.length === 1 ? follow[0].title : `${follow.length} job follow-ups due today`,
        body: follow.length === 1 ? '' : names(follow.map((i) => i.title)),
        link: '/jobs',
        dueMs: morning,
        expiresMs: endOfDay,
      })
  }

  // ---- finance: bills due today, tomorrow and in three days, and the monthly budget
  if (on('bill')) {
    const bills = ofKind('bill').filter((i) => i.txnType === 'expense')
    if (bills.length)
      push({
        key: `src:bills-today:${today}`,
        kind: 'bill',
        priority: 'high',
        title: bills.length === 1 ? `${bills[0].title} is due today` : `${bills.length} bills due today`,
        body: bills.length === 1 ? money(bills[0].amount_paise) : names(bills.map((i) => `${i.title} ${money(i.amount_paise)}`)),
        link: '/finance?view=bills',
        dueMs: morning,
        expiresMs: endOfDay,
      })
    const soon = (d.recurringRules ?? []).filter((r) => r.type === 'expense' && ruleStatus(r) === 'active' && r.next_date === tomorrow)
    if (soon.length)
      push({
        key: `${BILLS_TOMORROW}${tomorrow}`,
        kind: 'bill',
        title: soon.length === 1 ? `${ruleTitle(soon[0])} is due tomorrow` : `${soon.length} bills due tomorrow`,
        body: soon.length === 1 ? money(soon[0].amount_paise) : names(soon.map((r) => `${ruleTitle(r)} ${money(r.amount_paise)}`)),
        link: '/finance?view=bills',
        dueMs: evening,
        expiresMs: endOfDay,
      })
    // A few days' notice for the big ones. Daily and weekly bills come round too often to be news.
    const ahead = addDays(today, BILL_NOTICE_DAYS)
    const coming = (d.recurringRules ?? []).filter((r) => isBill(r) && ['monthly', 'yearly'].includes(r.frequency) && ruleStatus(r) === 'active' && r.next_date === ahead)
    if (coming.length)
      push({
        key: `${BILLS_SOON}${ahead}`,
        kind: 'bill',
        title: `${coming.length === 1 ? `${ruleTitle(coming[0])} is` : `${coming.length} bills are`} due on ${fmtDay(ahead, 'EEE, d MMM')}`,
        body: coming.length === 1 ? money(coming[0].amount_paise) : names(coming.map((r) => `${ruleTitle(r)} ${money(r.amount_paise)}`)),
        link: '/finance?view=bills',
        dueMs: morning,
        expiresMs: endOfDay,
      })
    const month = monthKey(today)
    const alert = budgetAlert(summarize(d.transactions ?? [], month, budgetForMonth(d.budgets ?? [], monthStart(today), user.monthly_budget_paise ?? 0)))
    if (alert)
      push({
        key: `src:budget:${month}:${alert.level}`,
        kind: 'bill',
        priority: alert.level === 'danger' ? 'high' : 'normal',
        title: alert.level === 'danger' ? `Over budget by ${money(alert.overBy)}` : `${alert.percent}% of this month’s budget used`,
        body: alert.level === 'danger' ? `You have spent ${alert.percent}% of this month’s budget` : `${money(alert.left)} left this month`,
        link: '/finance',
        dueMs: 0, // as soon as it is true
        expiresMs: at(addDays(monthEnd(today), 1), '00:00'),
      })
    for (const b of categoryBudgets(d.budgets ?? [], d.transactions ?? [], monthStart(today))) {
      if (b.level === 'ok') continue
      const percent = Math.round(b.used * 100)
      push({
        key: `src:budget:${month}:${b.category}:${b.level}`,
        kind: 'bill',
        priority: b.level === 'danger' ? 'high' : 'normal',
        title: b.level === 'danger' ? `${b.category} is over budget by ${money(-b.remaining)}` : `${percent}% of the ${b.category} budget used`,
        body: b.level === 'danger' ? `You have spent ${percent}% of this month’s ${b.category} budget` : `${money(b.remaining)} left this month`,
        link: '/finance',
        dueMs: 0,
        expiresMs: at(addDays(monthEnd(today), 1), '00:00'),
      })
    }
  }

  // ---- learning
  if (on('study')) {
    const revise = ofKind('revision')
    if (revise.length)
      push({
        key: `src:revision:${today}`,
        kind: 'study',
        title: revise.length === 1 ? revise[0].title : `${revise.length} topics to revise today`,
        body: revise.length === 1 ? '' : names(revise.map((i) => i.title.replace(/^Revise /, ''))),
        link: '/learning',
        dueMs: morning,
        expiresMs: endOfDay,
      })
  }

  // ---- goals and milestones due today or tomorrow
  if (on('goal')) {
    const live = (d.goals ?? []).filter((g) => g.status === 'active')
    const liveIds = new Set(live.map((g) => g.id))
    const items = [
      ...live.filter((g) => g.due_date === today || g.due_date === tomorrow).map((g) => ({ title: g.title, due: g.due_date })),
      ...(d.milestones ?? []).filter((m) => !m.done && liveIds.has(m.goal_id) && (m.due_date === today || m.due_date === tomorrow)).map((m) => ({ title: m.title, due: m.due_date })),
    ]
    if (items.length) {
      const now = items.filter((i) => i.due === today)
      push({
        key: `src:goals:${today}`,
        kind: 'goal',
        priority: now.length ? 'high' : 'normal',
        title: items.length === 1 ? `${items[0].title} is due ${items[0].due === today ? 'today' : 'tomorrow'}` : plural(items.length, 'goal deadline') + ' coming up',
        body: items.length === 1 ? '' : names(items.map((i) => `${i.title} (${i.due === today ? 'today' : 'tomorrow'})`)),
        link: '/goals',
        dueMs: morning,
        expiresMs: endOfDay,
      })
    }
  }
  // Health reminders have their own switches (all off by default) and times; the category switch still silences them.
  if (on('health')) out.push(...healthCandidates(d, { nowMs, tz, user }), ...healthRecapCandidates(d, { nowMs, tz, user }))
  out.push(...loggingCandidates(d.logData, { nowMs, tz, settings, prefs }))
  return out
}

/** An open app waits this long, so that the server (send-reminders, which also pushes to the phone) goes first. The app is only the fallback. */
export const SOURCE_CLIENT_GRACE_MS = CLIENT_GRACE_MINUTES * 60_000

/**
 * The candidates whose time has come and has not passed. A late app still gets today's digests; yesterday's are gone.
 * `graceMs` leaves each one to the server first, for at most half of the time it has, so an evening time just before midnight is not lost.
 */
export const dueCandidates = (candidates, nowMs, graceMs = 0) =>
  candidates.filter((c) => c.dueMs + Math.min(graceMs, (c.expiresMs - c.dueMs) / 2) <= nowMs && nowMs < c.expiresMs)

/**
 * When each category can have something new to say today, as { kind: [ms, …] } for the categories that are on. The server job runs every minute and reads
 * a module's rows only when one of these times comes. Two things have no time here: an interview has its own (the lead time before it starts), and a budget
 * has none at all, so it is looked at whenever the bills are.
 */
export function sourceTimes({ nowMs, tz, settings, prefs = {}, user = {} }) {
  if (!settings.smart) return {}
  const today = dateStrInTz(nowMs, tz)
  const at = (time) => zonedToMs(today, time, tz)
  const morning = at(settings.morning)
  const evening = at(settings.evening)
  const recap = healthRecapPrefs(user)
  // Asked about a day with nothing logged, Health answers with everything it could remind of.
  const health = healthCandidates({ healthLogs: [] }, { nowMs, tz, user }).map((c) => c.dueMs)
  if (recap.on && weekday(today) === recap.weekday) health.push(at(recap.time))
  const times = { task: [morning], habit: [evening], workout: [morning], job: [morning], bill: [morning, evening], study: [morning], goal: [morning], health }
  return Object.fromEntries(Object.entries(times).filter(([kind]) => categoryEnabled(prefs, kind)))
}

// ---- behind the app lock: what may be said about a module that is closed. Never a name, an amount or a figure.
const PLAIN_FINANCE = {
  'bills-today': 'A bill is due today',
  'bills-tomorrow': 'A bill is due tomorrow',
  'bills-soon': `A bill is due in ${BILL_NOTICE_DAYS} days`,
  budget: 'Your budget needs a look',
}
/** What the inbox may hold. A locked session can read its notifications but not Finance, so a finance one that is made while it is locked names nothing. */
export const lockedText = (c) => (c.kind === 'bill' ? { title: PLAIN_FINANCE[c.key.split(':')[1]] ?? 'Finance reminder', body: '' } : { title: c.title, body: c.body })
/** What a push may show. The health titles are the person's own reminders ("Time for some water") and measure nothing; the figures are in the body. */
export const lockedPush = (c) =>
  c.kind === 'health' ? { title: c.title, body: '' } : { title: `${categoryLabel(c.kind)} reminder`, body: 'Open LifeTrack to see it' }

// Some digests say how things stand right now ("3 overdue tasks", "2 habits left today"), unlike something that happened. Once raised they would keep
// saying it after the work was done, so they are checked against the rows again. Day digests are only checked on their own day; "overdue" is checked
// whatever day it was raised, and only today's one is kept.
const OVERDUE = 'src:tasks-overdue:'
const LIVE = [
  { kind: 'task', prefix: OVERDUE },
  { kind: 'task', prefix: 'src:tasks-today:' },
  { kind: 'habit', prefix: 'src:habits:' },
  { kind: 'workout', prefix: 'src:workout:' },
  // Named after the day the bill is due, `ahead` days from the day it is raised. Paying, pausing or cancelling the bill takes them down.
  { kind: 'bill', prefix: BILLS_TOMORROW, ahead: 1 },
  { kind: 'bill', prefix: BILLS_SOON, ahead: BILL_NOTICE_DAYS },
]

/**
 * Which raised notifications no longer say what is true.
 * @param rows        the person's notification rows
 * @param candidates  what `sourceCandidates` says now (all of them, due or not)
 * @param ctx         { today, kinds: the categories that were really checked — a category that is off or not loaded has no candidates and must be left alone;
 *                      asOf: optional { kind: ms } of when that category's rows were read, so a notification raised since then is not judged by older rows }
 * @returns `done`: rows with nothing left to say; `changed`: `{ row, patch: { title, body } }` entries. Unread rows only: read ones are history.
 */
export function staleSources(rows, candidates, { today, kinds, asOf = {} }) {
  const now = new Map(candidates.map((c) => [c.key, c]))
  const done = []
  const changed = []
  for (const row of rows) {
    if (row.read_at || row.dismissed_at) continue
    const source = LIVE.find((s) => row.dedupe_key?.startsWith(s.prefix))
    if (!source || !kinds.includes(source.kind)) continue
    if (source.prefix !== OVERDUE && row.dedupe_key !== source.prefix + addDays(today, source.ahead ?? 0)) continue
    if (asOf[source.kind] != null && Date.parse(row.created_at) > asOf[source.kind]) continue
    const c = now.get(row.dedupe_key)
    if (!c) done.push(row)
    else {
      const patch = { title: c.title.slice(0, 200), body: c.body }
      if (patch.title !== row.title || patch.body !== (row.body ?? '')) changed.push({ row, patch })
    }
  }
  return { done, changed }
}

// The numbers behind the Planner, Goals and Notes dashboards. Pure logic shared by web and mobile, so both show the same figures.
// A share or an average with nothing to measure is null (shown as a dash), never zero.
import { addDays, compareNames, compareText, dateStrInTz, DEFAULT_TZ, diffDays, eachDay, fmtDay, startOfWeek } from '@lifetrack/utils'
import { goalPercent, isOverdue } from './goals'
import { JOURNAL_MOODS } from './notes'
import { isInactive, isOpen } from './tasks'

export const DASHBOARD_RANGES = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
]

const share = (part, whole) => (whole ? Math.round((part / whole) * 100) : null)
const dayOf = (iso, tz) => (iso ? dateStrInTz(iso, tz) : null)
const within = (d, from, to) => !!d && d >= from && d <= to

/** One bar per day for up to a month, one per week beyond that. The first and last week may be cut short by the range. */
function buckets(from, to, weekStartsOn) {
  if (diffDays(to, from) <= 31) return eachDay(from, to).map((d) => ({ from: d, to: d, label: fmtDay(d, 'd MMM') }))
  const out = []
  for (let start = from; start <= to; ) {
    const weekEnd = addDays(startOfWeek(start, weekStartsOn), 6)
    const end = weekEnd < to ? weekEnd : to
    out.push({ from: start, to: end, label: fmtDay(start, 'd MMM') })
    start = addDays(end, 1)
  }
  return out
}
const countIn = (dates, b) => dates.filter((d) => within(d, b.from, b.to)).length

/** Counts per name, largest first. */
function tally(names) {
  const counts = new Map()
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1)
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || compareNames(a.name, b.name))
}

// ---------------------------------------------------------------- planner
const PRIORITIES = [
  { value: 'urgent', label: 'Urgent' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
]

/**
 * The completion rate covers tasks due in the range that are settled: finished, or past their date and still open.
 * Today's open tasks are not counted against you yet, and skipped or cancelled ones are left out.
 * @param {any[]} tasks
 * @param {{ today: string, tz?: string, weekStartsOn?: number, days?: number }} opts
 */
export function plannerDashboard(tasks, { today, tz = DEFAULT_TZ, weekStartsOn = 1, days = 30 }) {
  const from = addDays(today, 1 - days)
  const finished = tasks.filter((t) => t.status === 'done').map((t) => ({ t, on: dayOf(t.completed_at, tz) ?? t.due_date }))
  const inRange = finished.filter((x) => within(x.on, from, today))
  const open = tasks.filter(isOpen)
  const due = tasks.filter((t) => within(t.due_date, from, today) && !isInactive(t))
  const doneDue = due.filter((t) => t.status === 'done')
  const settled = due.filter((t) => t.status === 'done' || t.due_date < today)
  const dated = doneDue.filter((t) => t.completed_at)
  const doneDates = inRange.map((x) => x.on)
  const categories = tally([...inRange.map((x) => x.t.category), ...open.map((t) => t.category)])
  return {
    from,
    completed: inRange.length,
    completionRate: share(doneDue.length, settled.length),
    settled: settled.length,
    onTimeRate: share(dated.filter((t) => dayOf(t.completed_at, tz) <= t.due_date).length, dated.length),
    open: open.length,
    overdue: open.filter((t) => t.due_date && t.due_date < today).length,
    skipped: tasks.filter((t) => t.status === 'skipped' && within(t.due_date, from, today)).length,
    trend: buckets(from, today, weekStartsOn).map((b) => ({ label: b.label, done: countIn(doneDates, b) })),
    upcoming: eachDay(today, addDays(today, 6)).map((d) => ({
      date: d,
      label: d === today ? 'Today' : fmtDay(d, 'EEE'),
      open: open.filter((t) => t.due_date === d).length,
    })),
    byCategory: categories.map(({ name }) => ({
      name,
      done: inRange.filter((x) => x.t.category === name).length,
      open: open.filter((t) => t.category === name).length,
    })),
    byPriority: PRIORITIES.map((p) => ({ ...p, open: open.filter((t) => t.priority === p.value).length })),
  }
}

// ------------------------------------------------------------------ goals
/** How far behind an even pace a goal may be before it is called behind. */
const PACE_SLACK = 15

/** Where a goal stands against its dates. `expected` is the progress an even pace would have reached by today. */
export function goalPace(goal, percent, today, tz = DEFAULT_TZ) {
  if (isOverdue(goal, today) && percent < 100) return { status: 'overdue', label: 'Overdue', expected: 100 }
  if (!goal.due_date) return { status: 'undated', label: 'No target date', expected: null }
  const start = goal.start_date ?? dayOf(goal.created_at, tz) ?? today
  const total = diffDays(goal.due_date, start)
  const expected = total <= 0 ? 0 : Math.max(0, Math.min(100, Math.round((diffDays(today, start) / total) * 100)))
  return percent + PACE_SLACK < expected ? { status: 'behind', label: 'Behind', expected } : { status: 'on_track', label: 'On track', expected }
}

const PACE_ORDER = { overdue: 0, behind: 1, on_track: 2, undated: 3 }

/**
 * @param {any[]} goals
 * @param {any[]} milestones
 * @param {any[]} sessions study sessions, for goals measured in study time
 * @param {{ today: string, tz?: string, weekStartsOn?: number, days?: number }} opts
 */
export function goalsDashboard(goals, milestones, sessions, { today, tz = DEFAULT_TZ, weekStartsOn = 1, days = 30 }) {
  const from = addDays(today, 1 - days)
  const active = goals
    .filter((g) => g.status === 'active')
    .map((goal) => {
      const { percent } = goalPercent(goal, milestones, sessions)
      return { goal, percent, pace: goalPace(goal, percent, today, tz) }
    })
    .sort(
      (a, b) =>
        PACE_ORDER[a.pace.status] - PACE_ORDER[b.pace.status] ||
        compareText(a.goal.due_date ?? '9999', b.goal.due_date ?? '9999') ||
        compareNames(a.goal.title, b.goal.title),
    )
  const milestoneDates = milestones.filter((m) => m.done).map((m) => dayOf(m.completed_at, tz))
  const goalDates = goals.filter((g) => g.status === 'completed').map((g) => dayOf(g.completed_at, tz))
  const activeById = new Map(active.map((r) => [r.goal.id, r.goal]))
  const paceCount = (s) => active.filter((r) => r.pace.status === s).length
  return {
    from,
    active,
    onTrack: paceCount('on_track'),
    behind: paceCount('behind'),
    overdue: paceCount('overdue'),
    dated: active.length - paceCount('undated'),
    milestonesDone: milestoneDates.filter((d) => within(d, from, today)).length,
    goalsCompleted: goalDates.filter((d) => within(d, from, today)).length,
    trend: buckets(from, today, weekStartsOn).map((b) => ({
      label: b.label,
      milestones: countIn(milestoneDates, b),
      goals: countIn(goalDates, b),
    })),
    byCategory: tally(active.map((r) => r.goal.category)).map(({ name, count }) => {
      const mine = active.filter((r) => r.goal.category === name)
      return { name, count, percent: Math.round(mine.reduce((sum, r) => sum + r.percent, 0) / count) }
    }),
    nextMilestones: milestones
      .filter((m) => !m.done && m.due_date && activeById.has(m.goal_id))
      .sort((a, b) => compareText(a.due_date, b.due_date))
      .slice(0, 6)
      .map((m) => ({ id: m.id, title: m.title, due_date: m.due_date, goal: activeById.get(m.goal_id).title, overdue: m.due_date < today })),
  }
}

// ------------------------------------------------------- notes and journal
/** Days in a row with a journal entry, up to today. Not having written yet today does not break the run. */
function journalStreak(dates, today) {
  let day = dates.has(today) ? today : addDays(today, -1)
  let n = 0
  for (; dates.has(day); day = addDays(day, -1)) n++
  return n
}

/**
 * @param {any[]} notes
 * @param {any[]} journal
 * @param {{ today: string, tz?: string, weekStartsOn?: number, days?: number }} opts
 */
export function notesDashboard(notes, journal, { today, tz = DEFAULT_TZ, weekStartsOn = 1, days = 30 }) {
  const from = addDays(today, 1 - days)
  const created = notes.map((n) => dayOf(n.created_at, tz))
  const entries = journal.filter((e) => within(e.entry_date, from, today))
  const rated = entries.filter((e) => e.mood != null)
  const mean = (rows) => (rows.length ? Math.round((rows.reduce((a, e) => a + e.mood, 0) / rows.length) * 10) / 10 : null)
  return {
    from,
    days,
    total: notes.length,
    pinned: notes.filter((n) => n.pinned).length,
    created: created.filter((d) => within(d, from, today)).length,
    journalDays: entries.length,
    streak: journalStreak(new Set(journal.map((e) => e.entry_date)), today),
    avgMood: mean(rated),
    trend: buckets(from, today, weekStartsOn).map((b) => ({
      label: b.label,
      notes: countIn(created, b),
      journal: entries.filter((e) => within(e.entry_date, b.from, b.to)).length,
      mood: mean(rated.filter((e) => within(e.entry_date, b.from, b.to))),
    })),
    moods: JOURNAL_MOODS.map((m) => ({ ...m, count: rated.filter((e) => e.mood === m.value).length })),
    byCategory: tally(notes.map((n) => n.category)),
    topTags: tally(notes.flatMap((n) => n.tags ?? [])).slice(0, 8),
  }
}

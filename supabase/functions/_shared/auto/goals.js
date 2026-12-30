// GENERATED from packages/core/src/goals.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
import { compareText, plural } from '@lifetrack/utils'
import { goalMinutes } from './learning.js'

export const GOAL_CATEGORIES = ['Learning', 'Career', 'Fitness', 'Health', 'Finance', 'Personal']
export const PERIODS = [{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' }]


/**
 * Progress 0–100 for a goal, using the most concrete source available:
 *  1. milestones (done / total) when it has any,
 *  2. logged study time against a minutes target (Learning goals),
 *  3. the manually-set percentage.
 * @param {any} goal
 * @param {any[]} [milestones]
 * @param {any[]} [sessions]
 * @returns {{ percent: number, source: string, done?: number, total?: number }}
 */
export function goalPercent(goal, milestones = [], sessions = []) {
  const ms = milestones.filter((m) => m.goal_id === goal.id)
  if (goal.status === 'completed') return { percent: 100, source: 'completed' }
  if (ms.length) return { percent: Math.round((ms.filter((m) => m.done).length / ms.length) * 100), source: 'milestones', done: ms.filter((m) => m.done).length, total: ms.length }
  if ((goal.target_minutes ?? 0) > 0) return { percent: Math.min(100, Math.round((goalMinutes(goal, sessions) / goal.target_minutes) * 100)), source: 'study' }
  return { percent: goal.manual_progress ?? 0, source: 'manual' }
}

export const isOverdue = (goal, today) => goal.status === 'active' && !!goal.due_date && goal.due_date < today
export const daysLeft = (goal, today) => (goal.due_date ? Math.round((new Date(goal.due_date + 'T00:00:00Z') - new Date(today + 'T00:00:00Z')) / 864e5) : null)

// ---- presentation helpers shared by the Goals screens
export const periodLabel = (p) => PERIODS.find((x) => x.value === p)?.label ?? p
export const goalSourceLabel = (p) =>
  p.source === 'milestones' ? `${p.done}/${plural(p.total, 'milestone')}` : p.source === 'study' ? 'Study time' : p.source === 'completed' ? 'Completed' : 'Manual progress'
/** @type {<T>(ms: T[]) => T[]} */
export const sortMilestones = (ms) => [...ms].sort((/** @type {any} */ a, /** @type {any} */ b) => a.position - b.position || compareText(a.created_at, b.created_at))
/** Position for a new milestone: after the highest existing one (so deletions never cause duplicate positions). */
export const nextMilestonePosition = (ms) => ms.reduce((max, m) => Math.max(max, m.position ?? 0), -1) + 1
/** @template T @param {string} goalId @param {T[]} milestones @returns {T[]} */
export const orderedMilestones = (goalId, milestones) => sortMilestones(milestones.filter((m) => m.goal_id === goalId))
export const daysLeftLabel = (left) => (left < 0 ? `${-left}d overdue` : left === 0 ? 'Due today' : `${left}d left`)

/** "5d left" / "Due today" / "3d overdue", or null when there is no target date. */
export const remainingText = (goal, today) => {
  const left = daysLeft(goal, today)
  return left == null ? null : daysLeftLabel(left)
}

/** Every goal with its progress and its own milestones (in order). */
export const goalRows = (goals, milestones, sessions) =>
  goals.map((goal) => ({ goal, progress: goalPercent(goal, milestones, sessions), milestones: orderedMilestones(goal.id, milestones) }))

/**
 * Active goals or history (completed + archived), optionally one period, soonest target date first (no date last).
 * @template {{ goal: any }} R
 * @param {R[]} rows
 * @param {{ tab?: string, period?: string }} [opts]
 * @returns {R[]}
 */
export function visibleGoals(rows, { tab = 'active', period = '' } = {}) {
  return rows
    .filter(({ goal }) => (tab === 'active' ? goal.status === 'active' : goal.status !== 'active') && (!period || goal.period === period))
    .sort((a, b) => compareText(a.goal.due_date ?? '9999', b.goal.due_date ?? '9999'))
}

/**
 * visibleGoals() straight from the tables, as { g, p }.
 * @template G
 * @param {G[]} goals
 * @param {any[]} milestones
 * @param {any[]} sessions
 * @param {{ tab?: string, period?: string }} [opts]
 * @returns {{ g: G, p: ReturnType<typeof goalPercent> }[]}
 */
export const goalList = (goals, milestones, sessions, opts) =>
  visibleGoals(goals.map((goal) => ({ goal })), opts).map(({ goal }) => ({ g: goal, p: goalPercent(goal, milestones, sessions) }))

/** Headline numbers. `rows` is goalRows(); `avgProgress` is the average progress of active goals (null when there are none). */
export function goalSummary(rows, milestones, today) {
  const active = rows.filter((r) => r.goal.status === 'active')
  const completed = rows.filter((r) => r.goal.status === 'completed').length
  const closed = completed + rows.filter((r) => r.goal.status === 'archived').length
  return {
    active: active.length,
    overdue: active.filter((r) => isOverdue(r.goal, today)).length,
    completed,
    completedShare: closed ? Math.round((completed / closed) * 100) : null,
    avgProgress: active.length ? Math.round(active.reduce((a, r) => a + r.progress.percent, 0) / active.length) : null,
    milestonesDone: milestones.filter((m) => m.done).length,
    milestonesTotal: milestones.length,
  }
}
/** goalSummary() straight from the tables. */
export const goalsSummary = (goals, milestones, sessions, today) => goalSummary(goalRows(goals, milestones, sessions), milestones, today)

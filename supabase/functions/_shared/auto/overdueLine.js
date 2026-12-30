// GENERATED from packages/core/src/overdueLine.js by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.
// Overdue tasks in one line, for the morning notification and the alert at the top of the app.
import { compareText, fmtDay } from '@lifetrack/utils'

const NAMED = 2
// "Daily review: 2026-12-16" and "Daily review: 2026-12-17" are one thing on two days.
const undated = (title) => String(title ?? '').replace(/[\s:,–-]+\d{4}-\d{2}-\d{2}$/, '')

/** Oldest first. A task that comes back every day is named once: "Daily review, 8 times since 16 Dec", or "Pay rent · Daily review ×8 · +2 more". */
export function overdueLine(tasks) {
  const sorted = [...tasks].sort((a, b) => compareText(a.due_date, b.due_date))
  const groups = new Map()
  for (const t of sorted) groups.set(undated(t.title), [...(groups.get(undated(t.title)) ?? []), t])
  const all = [...groups]
  if (all.length === 1 && sorted.length > 1) return `${all[0][0]}, ${sorted.length} times since ${fmtDay(sorted[0].due_date, 'd MMM')}`
  const named = all.slice(0, NAMED)
  const rest = sorted.length - named.reduce((n, [, list]) => n + list.length, 0)
  return [...named.map(([name, list]) => (list.length > 1 ? `${name} ×${list.length}` : list[0].title)), ...(rest ? [`+${rest} more`] : [])].join(' · ')
}

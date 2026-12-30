import { useMemo } from 'react'
import { withPauses } from '@lifetrack/core/streaks'
import { useTable, useTables } from '@/hooks/store'
import { buildHabitStats } from '@/domain/habits'

/** Habits and their check-ins, for a list of what today asks (habitsToday in core). The streaks and rates are useHabits: they read the whole history. */
export function useHabitRows() {
  const { data, loading, error, refetch } = useTables('habits', 'habit_logs')
  // Pauses are optional: if the database has not had migration 0018 yet this table fails to load, and habits simply behave as if never paused.
  const { rows: pauses } = useTable('habit_pauses')
  // With their pauses attached, so every caller that works out "due" or "missed" sees paused days as neutral.
  const habits = useMemo(() => withPauses(data.habits, pauses), [data.habits, pauses])
  return { habits, logs: data.habit_logs, pauses, loading, error, refetch }
}

/** Habits + logs + derived stats, shared by the Habits page, Overview and the Companion. */
export function useHabits(today, weekStartsOn = 1) {
  const rows = useHabitRows()
  const { habits, logs } = rows
  const stats = useMemo(() => buildHabitStats(habits, logs, today, weekStartsOn), [habits, logs, today, weekStartsOn])
  return { ...rows, stats }
}

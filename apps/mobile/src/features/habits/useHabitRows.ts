import { useMemo } from 'react'
import { withPauses } from '@lifetrack/core/streaks'
import { useTable } from '../../data/useTable'
import type { RowOf } from '../../data/rows'

/**
 * The habits with their pauses on them, so everything that works out "due", "missed" or a streak leaves paused days out (the web's useHabits). `rows` are the
 * loaded `habits`. Pauses are read on their own, so a database without them (before migration 0018) changes nothing.
 */
export function useHabitRows(rows: RowOf<'habits'>[]): RowOf<'habits'>[] {
  const { rows: pauses } = useTable('habit_pauses')
  return useMemo(() => withPauses(rows, pauses), [rows, pauses])
}

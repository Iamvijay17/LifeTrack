import { useMemo } from 'react'
import { healthLogsWithDrinks } from '@lifetrack/core/nutrition'
import { tableClosed } from '@lifetrack/core/moduleLocks'
import { useModuleLocks } from '@/features/security/useModuleLocks'
import { useTable } from '@/hooks/store'

const NONE = Object.freeze([])

/**
 * The health logs with each day's water never below its logged drinks: the number Sleep & Health and Food & Nutrition show.
 * `rows` are the loaded `health_logs`. Drinks are read on their own, so a database without them (before migration 0009) changes nothing.
 * A locked Health gives no rows at all, and a locked Nutrition keeps its drinks out.
 */
export function useHealthLogs(rows) {
  const { closed } = useModuleLocks()
  const { rows: loaded } = useTable('water_logs')
  const locked = tableClosed(closed, 'health_logs')
  const drinks = tableClosed(closed, 'water_logs') ? NONE : loaded
  return useMemo(() => (locked ? NONE : healthLogsWithDrinks(rows, drinks)), [locked, rows, drinks])
}

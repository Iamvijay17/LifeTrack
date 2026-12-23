import { useMemo } from 'react'
import { healthLogsWithDrinks } from '@lifetrack/core/nutrition'
import { useTable } from '../../data/useTable'

/**
 * The health logs with each day's water never below its logged drinks: the number Health and Nutrition show. `rows` are the loaded `health_logs`.
 * Drinks are read on their own, so a database without them (before migration 0009) changes nothing.
 */
export function useHealthLogs(rows: any[]): any[] {
  const { rows: drinks } = useTable<any>('water_logs')
  return useMemo(() => healthLogsWithDrinks(rows, drinks), [rows, drinks])
}

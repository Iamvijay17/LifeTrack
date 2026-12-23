import { useMemo } from 'react'
import { STARTER_FOODS } from '@lifetrack/constants/foods'
import { buildCatalog, goalsOf, liveFavorites } from '@lifetrack/core/nutrition'
import { useTables } from '../../hooks/useTables'

/** Everything the Food & Nutrition screen reads: logs, the catalogue (starter foods + the user's own), targets and favourites. */
export function useNutrition() {
  const { data, loading, refreshing, error, refetch, unconfirmed } = useTables('food_logs', 'foods', 'water_logs', 'nutrition_settings', 'health_logs')
  const catalog = useMemo(() => buildCatalog(data.foods, STARTER_FOODS), [data.foods])
  const settingsRow = data.nutrition_settings[0] ?? null
  const goals = useMemo(() => goalsOf(settingsRow), [settingsRow])
  const favorites = useMemo(() => liveFavorites(settingsRow?.favorite_foods ?? [], catalog), [settingsRow, catalog])
  return { logs: data.food_logs, waterLogs: data.water_logs, healthLogs: data.health_logs, catalog, goals, favorites, settingsRow, loading, refreshing, error, refetch, unconfirmed }
}
export type Nutrition = ReturnType<typeof useNutrition>

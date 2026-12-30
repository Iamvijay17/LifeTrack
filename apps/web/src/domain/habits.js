import { habitSummary } from '@lifetrack/core/habits'

export * from '@lifetrack/core/habits'
export { habitStats as buildHabitStats } from '@lifetrack/core/habits'

export function summarizeHabits(stats, day) {
  const { doneToday, ...rest } = habitSummary(stats, day)
  return { ...rest, doneOnDay: doneToday }
}

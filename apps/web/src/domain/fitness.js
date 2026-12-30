import { exerciseGroups, planFor } from '@lifetrack/core/fitness'

export * from '@lifetrack/core/fitness'
export {
  exercisesFromSets as groupSets,
  routineToExercises as routineToFormExercises,
  sortedHistory as historyOf,
  todayHeadline as todayStatus,
  workoutRows as formExercisesToLogs,
} from '@lifetrack/core/fitness'

/** 'Rest', a routine's name, 'Routine removed' or null (flexible). */
export const planLabel = (plan, routines, date) => planFor(date, plan, routines)
/** The exercise library as [{ group, items }]. */
export const libraryGroups = (exercises) => exerciseGroups(exercises).groups

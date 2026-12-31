// Compile-time assertions (checked by `pnpm typecheck`): what a shared calculation returns fits the type core.ts gives for it, as far as TypeScript can read that
// from plain JavaScript. A field that gets another name there shows here, and not as an empty place on the phone.
// Not listed: functions of which it can read nothing, because they only pass on or map over the rows they were given (habitsToday, buildCalendarItems, …).
import type { createApi } from '@lifetrack/data'
import type { todayAgenda, todayList } from '@lifetrack/core/agenda'
import type { analyticsRange } from '@lifetrack/core/analytics'
import type { billGroups } from '@lifetrack/core/bills'
import type { dashboardData } from '@lifetrack/core/dashboard'
import type { categoryBreakdown, summarize } from '@lifetrack/core/finance'
import type { categoryBudgets, resolvePeriod, transactionStats } from '@lifetrack/core/financeAnalytics'
import type { exerciseGroups, weightHistory } from '@lifetrack/core/fitness'
import type { goalPercent } from '@lifetrack/core/goals'
import type * as health from '@lifetrack/core/healthTracking'
import type { wellnessSeries, wellnessToForm } from '@lifetrack/core/healthWellness'
import type { buildInsightsReport, compareMetrics, periodMetrics } from '@lifetrack/core/insights'
import type { interviewAgenda, jobsOverview } from '@lifetrack/core/jobs'
import type * as nutrition from '@lifetrack/core/nutrition'
import type { bestEstimates } from '@lifetrack/core/records'
import type { dailyScore } from '@lifetrack/core/score'
import type { buildThenNow } from '@lifetrack/core/thenNow'
import type * as timeAudit from '@lifetrack/core/timeAudit'
import type { upcomingItems } from '@lifetrack/core/upcoming'
import type { Api } from './api'
import type * as C from './core'

/** In JavaScript `kind: 'task'` is read as any text and a pair as a list, so the kinds of values are compared and not the words. */
type Wide<T> = T extends string ? string : T extends number ? number : T extends boolean ? boolean
  : T extends readonly (infer Item)[] ? Wide<Item>[] : T extends object ? { [K in keyof T]: Wide<T[K]> } : T
type Fits<Written, Given extends Wide<Written>> = Given
type Of<F extends (...args: never[]) => unknown> = ReturnType<F>

export type Checked = [
  Fits<C.Agenda, Of<typeof todayAgenda>>,
  Fits<C.TodayList, Of<typeof todayList>>,
  Fits<C.DashboardData, Of<typeof dashboardData>>,
  Fits<C.DashboardData['upcoming'], Of<typeof upcomingItems>>,
  // `date` is the one it was asked for, and `effectiveWeight` is added to the categories in a second step.
  Fits<{ score: C.DailyScore['score']; categories: Omit<C.ScoreCategory, 'effectiveWeight'>[] }, Of<typeof dailyScore>>,
  Fits<C.GoalProgress, Of<typeof goalPercent>>,
  Fits<Map<string, C.OneRepMax>, Of<typeof bestEstimates>>,

  Fits<C.NutritionTargets, Of<typeof nutrition.goalsOf>>,
  Fits<C.MacroShare[], Of<typeof nutrition.macroSplit>>,
  Fits<C.NutritionDay, Of<typeof nutrition.dayStatus>>,
  Fits<C.CatalogFood, Of<typeof nutrition.toCatalogFood>>,
  Fits<C.DayMeal[], Of<typeof nutrition.dayMeals>>,
  Fits<C.PastFood[], Of<typeof nutrition.recentFoods>>,
  Fits<C.WaterDay, Of<typeof nutrition.waterDay>>,
  Fits<C.NutritionPoint[], Of<typeof nutrition.dailySeries>>,
  Fits<C.NutritionAnalysis, Of<typeof nutrition.analyze>>,
  Fits<C.FoodDraft, Of<typeof nutrition.entryDraftFromFood>>,
  Fits<C.FoodDraft, Of<typeof nutrition.duplicateDraft>>,

  Fits<C.MonthSummary, Of<typeof summarize>>,
  Fits<C.CategoryShare[], Of<typeof categoryBreakdown>>,
  Fits<C.CategoryBudget[], Of<typeof categoryBudgets>>,
  Fits<C.MoneyStats, Of<typeof transactionStats>>,
  Fits<C.Period, Of<typeof resolvePeriod>>,
  Fits<C.BillGroup[], Of<typeof billGroups>>,

  // Its JSDoc says only that the segments are objects.
  Fits<Omit<C.TimeDay, 'segments'>, Of<typeof timeAudit.daySummary>>,
  Fits<Omit<C.TimeRange, 'rows'>, Of<typeof timeAudit.rangeSummary>>,
  Fits<C.JobsOverview, Of<typeof jobsOverview>>,
  Fits<C.InterviewAgenda, Of<typeof interviewAgenda>>,
  Fits<C.ThenNow, Of<typeof buildThenNow>>,
  Fits<C.PeriodMetrics, Of<typeof periodMetrics>>,
  Fits<C.InsightMetric[], Of<typeof compareMetrics>>,
  Fits<C.InsightsReport, Of<typeof buildInsightsReport>>,
  Fits<C.Analytics, Of<typeof analyticsRange>>,

  // Most of these names come out of a list of metrics.
  Fits<Pick<C.HealthPoint, 'd' | 'label'>[], Of<typeof health.healthSeries>>,
  Fits<Pick<C.HealthRange, 'steps' | 'nightsMetGoal'>, Of<typeof health.rangeSummary>>,
  Fits<C.WellnessForm, Of<typeof wellnessToForm>>,
  Fits<C.WellnessPoint[], Of<typeof wellnessSeries>>,
  Fits<C.WeightHistory, Of<typeof weightHistory>>,
  Fits<C.ExerciseGroups, Of<typeof exerciseGroups>>,
]

/** Every operation that api.ts describes is there under that name. */
type Missing<Names extends never> = Names
export type Operations = Missing<Exclude<keyof Api, keyof ReturnType<typeof createApi>>>

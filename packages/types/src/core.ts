import type { TransactionForm, WorkoutForm, foodLogDraftToForm } from '@lifetrack/schemas'
import type { analyticsRange } from '@lifetrack/core/analytics'
import type { Row } from './index'

// What the shared calculations (@lifetrack/core, plain JavaScript) give an app. Each type names the function it describes; rows in it are the tables' own.

type TxnType = TransactionForm['type']

/** habitsToday() */
export interface HabitToday {
  habit: Row<'habits'>
  logs: Row<'habit_logs'>[]
  today: Row<'habit_logs'> | null
  due: boolean
}
/** habitStats() */
export interface HabitStat extends HabitToday {
  current: number
  longest: number
  /** After the number of a streak: days or weeks. */
  unit: string
  rate30: number | null
  rateAll: number | null
}

export type AgendaKind = 'event' | 'task' | 'habit' | 'workout' | 'interview' | 'reminder' | 'revision' | 'followup' | 'bill'
/** `date` is there for what is overdue (todayList), and for a task. */
interface AgendaRow { id: string; title: string; time?: string; done: boolean; refId: string; date?: string | null; amount_paise?: number; txnType?: TxnType }
/** An item of todayAgenda(). `source` is the row of a task or a habit, which can be completed from the list. */
export type AgendaItem = AgendaRow & (
  | { kind: 'task'; source: Row<'tasks'>; priority: Row<'tasks'>['priority'] }
  | { kind: 'habit'; source: Row<'habits'> }
  | { kind: Exclude<AgendaKind, 'task' | 'habit'> }
)
/** todayAgenda() */
export interface Agenda { timed: AgendaItem[]; anytime: AgendaItem[]; done: AgendaItem[]; total: number; doneCount: number }
/** todayList(): the same, with what has slipped from earlier days */
export interface TodayList extends Agenda { overdue: AgendaItem[] }

/** An item of upcomingItems() */
export interface UpcomingItem {
  id: string
  kind: 'overdue' | 'event' | 'task' | 'interview' | 'followup' | 'goal' | 'milestone' | 'reminder' | 'recurring'
  title: string
  date: string
  refId?: string
  time?: string
  overdue?: boolean
  amount_paise?: number
  txnType?: TxnType
}

export interface ScoreItem { label: string; fraction: number; detail: string }
interface ScoreCategoryBase { key: string; label: string; hint: string; weight: number; effectiveWeight: number; items: ScoreItem[] }
/** A category with nothing planned and nothing logged has no fraction. */
export type ScoreCategory = ScoreCategoryBase & ({ applicable: true; fraction: number } | { applicable: false; fraction: null })
/** dailyScore() */
export interface DailyScore { date: string; score: number | null; categories: ScoreCategory[] }

/** goalPercent(): `source` says what the percentage was worked out from (completed, study, milestones or manual) */
export interface GoalProgress { percent: number; source: string }

/** dashboardData() */
export interface DashboardData {
  progress: { percent: number | null; total: number; done: number; items: { key: string; label: string; done: number; total: number; detail?: string }[] }
  score: DailyScore
  weekScores: { d: string; label: string; score: number | null }[]
  weekAvg: number | null
  activeGoals: { g: Row<'goals'>; p: GoalProgress }[]
  nutrition: NutritionDay
  month: MonthSummary
  agenda: Agenda
  upcoming: { items: UpcomingItem[]; more: number }
  gettingStarted: { steps: { key: string; label: string; done: boolean }[]; complete: boolean }
  openToday: number
  doneTodayTasks: number
  hasTasksToday: boolean
  topTasks: Row<'tasks'>[]
  health: Row<'health_logs'> | null
  stepsToday: number
  cardioStepsToday: number
  studyMin: number
  timerRunning: boolean
  weekApps: number
  spentToday: number
  habitsDue: number
  habitsDone: number
  todayWorkouts: Row<'workouts'>[]
  gym: string
  streak: number
  activity: { at: string; kind: 'task' | 'study' | 'workout' | 'money' | 'job' | 'habit'; text: string }[]
  greeting: string
}

/** personalRecords() */
export interface PersonalRecord { name: string; weight: number; reps: number; date: string; last: string; sessions: number }
/** An exercise's best estimate, from bestEstimates() */
export interface OneRepMax { value: number; weight: number; reps: number; date: string }

/** One nutrient each, for a day or a serving. */
export interface Nutrition { kcal: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number }
export type Nutrient = keyof Nutrition
/** goalsOf(): null where no target is set */
export type NutritionTargets = Record<Nutrient, number | null>
/** An item of macroSplit() */
export interface MacroShare { key: 'protein_g' | 'carbs_g' | 'fat_g'; grams: number; kcal: number; percent: number }
/** dayStatus() */
export interface NutritionDay { count: number; logged: boolean; totals: Nutrition; goals: NutritionTargets; hasCalorieGoal: boolean; percent: number | null; remaining: number | null; macros: MacroShare[] }

/** summarize(): a month's money. Nothing is said about a budget when none is set. */
export interface MonthSummary { income: number; expense: number; savings: number; net: number; budget: number; remaining: number | null; budgetUsed: number | null; count: number }

/** A serving or variant to choose: how much of the base serving it is. */
export interface Serving { label: string; factor: number; custom?: boolean }
/** toCatalogFood(): a built-in food or one of the user's own, in the one shape the food screens use. Nutrients are those of one base serving. */
export interface CatalogFood extends Nutrition {
  ref: string
  id: string | null
  base_key: string | null
  source: 'starter' | 'custom' | 'edited'
  approximate: boolean
  basis: 'reference' | 'recipe' | 'restaurant' | 'user'
  name: string
  category: string
  tags: string[]
  aliases: string[]
  own_aliases: string[]
  numbers_from: string
  meals: string[]
  serving_label: string
  serving_g: number | null
  servings: Serving[]
  variants: ({ label: string } & Nutrition)[]
  notes: string
}
/** dayMeals(): a meal of one day */
export interface DayMeal { id: string; label: string; hint: string; entries: Row<'food_logs'>[]; totals: Nutrition }
/** An item of recentFoods() and frequentFoods() */
export interface PastFood { key: string; ref: string | null; name: string; entry: Row<'food_logs'>; count?: number }
/** waterDay() */
export interface WaterDay { entries: Row<'water_logs'>[]; total: number; logged: number; other: number; last: Row<'water_logs'> | null }
/** A day of dailySeries() in nutrition */
export interface NutritionPoint extends Nutrition { d: string; label: string; short: string; day: number; logged: boolean; count: number }
/** analyze() */
export interface NutritionAnalysis {
  series: NutritionPoint[]
  averages: { loggedDays: number; days: number } & Record<Nutrient, number | null>
  totals: Nutrition
  macros: MacroShare[]
  meals: { id: string; label: string; kcal: number; percent: number }[]
  days: { closest: NutritionPoint | null; highest: NutritionPoint | null; lowest: NutritionPoint | null }
  top: { name: string; count: number; kcal: number; last: string }[]
}

type Txn = Row<'transactions'>
/** An item of categoryBreakdown(): how much of the money went to it, and its share of the whole (0 to 1) */
export interface CategoryShare { category: string; paise: number; share: number }
/** An item of categoryBudgets(). `used` is a fraction of what was allocated. */
export interface CategoryBudget { id: string; category: string; allocated: number; spent: number; remaining: number; used: number; count: number; level: 'ok' | 'warning' | 'danger' }
export interface MoneyGroup { key: string; paise: number; count: number; share: number }
/** transactionStats() */
export interface MoneyStats {
  income: number; expense: number; savings: number; count: number
  net: number
  basis: TxnType
  basisCount: number
  basisTotal: number
  average: number | null
  highest: Txn | null
  lowest: Txn | null
  categories: MoneyGroup[]
  methods: MoneyGroup[]
}
/** resolvePeriod(): the dates a period stands for */
export interface Period { preset: string; from: string; to: string; label: string; unit: string; previous: { from: string; to: string; partial: boolean } | null; canShift: boolean; isCurrent: boolean }
/** A bill as billGroups() lists it */
export interface Bill { rule: Row<'recurring_rules'>; title: string; state: string; due: string; owed: number; subscription: boolean; canPay: boolean; lastPaid: string | null }
export interface BillGroup { key: string; label: string; rows: Bill[] }

/** calendarPrefs() */
export interface CalendarPrefs {
  time_format: string
  default_view: string | null
  default_duration: number
  default_alert: number | null
  show_weekends: boolean
  browser_notifications: boolean
  week_starts_on: 0 | 1
  timezone: string
}
interface CalendarItemBase {
  key: string
  id: string
  title: string
  description: string
  location: string
  category: string
  categoryLabel?: string
  priority: 'low' | 'medium' | 'high' | 'urgent' | null
  color: string
  allDay: boolean
  untimed: boolean
  point?: boolean
  date: string
  endDate: string
  startMin: number
  endMin: number
  startMs: number
  endMs: number
  done: boolean
  overdue: boolean
  recurring: boolean
  modified?: boolean
  alertMinutes: number[]
  occurrenceDate?: string
  completable: boolean
  editable: boolean
  href: string | null
}
/** An item of buildCalendarItems(). `kind` says which table its row is from; a deadline's can be from several. */
export type CalendarItem = CalendarItemBase & (
  | { kind: 'task'; row: Row<'tasks'> }
  | { kind: 'event'; row: Row<'calendar_events'> }
  | { kind: 'reminder'; row: Row<'reminders'> }
  | { kind: 'interview'; row: Row<'interview_events'> }
  | { kind: 'deadline'; row: { id: string } }
)

/** A stretch of a day in the time audit: something logged, or the gaps around it. */
interface TimeStretch { startMin: number; endMin: number; minutes: number }
export type TimeSegment = TimeStretch & (
  | { kind: 'entry'; id: string; key: string; label: string; color: string; note: string; running: boolean; continued: boolean; continues: boolean }
  | { kind: 'untracked'; fromMs: number; toMs: number }
  | { kind: 'upcoming'; fromMs: number; toMs: number }
)
export interface TimeShare { key: string; label: string; color: string; productive: boolean; minutes: number }
/** daySummary() in timeAudit */
export interface TimeDay {
  date: string
  hasData: boolean
  dayMinutes: number
  elapsed: number
  remaining: number
  tracked: number
  productive: number
  nonProductive: number
  sleep: number
  work: number
  study: number
  untracked: number
  coverage: number | null
  productivityPct: number | null
  byCategory: TimeShare[]
  segments: TimeSegment[]
}

/** rangeSummary() in timeAudit: a row for each day up to today, and what they come to */
export interface TimeRange {
  range: { from: string; to: string }
  days: number
  trackedDays: number
  hasData: boolean
  rows: TimeDay[]
  totals: Record<'tracked' | 'productive' | 'sleep' | 'nonProductive' | 'work' | 'study' | 'untracked' | 'elapsed', number>
  avgPerTrackedDay: Record<'tracked' | 'productive' | 'sleep' | 'work' | 'study', number | null>
  productivityPct: number | null
  byCategory: TimeShare[]
}

/** An interview with the application it belongs to, from jobsOverview() and interviewAgenda() */
export type InterviewWithApp = Row<'interview_events'> & { app: Row<'job_applications'> }
export interface InterviewDay { date: string; items: InterviewWithApp[] }
/** topicTotals() */
export interface TopicTotal { topic: Row<'learning_topics'>; minutes: number; problems: number; sessions: number }

/** A metric as buildThenNow() compares it. */
export interface Metric {
  key: string
  group: string
  label: string
  /** How the number is written: money, minutes, rate, count… */
  kind: string
  good: string | null
  cur: number | null
  prev: number | null
  diff: number | null
  verdict: 'better' | 'worse' | 'same' | 'changed' | 'unavailable'
  fromZero: boolean
  reason: string
}
/** One line of a breakdown: a category, topic, habit. */
export type BreakdownRow = Pick<Metric, 'label' | 'cur' | 'prev' | 'diff' | 'verdict' | 'fromZero'>
export interface MetricGroup { key: string; label: string; mobile: string; trend: 'improving' | 'declining' | 'mixed' | 'unavailable'; better: number; worse: number; metrics: Metric[] }
interface PeriodDays { from: string; to: string; upto: string; days: number }
/** buildThenNow() */
export interface ThenNow {
  label: string
  names: [string, string]
  future: boolean
  partial: boolean
  ranges: { current: PeriodDays; previous: PeriodDays }
  hasAnyData: boolean
  groups: MetricGroup[]
  breakdowns: Record<string, BreakdownRow[]>
  summary: { comparable: number; better: number; worse: number; same: number; changed: number; unavailable: number }
  history: { month: string; values: Record<string, number | null> }[]
}

/** periodMetrics(), without what only the Insights page draws. A module with no record up to then is null: no figures, and not zero. */
export interface PeriodMetrics {
  range: { from: string; to: string }
  days: number
  learning: null | {
    studyMinutes: number; sessions: number; avgSessionMinutes: number | null; problems: number; activeDays: number; consistency: number | null
    focusMinutes: number | null; focusSessions: number | null; focusCompletion: number | null; topics: { label: string; minutes: number }[]
  }
  /** `available` is about the job search; the goals are there without it too. */
  career: null | {
    available: boolean; applications: number | null; interviews: number | null; offers: number | null; rejections: number | null; interviewRate: number | null
    goalsActive: number; goalsCompleted: number; goalAvgProgress: number | null; goals: { id: string; title: string; percent: number; due: string | null }[]
  }
  fitness: null | { workouts: number; activeDays: number; minutes: number; perWeek: number | null; skipped: number; plannedDays: number; hitDays: number; consistency: number | null }
  health: null | { nightsLogged: number; sleepAvgMinutes: number | null; stepsAvg: number | null; waterAvgMl: number | null }
  finance: null | {
    income: number; expense: number; savings: number; net: number; savingsRate: number | null; avgDailySpend: number | null; noSpendDays: number; transactions: number
    categories: CategoryShare[]
  }
  habits: null | { done: number; expected: number; rate: number | null; active: number; longestStreak: number }
  tasks: null | { planned: number; done: number; rate: number | null; onTimeRate: number | null; open: number }
}
/** A line of compareMetrics() */
export type InsightMetric = Pick<Metric, 'key' | 'group' | 'label' | 'kind' | 'good' | 'cur' | 'prev' | 'diff' | 'verdict'>
/** buildInsightsReport() */
export interface InsightsReport {
  kind: string
  ranges: { current: PeriodDays; previous: PeriodDays; partial: boolean; future: boolean }
  hasAnyData: boolean
  current: PeriodMetrics
  previous: PeriodMetrics
  comparison: InsightMetric[]
}

/** An exercise and a set as the workout form holds them. `done` is only for the rest timer; it is not saved. */
export type DraftExercise = Omit<WorkoutForm['exercises'][number], 'sets'> & { sets: DraftSet[] }
export type DraftSet = WorkoutForm['exercises'][number]['sets'][number] & { done?: boolean }

/** A bucket of healthSeries(): averages of the days that have the number */
export type HealthMetric = 'sleep' | 'quality' | 'water' | 'steps' | 'energy' | 'weight'
export type HealthPoint = { d: string; label: string } & Record<HealthMetric, number | null>
/** rangeSummary() in healthTracking */
export type HealthRange = Record<HealthMetric, { average: number | null; days: number }> & { nightsMetGoal: number }
/** wellnessToForm(): the ratings as text, '' where there is none */
export type WellnessForm = { mood_tags: string[]; notes: string } & Record<string, string | string[]>
/** wellnessSeries() */
export interface WellnessPoint { d: string; label: string; [field: string]: number | string | null }
/** weightHistory() */
export interface WeightHistory { latest: Row<'health_logs'> | null; series: { label: string; kg: number }[] }
/** exerciseGroups() */
export interface ExerciseGroups { lib: Row<'exercises'>[]; groups: { group: string; items: Row<'exercises'>[] }[] }
/** interviewAgenda() */
export interface InterviewAgenda { upcoming: InterviewDay[]; past: InterviewDay[] }
/** jobsOverview() */
export interface JobsOverview { thisWeek: number; funnel: { applied: number; interviews: number; rejections: number; offers: number; conversion: number | null }; active: number; total: number; followups: Row<'job_applications'>[]; upcoming: InterviewWithApp[] }
/** An item of salaryProgression() */
export interface SalaryPoint { date: string; company: string; lpa: number; status: string }
/** entryDraftFromFood(), duplicateDraft(): a food entry about to be written or to fill the form */
export type FoodDraft = Omit<Parameters<typeof foodLogDraftToForm>[0], 'per'> & { per: Nutrition }
/** An item of suggestExercises(): one of the user's own or, further down, of the exercise database */
export interface ExerciseSuggestion { kind: 'mine' | 'database'; key: string; name: string; detail: string; entry: { images: string[] } | null }
/** analyticsRange(), with the rows it lists */
export type Analytics = Omit<ReturnType<typeof analyticsRange>, 'goalRows' | 'weights' | 'ranked' | 'salaryApps'> & {
  goalRows: { g: Row<'goals'>; p: { done: number; target: number; percent: number | null } }[]
  weights: { label: string; kg: number }[]
  /** Each habit with what was expected of it in the range and done. */
  ranked: { h: Row<'habits'>; done: number; expected: number; rate: number; current: number; longest: number; unit: string }[]
  salaryApps: Row<'job_applications'>[]
}

import type { createApi } from '@lifetrack/data'
import type { Insert, Row, TableName, Update } from './index'

// The shared operations (@lifetrack/data) are plain JavaScript, so nearly everything they take and give is `any` there. This says, for those the phone and the
// MCP server call, what really goes in and comes out: a column saved under a wrong name, or a text where a number belongs, no longer compiles.

type Shared = ReturnType<typeof createApi>
/** An edit form's comparison (useZodForm's `edit`): the row it was filled from and what that would have saved untouched. */
export interface FormEdit<R extends { id: string } = { id: string }> { row: R | null; before: object }
type Task = Row<'tasks'>
type Rule = Row<'recurring_rules'>
type Notice = Row<'notifications'>
type CalendarEvent = Row<'calendar_events'>
type Drink = Row<'water_logs'>
/** Which part of a repeating event is meant, and the date its series gave the occurrence. */
export interface EventScope { scope?: 'all' | 'this' | 'following'; occurrenceDate?: string | null }
export type SetRow = Omit<Insert<'exercise_logs'>, 'workout_id'>

interface Typed {
  saveRow<T extends TableName>(table: T, row: null, values: Insert<T>): Promise<Row<T>>
  saveRow<T extends TableName>(table: T, row: { id: string }, values: Update<T>): Promise<Row<T>>
  addRow<T extends TableName>(table: T, id: string, values: Insert<T>): Promise<Row<T>>
  saveEdit<T extends TableName>(table: T, edit: FormEdit, values: Update<T>): Promise<Row<T>>
  createTask(input: Insert<'tasks'> & { id?: string }): Promise<Task>
  setTaskStatus(task: Task, status: Task['status'], today: string): Promise<Task>
  setHabitStatus(habitId: string, date: string, status: Row<'habit_logs'>['status'] | null): Promise<Row<'habit_logs'> | null>
  startStudy(target: { goal_id?: string | null; topic_id?: string | null }, today: string): Promise<Row<'study_sessions'>>
  stopStudy(session: Row<'study_sessions'>, opts?: { problems_solved?: number; notes?: string; minutes?: number }): Promise<Row<'study_sessions'>>
  discardStudy(session: Row<'study_sessions'>): Promise<Row<'study_sessions'>>
  saveWorkout(workout: Insert<'workouts'>, sets: SetRow[], existing: Row<'workouts'> | null, newId?: string): Promise<Row<'workouts'>>
  saveHealth(date: string, values: Update<'health_logs'>, before?: Update<'health_logs'> | null): Promise<Row<'health_logs'> | null>
  saveJournal(date: string, before: Update<'journal_entries'>, values: Update<'journal_entries'>): Promise<Row<'journal_entries'> | null>
  addWater(date: string, ml: number): Promise<Row<'health_logs'>>
  logWater(date: string, ml: number, time?: string | null): Promise<Drink>
  removeWaterLog(entry: Pick<Drink, 'id'>): Promise<Row<'health_logs'> | null>
  editWaterLog(entry: Pick<Drink, 'id'>, ml: number, time?: string | null): Promise<Drink>
  saveNutritionGoals(targets: Update<'nutrition_settings'> & { water_goal_ml?: number | null }, before?: object | null): Promise<Row<'nutrition_settings'> | null>
  saveFoodCopy(baseKey: string, values: Insert<'foods'>, before?: object | null): Promise<Row<'foods'>>
  deleteFood(food: { id: string }): Promise<void>
  setApplicationStatus(app: Row<'job_applications'>, status: Row<'job_applications'>['status'], today: string): Promise<Row<'job_applications'>>
  setMonthBudget(month: string, paise: number, category?: string): Promise<Row<'budgets'>>
  copyBudgets(rows: Insert<'budgets'>[]): Promise<Row<'budgets'>[]>
  addSavingsFunds(goal: Row<'savings_goals'>, paise: number): Promise<Row<'savings_goals'>>
  setGoalStatus(goal: Row<'goals'>, status: Row<'goals'>['status']): Promise<Row<'goals'>>
  toggleMilestone(m: Row<'milestones'>): Promise<Row<'milestones'>>
  /** The same rule comes back, moved on. `posted` is false when somebody else had recorded this charge already. */
  payRecurring(rule: Rule, today: string): Promise<{ posted: boolean; rule: Rule }>
  toggleRecurringRule(rule: Rule, today: string): Promise<Rule>
  cancelRecurringRule(rule: Rule, today: string): Promise<Rule>
  restartRecurringRule(rule: Rule, today: string): Promise<Rule>
  toggleReminder(r: Row<'reminders'>): Promise<Row<'reminders'>>
  markNotificationRead(n: Notice): Promise<Notice>
  markNotificationUnread(n: Notice): Promise<Notice>
  refreshNotification(n: Notice, words: { title: string; body: string }): Promise<Notice>
  snoozeNotification(n: Notice, untilMs: number, nowMs?: number): Promise<Notice>
  dismissNotification(n: Notice, nowMs?: number): Promise<Notice>
  dismissNotifications(rows: Notice[], nowMs?: number): Promise<number>
  restoreNotification(n: Notice): Promise<Notice>
  deleteNotifications(ids: string[]): Promise<number>
  createCalendarEvent(values: Insert<'calendar_events'> & { id?: string }): Promise<CalendarEvent>
  saveCalendarEvent(event: CalendarEvent, values: Update<'calendar_events'>, opts?: EventScope): Promise<CalendarEvent>
  deleteCalendarEvent(event: Pick<CalendarEvent, 'id'>, opts?: EventScope): Promise<unknown>
  startTimer(what?: { category?: string; custom_category_id?: string | null; note?: string }, opts?: { stopCurrent?: boolean; nowMs?: number }): Promise<Row<'time_entries'>>
  stopTimer(entry: Row<'time_entries'>, opts?: { nowMs?: number; note?: string; category?: string; custom_category_id?: string | null }): Promise<Row<'time_entries'> | null>
}
export type Api = Omit<Shared, keyof Typed> & Typed

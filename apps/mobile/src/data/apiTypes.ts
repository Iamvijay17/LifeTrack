import type { createApi } from '@lifetrack/data'
import type { Insert, RowOf, TableName, Update } from './rows'

// The shared operations (@lifetrack/data) are plain JavaScript, so nearly everything they take and give is `any` there. This says, for those the phone calls,
// what really goes in and comes out: a form that saves a column under a wrong name, or a text where a number belongs, no longer compiles.

type Shared = ReturnType<typeof createApi>
/** An edit form's comparison (useZodForm's `edit`): the row it was filled from and what that would have saved untouched. */
export interface FormEdit<R extends { id: string } = { id: string }> { row: R | null; before: object }
type Task = RowOf<'tasks'>
type Rule = RowOf<'recurring_rules'>
type Notice = RowOf<'notifications'>
type CalendarEvent = RowOf<'calendar_events'>
type Drink = RowOf<'water_logs'>
/** Which part of a repeating event is meant, and the date its series gave the occurrence. */
export interface EventScope { scope?: 'all' | 'this' | 'following'; occurrenceDate?: string | null }
export type SetRow = Omit<Insert<'exercise_logs'>, 'workout_id'>

interface Typed {
  addRow<T extends TableName>(table: T, id: string, values: Insert<T>): Promise<RowOf<T>>
  saveEdit<T extends TableName>(table: T, edit: FormEdit, values: Update<T>): Promise<RowOf<T>>
  createTask(input: Insert<'tasks'> & { id?: string }): Promise<Task>
  setTaskStatus(task: Task, status: Task['status'], today: string): Promise<Task>
  setHabitStatus(habitId: string, date: string, status: RowOf<'habit_logs'>['status'] | null): Promise<RowOf<'habit_logs'> | null>
  startStudy(target: { goal_id?: string | null; topic_id?: string | null }, today: string): Promise<RowOf<'study_sessions'>>
  stopStudy(session: RowOf<'study_sessions'>, opts?: { problems_solved?: number; notes?: string; minutes?: number }): Promise<RowOf<'study_sessions'>>
  discardStudy(session: RowOf<'study_sessions'>): Promise<RowOf<'study_sessions'>>
  saveWorkout(workout: Insert<'workouts'>, sets: SetRow[], existing: RowOf<'workouts'> | null, newId?: string): Promise<RowOf<'workouts'>>
  saveHealth(date: string, values: Update<'health_logs'>, before?: Update<'health_logs'> | null): Promise<RowOf<'health_logs'> | null>
  saveJournal(date: string, before: Update<'journal_entries'>, values: Update<'journal_entries'>): Promise<RowOf<'journal_entries'> | null>
  addWater(date: string, ml: number): Promise<RowOf<'health_logs'>>
  logWater(date: string, ml: number, time?: string | null): Promise<Drink>
  removeWaterLog(entry: Pick<Drink, 'id'>): Promise<RowOf<'health_logs'> | null>
  editWaterLog(entry: Pick<Drink, 'id'>, ml: number, time?: string | null): Promise<Drink>
  saveNutritionGoals(targets: Update<'nutrition_settings'> & { water_goal_ml?: number | null }, before?: object | null): Promise<RowOf<'nutrition_settings'> | null>
  saveFoodCopy(baseKey: string, values: Insert<'foods'>, before?: object | null): Promise<RowOf<'foods'>>
  deleteFood(food: { id: string }): Promise<void>
  setApplicationStatus(app: RowOf<'job_applications'>, status: RowOf<'job_applications'>['status'], today: string): Promise<RowOf<'job_applications'>>
  setMonthBudget(month: string, paise: number, category?: string): Promise<RowOf<'budgets'>>
  copyBudgets(rows: Insert<'budgets'>[]): Promise<RowOf<'budgets'>[]>
  addSavingsFunds(goal: RowOf<'savings_goals'>, paise: number): Promise<RowOf<'savings_goals'>>
  setGoalStatus(goal: RowOf<'goals'>, status: RowOf<'goals'>['status']): Promise<RowOf<'goals'>>
  toggleMilestone(m: RowOf<'milestones'>): Promise<RowOf<'milestones'>>
  /** The same rule comes back, moved on. `posted` is false when somebody else had recorded this charge already. */
  payRecurring(rule: Rule, today: string): Promise<{ posted: boolean; rule: Rule }>
  toggleRecurringRule(rule: Rule, today: string): Promise<Rule>
  cancelRecurringRule(rule: Rule, today: string): Promise<Rule>
  restartRecurringRule(rule: Rule, today: string): Promise<Rule>
  toggleReminder(r: RowOf<'reminders'>): Promise<RowOf<'reminders'>>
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
  startTimer(what?: { category?: string; custom_category_id?: string | null; note?: string }, opts?: { stopCurrent?: boolean; nowMs?: number }): Promise<RowOf<'time_entries'>>
  stopTimer(entry: RowOf<'time_entries'>, opts?: { nowMs?: number; note?: string; category?: string; custom_category_id?: string | null }): Promise<RowOf<'time_entries'> | null>
}
export type Api = Omit<Shared, keyof Typed> & Typed

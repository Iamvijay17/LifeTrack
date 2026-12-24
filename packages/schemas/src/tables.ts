import { z } from 'zod'

// Zod mirrors of the Postgres schema in supabase/migrations (the source of truth). tests/db-drift.test.ts fails if they diverge.
// Conventions: dates are 'yyyy-MM-dd' strings, timestamps are ISO strings, money is integer paise.

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected yyyy-MM-dd')
const time = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Expected HH:mm')
const ts = z.string().min(1)
const uuid = z.string().uuid()
const str = (min: number, max: number) => z.string().min(min).max(max)
const int = () => z.number().int()
const paise = () => z.number().int().nonnegative()
const json = <T extends z.ZodTypeAny>(t: T) => t
const text = () => z.string()
const nodeKey = z.string().regex(/^(goal|habit|task|milestone|project|area):[0-9a-fA-F-]{8,40}$/, 'Expected kind:id')
const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Expected #RRGGBB')
/** Minutes before the start of an item at which to alert (at most five, up to four weeks ahead). */
/** Up to ten {pct, title} steps along a challenge. */
const challengeMilestones = z.array(z.object({ pct: int().min(1).max(100), title: str(1, 80) })).max(10)
const alerts = z.array(z.number().int().min(0).max(40320)).max(5)

export const TASK_CATEGORIES = ['Learning', 'Job Search', 'Gym', 'Health', 'Personal', 'Finance', 'Routine', 'Custom'] as const
export const PRIORITY_VALUES = ['low', 'medium', 'high', 'urgent'] as const
export const TASK_RECURRENCES = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'] as const
export const CALENDAR_CATEGORIES = ['learning', 'jobs', 'fitness', 'health', 'finance', 'routine', 'personal', 'custom'] as const
export const JOB_STATUSES = ['interested', 'preparing', 'applied', 'assessment', 'interview', 'selected', 'offer', 'rejected', 'withdrawn'] as const
export const SET_TYPE_VALUES = ['normal', 'warmup', 'drop', 'failure'] as const
export const PAYMENT_METHODS = ['Cash', 'UPI', 'Credit card', 'Debit card', 'Bank transfer', 'Other'] as const
export const REMINDER_KINDS = ['task', 'study', 'workout', 'habit', 'bill', 'custom'] as const
export const REMINDER_REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'] as const
export const NOTIFICATION_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
export const RECURRING_FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'] as const
export const MEAL_TYPES = ['breakfast', 'lunch', 'snack', 'dinner'] as const
export const CHALLENGE_KINDS = ['daily', 'weekly', 'total'] as const
export const CHALLENGE_STATUSES = ['active', 'paused', 'completed', 'cancelled'] as const

const nutrient = (max: number) => z.number().min(0).max(max)
/** Another serving size of a food, as a multiple of its base serving (foods.servings). */
const foodServing = z.object({ label: z.string().min(1).max(60), factor: z.number().positive().max(100) })
/** A preparation style with its own nutrition per base serving (foods.variants). */
const foodVariant = z.object({ label: z.string().min(1).max(60), kcal: nutrient(5000), protein_g: nutrient(500), carbs_g: nutrient(1000), fat_g: nutrient(500), fiber_g: nutrient(200) })

/**
 * A recurrence rule (calendar_events.rrule), expanded by packages/core/src/calendarRecurrence.js.
 * `byWeekday` (0 = Sunday) applies to weekly rules; `monthlyBy: 'weekday'` repeats on the same nth weekday of the month as the first occurrence.
 * `until` is inclusive; `count` is the total number of occurrences including the first. At most one of them is meaningful: `until` wins.
 */
export const rruleSchema = z.object({
  freq: z.enum(RECURRING_FREQUENCIES),
  interval: int().min(1).max(99).optional(),
  byWeekday: z.array(int().min(0).max(6)).min(1).max(7).optional(),
  monthlyBy: z.enum(['date', 'weekday']).optional(),
  until: day.nullable().optional(),
  count: int().min(1).max(999).nullable().optional(),
})
export type RRule = z.infer<typeof rruleSchema>

/** Writable columns per table. Optional = has a DB default or is nullable. */
const insertShapes = {
  profiles: { display_name: str(0, 80).optional(), avatar: z.string().max(60000).nullable().optional() },
  user_settings: {
    timezone: text().optional(), currency: text().optional(), theme: z.enum(['dark', 'light', 'system']).optional(),
    daily_study_target_minutes: int().min(0).max(1440).optional(), monthly_budget_paise: paise().optional(),
    water_goal_ml: int().min(0).max(20000).optional(), steps_goal: int().min(0).max(200000).optional(),
    week_starts_on: z.union([z.literal(0), z.literal(1)]).optional(),
    calendar_prefs: json(z.record(z.string(), z.any())).optional(), appearance_prefs: json(z.record(z.string(), z.any())).optional(), report_prefs: json(z.record(z.string(), z.any())).optional(), onboarding_state: json(z.record(z.string(), z.any())).optional(), banner_state: json(z.record(z.string(), z.any())).optional(),
    habit_prefs: json(z.record(z.string(), z.any())).optional(), workout_plan: json(z.record(z.string(), z.any())).optional(), defaults_seeded: z.boolean().optional(),
    score_weights: json(z.record(z.string(), z.number())).optional(), dashboard_widgets: json(z.record(z.string(), z.any())).optional(),
    notification_prefs: json(z.record(z.string(), z.boolean())).optional(), notification_settings: json(z.record(z.string(), z.any())).optional(), automation_prefs: json(z.record(z.string(), z.any())).optional(), focus_prefs: json(z.record(z.string(), z.number())).optional(),
  },
  learning_topics: { group_name: str(1, 60), name: str(1, 80), notes: text().optional(), revision_dates: z.array(day).optional(), archived: z.boolean().optional() },
  goals: {
    title: str(1, 120), category: text().optional(), topic_id: uuid.nullable().optional(), target_minutes: int().nonnegative().optional(),
    due_date: day.nullable().optional(), status: z.enum(['active', 'completed', 'archived']).optional(), notes: text().optional(),
    period: z.enum(['daily', 'weekly', 'monthly', 'yearly']).optional(), start_date: day.nullable().optional(),
    manual_progress: int().min(0).max(100).optional(), completed_at: ts.nullable().optional(),
  },
  tasks: {
    title: str(1, 200), notes: text().optional(), category: z.enum(TASK_CATEGORIES).optional(), priority: z.enum(PRIORITY_VALUES).optional(),
    status: z.enum(['pending', 'in_progress', 'done', 'skipped', 'cancelled']).optional(), due_date: day.nullable().optional(),
    started_at: ts.nullable().optional(), completed_at: ts.nullable().optional(),
    recurrence: z.enum(TASK_RECURRENCES).optional(), recurrence_until: day.nullable().optional(), series_id: uuid.nullable().optional(),
    start_time: time.nullable().optional(), end_time: time.nullable().optional(), color: hex.nullable().optional(), location: str(0, 200).optional(), alert_minutes: alerts.optional(),
  },
  habits: {
    name: str(1, 80), description: text().optional(), color: text().optional(), frequency: z.enum(['daily', 'weekly', 'custom']).optional(),
    days_of_week: z.array(int().min(0).max(6)).optional(), rest_days: z.array(int().min(0).max(6)).optional(), weekly_target: int().min(1).max(7).optional(), start_date: day.optional(), archived_at: ts.nullable().optional(),
  },
  habit_logs: { habit_id: uuid, log_date: day, status: z.enum(['done', 'skipped', 'rest']).optional(), note: text().optional(), recovered_at: ts.nullable().optional() },
  life_map_nodes: { kind: z.enum(['project', 'area']), title: str(1, 120), notes: str(0, 1000).optional(), category: z.enum(['Learning', 'Career', 'Fitness', 'Health', 'Finance', 'Personal']).optional(), color: hex.nullable().optional(), status: z.enum(['active', 'done']).optional() },
  life_map_links: { from_key: nodeKey, to_key: nodeKey, label: str(0, 60).optional() },
  life_map_positions: { node_key: nodeKey, x: z.number().min(-100000).max(100000), y: z.number().min(-100000).max(100000) },
  habit_pauses: { habit_id: uuid, start_date: day, end_date: day.nullable().optional(), reason: str(0, 200).optional() },
  challenge_templates: {
    name: str(1, 80), description: str(0, 500).optional(), kind: z.enum(CHALLENGE_KINDS).optional(), target: int().min(1).max(10_000_000).optional(), unit: str(0, 30).optional(),
    duration_days: int().min(1).max(731).optional(), category: str(1, 40).optional(), color: hex.optional(), milestones: challengeMilestones.optional(),
  },
  challenges: {
    title: str(1, 120), description: str(0, 1000).optional(), kind: z.enum(CHALLENGE_KINDS).optional(), target: int().min(1).max(10_000_000).optional(), unit: str(0, 30).optional(),
    start_date: day, end_date: day, status: z.enum(CHALLENGE_STATUSES).optional(), category: str(1, 40).optional(), color: hex.optional(), habit_id: uuid.nullable().optional(),
    template_key: str(1, 60).nullable().optional(), milestones: challengeMilestones.optional(), pauses: z.array(z.object({ from: day, to: day.nullable() })).max(200).optional(),
    notes: str(0, 2000).optional(), completed_at: ts.nullable().optional(), cancelled_at: ts.nullable().optional(), final_pct: int().min(0).max(100).nullable().optional(),
  },
  challenge_checkins: {
    challenge_id: uuid, checkin_date: day, amount: int().min(1).max(10_000_000).optional(), note: str(0, 500).optional(),
    evidence: z.array(z.object({ label: str(0, 80), url: z.string().max(500).regex(/^https?:\/\/[^\s]{1,480}$/, 'Use an http(s) link') })).max(5).optional(),
  },
  study_sessions: {
    goal_id: uuid.nullable().optional(), topic_id: uuid.nullable().optional(), session_date: day, started_at: ts.optional(), ended_at: ts.nullable().optional(),
    duration_seconds: int().nonnegative().nullable().optional(), status: z.enum(['running', 'completed', 'discarded']).optional(),
    source: z.enum(['timer', 'manual']).optional(), problems_solved: int().nonnegative().optional(), notes: text().optional(),
  },
  job_applications: {
    company: str(1, 120), job_title: str(1, 120), jd_url: text().optional(), location: text().optional(), salary_paise: paise().nullable().optional(),
    applied_date: day.nullable().optional(), source: text().optional(), status: z.enum(JOB_STATUSES).optional(), contact_person: text().optional(),
    followup_date: day.nullable().optional(), resume_version: text().optional(),
    prep_checklist: z.array(z.object({ id: z.string(), text: z.string(), done: z.boolean() })).optional(), notes: text().optional(),
  },
  application_history: { application_id: uuid, from_status: text().nullable().optional(), to_status: text(), note: text().optional(), changed_at: ts.optional() },
  interview_events: {
    application_id: uuid, round_name: text().optional(), scheduled_at: ts, mode: z.enum(['video', 'phone', 'onsite', 'other']).optional(),
    link: text().optional(), status: z.enum(['scheduled', 'completed', 'cancelled']).optional(), notes: text().optional(),
  },
  exercises: { name: str(1, 80), muscle_group: text().optional(), equipment: text().optional() },
  routines: {
    name: str(1, 80), exercises: z.array(z.object({ name: z.string(), sets: z.number().optional(), reps: z.number().optional(), weight_kg: z.number().optional(), superset: int().min(1).optional() }).passthrough()).optional(),
    notes: text().optional(), archived_at: ts.nullable().optional(),
  },
  workouts: {
    routine_id: uuid.nullable().optional(), workout_date: day, name: text().optional(), kind: z.enum(['strength', 'cardio', 'mixed', 'other']).optional(),
    status: z.enum(['completed', 'skipped', 'rest']).optional(), duration_minutes: int().min(0).max(1440).nullable().optional(),
    cardio_minutes: int().min(0).max(1440).nullable().optional(), cardio_distance_km: z.number().nonnegative().nullable().optional(), notes: text().optional(),
  },
  exercise_logs: {
    workout_id: uuid, exercise_id: uuid.nullable().optional(), exercise_name: text(), order_index: int().optional(),
    set_number: int().min(1).optional(), reps: int().nonnegative().optional(), weight_kg: z.number().nonnegative().optional(),
    set_type: z.enum(SET_TYPE_VALUES).nullable().optional(), superset: int().min(1).max(99).nullable().optional(),
  },
  body_measurements: {
    measured_on: day, chest_cm: z.number().nullable().optional(), waist_cm: z.number().nullable().optional(), hips_cm: z.number().nullable().optional(),
    arm_cm: z.number().nullable().optional(), thigh_cm: z.number().nullable().optional(), body_fat_pct: z.number().nullable().optional(), notes: text().optional(),
  },
  health_logs: {
    log_date: day, bedtime: time.nullable().optional(), wake_time: time.nullable().optional(), sleep_minutes: int().min(0).max(1440).nullable().optional(),
    water_ml: int().min(0).max(20000).optional(), steps: int().min(0).max(200000).optional(), energy_level: int().min(1).max(5).nullable().optional(),
    weight_kg: z.number().min(20).max(500).nullable().optional(), notes: text().optional(),
    sleep_quality: int().min(1).max(5).nullable().optional(), refreshed: int().min(1).max(5).nullable().optional(),
    sleep_latency_minutes: int().min(0).max(600).nullable().optional(), awakenings: int().min(0).max(50).nullable().optional(),
    awake_minutes: int().min(0).max(1440).nullable().optional(), sleep_disturbances: z.array(z.string().max(40)).max(10).optional(), sleep_environment: z.string().max(200).optional(),
    mood: int().min(1).max(5).nullable().optional(), stress: int().min(1).max(5).nullable().optional(), motivation: int().min(1).max(5).nullable().optional(),
    wellbeing: int().min(1).max(5).nullable().optional(), mood_tags: z.array(z.string().max(40)).max(10).optional(),
    // What the last Health Connect import wrote here (0042); core/healthImport.js reads it.
    imported: z.record(z.string(), z.unknown()).optional(),
  },
  sleep_sessions: {
    log_date: day, kind: z.enum(['nap', 'short_nap', 'custom']).optional(), start_time: time, end_time: time, duration_minutes: int().min(1).max(1439), notes: z.string().max(500).optional(),
    imported: z.record(z.string(), z.unknown()).nullable().optional(),
  },
  foods: {
    name: str(1, 80), category: str(1, 40).optional(), base_key: str(1, 60).nullable().optional(), serving_label: str(1, 60).optional(),
    serving_g: z.number().positive().nullable().optional(), kcal: z.number().min(0).max(5000).optional(), protein_g: z.number().min(0).max(500).optional(),
    carbs_g: z.number().min(0).max(1000).optional(), fat_g: z.number().min(0).max(500).optional(), fiber_g: z.number().min(0).max(200).optional(),
    servings: z.array(foodServing).max(12).optional(), variants: z.array(foodVariant).max(12).optional(),
    aliases: z.array(str(1, 60)).max(12).optional(), source: str(0, 80).optional(), notes: str(0, 300).optional(),
  },
  food_logs: {
    log_date: day, log_time: time.nullable().optional(), meal_type: z.enum(MEAL_TYPES), name: str(1, 120), category: str(1, 40).optional(),
    food_id: uuid.nullable().optional(), base_key: str(1, 60).nullable().optional(), variant: str(0, 60).optional(),
    quantity: z.number().positive().max(1000).optional(), serving_label: str(1, 60).optional(),
    kcal: z.number().min(0).max(20000).optional(), protein_g: z.number().min(0).max(2000).optional(), carbs_g: z.number().min(0).max(4000).optional(),
    fat_g: z.number().min(0).max(2000).optional(), fiber_g: z.number().min(0).max(1000).optional(), notes: str(0, 300).optional(),
  },
  water_logs: { log_date: day, log_time: time.nullable().optional(), amount_ml: int().min(1).max(5000) },
  nutrition_settings: {
    calorie_goal: int().min(500).max(10000).nullable().optional(), protein_goal_g: int().min(1).max(1000).nullable().optional(),
    carbs_goal_g: int().min(1).max(2000).nullable().optional(), fat_goal_g: int().min(1).max(1000).nullable().optional(),
    fiber_goal_g: int().min(1).max(500).nullable().optional(), favorite_foods: z.array(z.string().min(1).max(80)).max(200).optional(),
  },
  transactions: {
    type: z.enum(['income', 'expense', 'savings']), amount_paise: z.number().int().positive(), category: text().optional(), txn_date: day,
    note: text().optional(), payment_method: z.enum(PAYMENT_METHODS).optional(), recurring_rule_id: uuid.nullable().optional(), recurring_date: day.nullable().optional(),
  },
  recurring_rules: {
    type: z.enum(['income', 'expense', 'savings']), amount_paise: z.number().int().positive(), category: str(1, 40).optional(), payment_method: z.enum(PAYMENT_METHODS).optional(),
    note: str(0, 300).optional(), frequency: z.enum(RECURRING_FREQUENCIES).optional(), anchor_day: int().min(1).max(31), next_date: day, end_date: day.nullable().optional(), active: z.boolean().optional(),
  },
  budgets: { month: day.refine((d) => d.endsWith('-01'), 'Must be the first day of a month'), category: text().optional(), amount_paise: paise() },
  journal_entries: { entry_date: day, mood: int().min(1).max(5).nullable().optional(), content: text().optional(), wins: text().optional() },
  milestones: { goal_id: uuid, title: str(1, 160), due_date: day.nullable().optional(), done: z.boolean().optional(), completed_at: ts.nullable().optional(), position: int().optional() },
  focus_sessions: {
    session_date: day, kind: z.enum(['focus', 'short_break', 'long_break']).optional(), planned_minutes: int().min(1).max(240), actual_seconds: int().nonnegative().optional(),
    completed: z.boolean().optional(), task_id: uuid.nullable().optional(), topic_id: uuid.nullable().optional(), label: str(0, 120).optional(), started_at: ts.optional(),
  },
  notes: {
    title: str(0, 160).optional(), body: text().optional(), category: str(1, 40).optional(), tags: z.array(z.string()).optional(), pinned: z.boolean().optional(),
    goal_id: uuid.nullable().optional(), task_id: uuid.nullable().optional(),
  },
  savings_goals: { name: str(1, 80), target_paise: z.number().int().positive(), saved_paise: paise().optional(), target_date: day.nullable().optional() },
  reminders: {
    kind: z.enum(REMINDER_KINDS).optional(), title: str(1, 160), remind_date: day, remind_time: time.optional(),
    repeat: z.enum(REMINDER_REPEATS).optional(), active: z.boolean().optional(), last_fired_on: day.nullable().optional(), anchor_day: z.number().int().min(1).max(31).nullable().optional(),
    priority: z.enum(NOTIFICATION_PRIORITIES).optional(), body: str(0, 500).optional(),
  },
  device_push_tokens: { token: z.string().regex(/^(Expo|Exponent)PushToken\[[^\]]+\]$/), platform: z.enum(['ios', 'android']), device_name: str(0, 80).optional(), last_seen_at: ts.optional() },
  notifications: {
    kind: z.enum([...REMINDER_KINDS, 'system', 'event', 'job', 'goal', 'health']).optional(), title: str(1, 200), body: text().optional(), link: text().optional(),
    dedupe_key: text().nullable().optional(), read_at: ts.nullable().optional(), priority: z.enum(NOTIFICATION_PRIORITIES).optional(),
    due_at: ts.nullable().optional(), snoozed_until: ts.nullable().optional(), dismissed_at: ts.nullable().optional(),
  },
  calendar_events: {
    title: str(1, 200), description: str(0, 4000).optional(), location: str(0, 200).optional(), category: z.enum(CALENDAR_CATEGORIES).optional(),
    category_label: str(0, 40).optional(), priority: z.enum(PRIORITY_VALUES).optional(), color: hex.nullable().optional(), all_day: z.boolean().optional(),
    starts_at: ts, ends_at: ts, timezone: str(1, 64).optional(), rrule: rruleSchema.nullable().optional(), alert_minutes: alerts.optional(),
    goal_id: uuid.nullable().optional(), topic_id: uuid.nullable().optional(), application_id: uuid.nullable().optional(), routine_id: uuid.nullable().optional(),
    external_provider: z.literal('google_calendar').nullable().optional(), external_id: z.string().max(1024).nullable().optional(), external_hash: z.string().max(64).nullable().optional(),
  },
  calendar_event_exceptions: {
    event_id: uuid, occurrence_date: day, status: z.enum(['modified', 'cancelled']).optional(),
    title: str(1, 200).nullable().optional(), description: str(0, 4000).nullable().optional(), location: str(0, 200).nullable().optional(),
    category: z.enum(CALENDAR_CATEGORIES).nullable().optional(), priority: z.enum(PRIORITY_VALUES).nullable().optional(), color: hex.nullable().optional(),
    all_day: z.boolean().nullable().optional(), starts_at: ts.nullable().optional(), ends_at: ts.nullable().optional(), alert_minutes: alerts.nullable().optional(),
  },
  task_reschedules: {
    task_id: uuid, title: str(0, 200).optional(), action: z.enum(['rescheduled', 'dismissed']), source: z.enum(['recovery', 'rebalance', 'manual']).optional(),
    from_date: day, from_start: time.nullable().optional(), from_end: time.nullable().optional(),
    to_date: day.nullable().optional(), to_start: time.nullable().optional(), to_end: time.nullable().optional(),
    reason: str(0, 500).optional(), batch_id: uuid.nullable().optional(), dedupe_key: str(1, 200).nullable().optional(),
    hide_until: day.nullable().optional(), undone_at: ts.nullable().optional(),
  },
  automation_workflows: {
    name: str(1, 120), description: str(0, 500).optional(), enabled: z.boolean().optional(), trigger_kind: str(0, 40).optional(),
    graph: json(z.object({ nodes: z.array(z.any()).max(30), edges: z.array(z.any()).max(90) })).optional(), template_key: str(0, 60).nullable().optional(),
    max_runs_per_day: int().min(1).max(200).optional(), activated_at: ts.nullable().optional(),
    timezone: str(1, 64).nullable().optional(), notify_on: z.enum(['always', 'failure', 'never']).optional(),
  },
  automation_executions: {
    workflow_id: uuid.nullable().optional(), workflow_name: str(0, 120).optional(), trigger_kind: str(0, 40).optional(), trigger_info: json(z.record(z.string(), z.any())).optional(),
    status: z.enum(['pending', 'running', 'completed', 'failed', 'skipped']).optional(), attempt: int().min(1).max(10).optional(), steps: json(z.array(z.any())).optional(),
    reason: str(0, 500).optional(), error: str(0, 1000).optional(), retryable: z.boolean().optional(), dedupe_key: str(1, 300).nullable().optional(),
    started_at: ts.nullable().optional(), finished_at: ts.nullable().optional(), source: z.enum(['app', 'server']).optional(),
  },
  time_categories: { name: str(1, 40), color: hex.optional(), productive: z.boolean().optional(), archived: z.boolean().optional() },
  time_entries: {
    category: z.string().regex(/^[a-z][a-z_]{0,29}$/).optional(), custom_category_id: uuid.nullable().optional(), start_at: ts, end_at: ts.nullable().optional(),
    note: str(0, 500).optional(), source: z.enum(['manual', 'timer']).optional(),
  },
} satisfies Record<string, z.ZodRawShape>

export type TableName = keyof typeof insertShapes
export const TABLE_NAMES = Object.keys(insertShapes) as TableName[]

/** Server-managed columns per table (everything else in a Row is a writable column). */
const SYSTEM: Record<string, z.ZodRawShape> = {
  profiles: { id: uuid, created_at: ts, updated_at: ts },
  application_history: { id: uuid, user_id: uuid },
  exercise_logs: { id: uuid, user_id: uuid, created_at: ts },
}
const DEFAULT_SYSTEM: z.ZodRawShape = { id: uuid, user_id: uuid, created_at: ts, updated_at: ts }

type Shapes = typeof insertShapes
type Insert<T extends TableName> = z.ZodObject<Shapes[T]>
type S = z.ZodString
type SysShape<T extends TableName> = T extends 'profiles' ? { id: S; created_at: S; updated_at: S }
  : T extends 'application_history' ? { id: S; user_id: S }
  : T extends 'exercise_logs' ? { id: S; user_id: S; created_at: S }
  : { id: S; user_id: S; created_at: S; updated_at: S }
type Row<T extends TableName> = z.ZodObject<ReturnType<Insert<T>['required']>['shape'] & SysShape<T>>

/** What a client may send when creating/updating a row (user_id and timestamps are set by the server). */
export const insertSchemas = Object.fromEntries(TABLE_NAMES.map((t) => [t, z.object(insertShapes[t]).strict()])) as { [T in TableName]: Insert<T> }

/** A row as returned by Supabase. */
export const rowSchemas = Object.fromEntries(
  TABLE_NAMES.map((t) => [t, z.object(insertShapes[t]).required().extend(SYSTEM[t] ?? DEFAULT_SYSTEM)]),
) as unknown as { [T in TableName]: Row<T> }

/** Partial update payload (every writable column optional). */
export const updateSchemas = Object.fromEntries(TABLE_NAMES.map((t) => [t, z.object(insertShapes[t]).partial().strict()])) as unknown as { [T in TableName]: ReturnType<Insert<T>['partial']> }

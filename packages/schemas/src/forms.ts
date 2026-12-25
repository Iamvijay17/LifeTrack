import { z } from 'zod'
import { dateStrInTz, isValidDay, lpaToPaise, paiseToInput, paiseToLpa, parseMoney, parseTags, sleepDetailsToForm, sleepDetailsToPayload, sleepMinutesPatch, sleepMinutes, SLEEP_NUMBER_FIELDS, timeStrInTz, zonedToIso } from '@lifetrack/utils'
import { MEAL_TYPES, NOTIFICATION_PRIORITIES, PRIORITY_VALUES, RECURRING_FREQUENCIES, REMINDER_REPEATS, SET_TYPE_VALUES, TASK_CATEGORIES, TASK_RECURRENCES } from './tables'

// Form-level validation + payload mapping shared by web and mobile. Forms hold strings ('' = empty);
// *ToPayload converts them to the exact shape the database accepts (validated in tests against insertSchemas).

const day = z.string().refine((v) => v === '' || isValidDay(v), 'Enter a valid date')

// ------------------------------------------------------------------- tasks
export const taskFormSchema = z.object({
  title: z.string().trim().min(1, 'Give the task a title').max(200, 'Keep it under 200 characters'),
  notes: z.string().max(2000),
  category: z.enum(TASK_CATEGORIES),
  priority: z.enum(PRIORITY_VALUES),
  due_date: day,
  recurrence: z.enum(TASK_RECURRENCES),
  recurrence_until: day,
}).superRefine((v, ctx) => {
  if (v.recurrence !== 'none' && !v.due_date) ctx.addIssue({ code: 'custom', path: ['due_date'], message: 'Repeating tasks need a due date' })
  if (v.recurrence_until && v.due_date && v.recurrence_until < v.due_date) ctx.addIssue({ code: 'custom', path: ['recurrence_until'], message: 'End date must be after the due date' })
})
export type TaskForm = z.infer<typeof taskFormSchema>

export const blankTask = (defaultDate = ''): TaskForm => ({ title: '', notes: '', category: 'Personal', priority: 'medium', due_date: defaultDate, recurrence: 'none', recurrence_until: '' })
export const taskToForm = (t: { title: string; notes?: string | null; category: TaskForm['category']; priority: TaskForm['priority']; due_date?: string | null; recurrence: TaskForm['recurrence']; recurrence_until?: string | null }): TaskForm =>
  ({ title: t.title, notes: t.notes ?? '', category: t.category, priority: t.priority, due_date: t.due_date ?? '', recurrence: t.recurrence, recurrence_until: t.recurrence_until ?? '' })
export const taskFormToPayload = (v: TaskForm) =>
  ({ ...v, due_date: v.due_date || null, recurrence_until: v.recurrence === 'none' ? null : v.recurrence_until || null })

// ------------------------------------------------------------------ habits
export const habitFormSchema = z.object({
  name: z.string().trim().min(1, 'Name your habit').max(80),
  description: z.string().max(300),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  frequency: z.enum(['daily', 'weekly', 'custom']),
  days_of_week: z.array(z.number()),
  weekly_target: z.coerce.number().int().min(1, 'At least 1').max(7, 'At most 7'),
  start_date: z.string().refine(isValidDay, 'Pick a start date'),
}).refine((v) => v.frequency !== 'custom' || v.days_of_week.length > 0, { path: ['days_of_week'], message: 'Pick at least one day' })
export type HabitForm = z.input<typeof habitFormSchema>

export const blankHabit = (today: string, color: string): HabitForm => ({ name: '', description: '', color, frequency: 'daily', days_of_week: [], weekly_target: 3, start_date: today })
export const habitToForm = (h: { name: string; description?: string | null; color: string; frequency: HabitForm['frequency']; days_of_week?: number[] | null; weekly_target: number; start_date: string }): HabitForm =>
  ({ name: h.name, description: h.description ?? '', color: h.color, frequency: h.frequency, days_of_week: h.days_of_week ?? [], weekly_target: h.weekly_target, start_date: h.start_date })

// ----------------------------------------------------------- study sessions
/** Manual study entry. `today` is injected so "no future dates" is evaluated in the user's timezone. */
export const sessionFormSchema = (today: string) => z.object({
  target: z.string(),
  session_date: z.string().refine(isValidDay, 'Pick a date').refine((v) => v <= today, "You can't log study time in the future"),
  minutes: z.coerce.number({ error: 'Enter minutes' }).min(0).max(1440, 'Max 24h per entry'),
  problems_solved: z.coerce.number().int().min(0),
  notes: z.string().max(1000),
}).refine((v) => v.minutes > 0 || v.problems_solved > 0, { path: ['minutes'], message: 'Enter minutes studied or problems solved' })
export type SessionForm = z.input<ReturnType<typeof sessionFormSchema>>

export const blankSession = (today: string): SessionForm => ({ target: '', session_date: today, minutes: '' as unknown as number, problems_solved: 0, notes: '' })
export const sessionToForm = (s: { goal_id?: string | null; topic_id?: string | null; session_date: string; duration_seconds?: number | null; problems_solved: number; notes?: string | null }): SessionForm =>
  ({ target: s.goal_id ? `g:${s.goal_id}` : s.topic_id ? `t:${s.topic_id}` : '', session_date: s.session_date, minutes: Math.round((s.duration_seconds ?? 0) / 60), problems_solved: s.problems_solved, notes: s.notes ?? '' })
/** `target` = { goal_id, topic_id } resolved by core's parseStudyTarget. New sessions get started/ended timestamps. */
export const sessionFormToPayload = (v: { session_date: string; minutes: number; problems_solved: number; notes: string }, target: { goal_id: string | null; topic_id: string | null }, existing: boolean, nowIso = new Date().toISOString()) => {
  const row = { ...target, session_date: v.session_date, duration_seconds: Math.round(v.minutes * 60), problems_solved: v.problems_solved, notes: v.notes, status: 'completed' as const }
  return existing ? row : { ...row, source: 'manual' as const, started_at: nowIso, ended_at: nowIso }
}

// ------------------------------------------------------------ learning goals
export const learningGoalFormSchema = z.object({
  title: z.string().trim().min(1, 'Name the goal').max(120),
  topic_id: z.string(),
  target_hours: z.coerce.number({ error: 'Enter hours' }).min(0).max(5000),
  due_date: day,
  status: z.enum(['active', 'completed', 'archived']),
  notes: z.string().max(1000),
})
export type LearningGoalForm = z.input<typeof learningGoalFormSchema>
export const blankLearningGoal = (): LearningGoalForm => ({ title: '', topic_id: '', target_hours: 20, due_date: '', status: 'active', notes: '' })
export const learningGoalToForm = (g: { title: string; topic_id?: string | null; target_minutes: number; due_date?: string | null; status: LearningGoalForm['status']; notes?: string | null }): LearningGoalForm =>
  ({ title: g.title, topic_id: g.topic_id ?? '', target_hours: g.target_minutes / 60, due_date: g.due_date ?? '', status: g.status, notes: g.notes ?? '' })
export const learningGoalToPayload = (v: z.output<typeof learningGoalFormSchema>, topics: { id: string; group_name: string }[]) => {
  const topic = topics.find((t) => t.id === v.topic_id)
  return { title: v.title, topic_id: v.topic_id || null, category: topic?.group_name ?? 'Learning', target_minutes: Math.round(v.target_hours * 60), due_date: v.due_date || null, status: v.status, notes: v.notes }
}

// --------------------------------------------------------------------- topics
export const topicFormSchema = z.object({
  group_name: z.string().trim().min(1, 'Pick a category'),
  name: z.string().trim().min(1, 'Name the topic').max(80),
  notes: z.string().max(5000),
  revision_dates: z.string(),
})
export type TopicForm = z.input<typeof topicFormSchema>
export const blankTopic = (group: string): TopicForm => ({ group_name: group, name: '', notes: '', revision_dates: '' })
export const topicToForm = (t: { group_name: string; name: string; notes?: string | null; revision_dates?: string[] | null }): TopicForm =>
  ({ group_name: t.group_name, name: t.name, notes: t.notes ?? '', revision_dates: (t.revision_dates ?? []).join(', ') })
export const topicToPayload = (v: z.output<typeof topicFormSchema>, revisionDates: string[]) => ({ group_name: v.group_name, name: v.name, notes: v.notes, revision_dates: revisionDates })

// ---------------------------------------------------------------------- goals
export const GOAL_CATEGORIES = ['Learning', 'Career', 'Fitness', 'Health', 'Finance', 'Personal'] as const
export const GOAL_PERIODS = ['daily', 'weekly', 'monthly', 'yearly'] as const
export const goalFormSchema = z.object({
  title: z.string().trim().min(1, 'Name the goal').max(120, 'Keep it under 120 characters'),
  notes: z.string().max(2000),
  category: z.string().min(1),
  period: z.enum(GOAL_PERIODS),
  start_date: day,
  due_date: day,
  target_hours: z.coerce.number({ error: 'Enter hours' }).min(0).max(5000),
  manual_progress: z.coerce.number({ error: 'Enter 0–100' }).int().min(0).max(100),
}).refine((v) => !v.start_date || !v.due_date || v.due_date >= v.start_date, { path: ['due_date'], message: 'Target date must be on or after the start date' })
export type GoalForm = z.input<typeof goalFormSchema>
export const blankGoal = (today = '', period: GoalForm['period'] = 'monthly'): GoalForm => ({ title: '', notes: '', category: 'Personal', period, start_date: today, due_date: '', target_hours: 0, manual_progress: 0 })
export const goalToForm = (g: { title: string; notes?: string | null; category: string; period: GoalForm['period']; start_date?: string | null; due_date?: string | null; target_minutes?: number | null; manual_progress?: number | null }): GoalForm =>
  ({ title: g.title, notes: g.notes ?? '', category: g.category, period: g.period, start_date: g.start_date ?? '', due_date: g.due_date ?? '', target_hours: (g.target_minutes ?? 0) / 60, manual_progress: g.manual_progress ?? 0 })
export const goalToPayload = (v: z.output<typeof goalFormSchema>) =>
  ({ title: v.title.trim(), notes: v.notes, category: v.category, period: v.period, start_date: v.start_date || null, due_date: v.due_date || null, target_minutes: Math.round(v.target_hours * 60), manual_progress: v.manual_progress })

export const milestoneFormSchema = z.object({
  title: z.string().trim().min(1, 'Name the milestone first.').max(160),
  due_date: z.string().refine((v) => v === '' || isValidDay(v), 'Enter a valid date.'),
})

// ------------------------------------------------------------------- health
const hhmm = z.string().refine((v) => v === '' || /^\d{2}:\d{2}$/.test(v), 'Use HH:MM')
/** A number typed as text in [min, max] ('' allowed); `int` also asks for a whole number, for integer columns (the database refuses 12.5). */
const numRange = (min: number, max: number, label: string, { int = false } = {}) =>
  z.string().refine((v) => v === '' || (Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max), `${label}: ${min}–${max}`)
    .refine((v) => !int || v === '' || Number.isInteger(Number(v)), `${label}: use a whole number`)
export const healthFormSchema = z.object({
  bedtime: hhmm, wake_time: hhmm, water_ml: numRange(0, 20000, 'Water', { int: true }), steps: numRange(0, 200000, 'Steps', { int: true }),
  energy_level: z.string(), weight_kg: numRange(20, 500, 'Weight'), notes: z.string().max(1000),
  sleep_quality: z.string(), refreshed: z.string(), sleep_latency_minutes: z.string(), awakenings: z.string(), awake_minutes: z.string(),
  sleep_disturbances: z.array(z.string()).max(10), sleep_environment: z.string().max(200, 'Keep it under 200 characters'),
}).superRefine((v, ctx) => {
  for (const f of SLEEP_NUMBER_FIELDS) {
    const r = numRange(f.min, f.max, f.label, { int: true }).safeParse(v[f.key])
    if (!r.success) ctx.addIssue({ code: 'custom', path: [f.key], message: r.error.issues[0].message })
  }
  if (!!v.bedtime !== !!v.wake_time) ctx.addIssue({ code: 'custom', path: [v.bedtime ? 'wake_time' : 'bedtime'], message: 'Enter both bedtime and wake-up time' })
  if (v.bedtime && v.wake_time && sleepMinutes(v.bedtime, v.wake_time) == null) ctx.addIssue({ code: 'custom', path: ['wake_time'], message: 'Bedtime and wake-up time can’t be identical' })
})
export type HealthForm = z.infer<typeof healthFormSchema>
export const healthToForm = (h?: { bedtime?: string | null; wake_time?: string | null; water_ml?: number | null; steps?: number | null; energy_level?: number | null; weight_kg?: number | string | null; notes?: string | null } & Record<string, unknown> | null): HealthForm =>
  ({ bedtime: h?.bedtime?.slice(0, 5) ?? '', wake_time: h?.wake_time?.slice(0, 5) ?? '', water_ml: h ? String(h.water_ml ?? 0) : '', steps: h ? String(h.steps ?? 0) : '', energy_level: h?.energy_level ? String(h.energy_level) : '', weight_kg: h?.weight_kg != null ? String(h.weight_kg) : '', notes: h?.notes ?? '', ...sleepDetailsToForm(h) })
/** `stored` is the day's saved log (if any): see sleepDetailsToPayload. */
export const healthFormToPayload = (v: HealthForm, stored?: Record<string, unknown> | null) => {
  const n = (s: string) => (s === '' ? null : Number(s))
  return {
    bedtime: v.bedtime || null, wake_time: v.wake_time || null, ...sleepMinutesPatch(v, stored, v.bedtime ? sleepMinutes(v.bedtime, v.wake_time) : null),
    water_ml: n(v.water_ml) ?? 0, steps: n(v.steps) ?? 0, energy_level: n(v.energy_level), weight_kg: n(v.weight_kg), notes: v.notes,
    ...sleepDetailsToPayload(v, stored),
  }
}

// -------------------------------------------------------------------- notes
export const noteFormSchema = z.object({
  title: z.string().trim().max(160, 'Keep the title under 160 characters'),
  body: z.string().max(20000, 'Notes can be up to 20,000 characters'),
  category: z.string().trim().min(1, 'Pick a category').max(40),
  tags: z.string().max(200),
  pinned: z.boolean(),
  goal_id: z.string(),
  task_id: z.string(),
}).refine((v) => v.title || v.body.trim(), { path: ['body'], message: 'Write a title or some content' })
export type NoteForm = z.infer<typeof noteFormSchema>
export const blankNote = (): NoteForm => ({ title: '', body: '', category: 'General', tags: '', pinned: false, goal_id: '', task_id: '' })
export const noteToForm = (n: { title: string; body: string; category: string; tags?: string[] | null; pinned: boolean; goal_id?: string | null; task_id?: string | null }): NoteForm =>
  ({ title: n.title, body: n.body, category: n.category, tags: (n.tags ?? []).join(', '), pinned: n.pinned, goal_id: n.goal_id ?? '', task_id: n.task_id ?? '' })
export const noteToPayload = (v: NoteForm) =>
  ({ title: v.title.trim(), body: v.body, category: v.category.trim(), tags: parseTags(v.tags), pinned: v.pinned, goal_id: v.goal_id || null, task_id: v.task_id || null })

export const journalFormSchema = z.object({
  mood: z.number().int().min(1).max(5).nullable(),
  content: z.string().max(20000),
  wins: z.string().max(5000),
})

// ------------------------------------------------------------------ finance
export const TX_TYPES = ['expense', 'income', 'savings'] as const
export const TX_PAYMENT_METHODS = ['Cash', 'UPI', 'Credit card', 'Debit card', 'Bank transfer', 'Other'] as const
export const transactionFormSchema = z.object({
  type: z.enum(TX_TYPES),
  amount: z.string().trim().refine((v) => { const p = parseMoney(v); return p !== null && p > 0 }, 'Enter an amount greater than 0 (max 2 decimals)'),
  category: z.string().min(1, 'Choose a category'),
  txn_date: z.string().refine(isValidDay, 'Pick a date'),
  payment_method: z.enum(TX_PAYMENT_METHODS),
  note: z.string().max(300),
})
export type TransactionForm = z.infer<typeof transactionFormSchema>
export const blankTransaction = (type: TransactionForm['type'], firstCategory: string, today: string): TransactionForm => ({ type, amount: '', category: firstCategory, txn_date: today, payment_method: 'UPI', note: '' })
export const transactionToForm = (t: { type: TransactionForm['type']; amount_paise: number; category: string; txn_date: string; payment_method?: string | null; note?: string | null }): TransactionForm =>
  ({ type: t.type, amount: paiseToInput(t.amount_paise), category: t.category, txn_date: t.txn_date, payment_method: (t.payment_method ?? 'Other') as TransactionForm['payment_method'], note: t.note ?? '' })
export const transactionToPayload = (v: TransactionForm) =>
  ({ type: v.type, amount_paise: parseMoney(v.amount) as number, category: v.category, txn_date: v.txn_date, payment_method: v.payment_method, note: v.note })

export const recurringRuleFormSchema = z.object({
  type: z.enum(TX_TYPES),
  amount: z.string().trim().refine((v) => { const p = parseMoney(v); return p !== null && p > 0 }, 'Enter an amount greater than 0 (max 2 decimals)'),
  category: z.string().min(1, 'Choose a category'),
  payment_method: z.enum(TX_PAYMENT_METHODS),
  note: z.string().max(300),
  frequency: z.enum(RECURRING_FREQUENCIES),
  next_date: z.string().refine(isValidDay, 'Pick a date'),
  end_date: z.string().refine((v) => v === '' || isValidDay(v), 'Enter a valid date'),
}).refine((v) => v.end_date === '' || v.end_date >= v.next_date, { path: ['end_date'], message: 'The end date must not be before the next date' })
export type RecurringRuleForm = z.infer<typeof recurringRuleFormSchema>
export const blankRecurringRule = (firstCategory: string, today: string): RecurringRuleForm => ({ type: 'expense', amount: '', category: firstCategory, payment_method: 'UPI', note: '', frequency: 'monthly', next_date: today, end_date: '' })
type RecurringRuleRow = { type: RecurringRuleForm['type']; amount_paise: number; category: string; payment_method: string; note: string; frequency: RecurringRuleForm['frequency']; anchor_day: number; next_date: string; end_date?: string | null }
export const recurringRuleToForm = (r: RecurringRuleRow): RecurringRuleForm =>
  ({ type: r.type, amount: paiseToInput(r.amount_paise), category: r.category, payment_method: r.payment_method as RecurringRuleForm['payment_method'], note: r.note, frequency: r.frequency, next_date: r.next_date, end_date: r.end_date ?? '' })
/** `existing` keeps the intended day while the schedule is untouched: a rule on the 31st sitting on Nov 30 must not become a rule on the 30th because its note was edited. */
export const recurringRuleToPayload = (v: RecurringRuleForm, existing?: RecurringRuleRow | null) => ({
  type: v.type, amount_paise: parseMoney(v.amount) as number, category: v.category, payment_method: v.payment_method, note: v.note, frequency: v.frequency, next_date: v.next_date, end_date: v.end_date || null,
  anchor_day: existing && existing.next_date === v.next_date && existing.frequency === v.frequency ? existing.anchor_day : Number(v.next_date.slice(8)),
})

const money = (label: string, min = 1) => z.string().trim().refine((v) => { const p = parseMoney(v); return p !== null && p >= min }, `Enter a valid ${label}`)
export const savingsGoalFormSchema = z.object({
  name: z.string().trim().min(1, 'Name the goal').max(80, 'Keep it under 80 characters'),
  target: money('target amount (more than 0)'),
  saved: z.string().trim().refine((v) => v === '' || parseMoney(v) !== null, 'Enter a valid amount'),
  target_date: z.string().refine((v) => v === '' || isValidDay(v), 'Enter a valid date'),
})
export type SavingsGoalForm = z.infer<typeof savingsGoalFormSchema>
export const blankSavingsGoal = (): SavingsGoalForm => ({ name: '', target: '', saved: '', target_date: '' })
export const savingsGoalToForm = (g: { name: string; target_paise: number; saved_paise: number; target_date?: string | null }): SavingsGoalForm =>
  ({ name: g.name, target: paiseToInput(g.target_paise), saved: paiseToInput(g.saved_paise), target_date: g.target_date ?? '' })
/**
 * `initial` = the form values an edit started from. When "saved" was not changed it is left out, so editing the name or target never writes back
 * an old total over money another device added in the meantime (add_savings is atomic on the server; an absolute value would undo it).
 */
export const savingsGoalToPayload = (v: SavingsGoalForm, initial?: SavingsGoalForm | null) => {
  const saved_paise = v.saved ? (parseMoney(v.saved) as number) : 0
  const unchanged = initial != null && saved_paise === (initial.saved ? parseMoney(initial.saved) : 0)
  return { name: v.name.trim(), target_paise: parseMoney(v.target) as number, ...(unchanged ? {} : { saved_paise }), target_date: v.target_date || null }
}

/** Parse a typed money amount for the budget / add-funds inputs; returns paise or throws a friendly Error. */
export function parseAmountOrThrow(input: string, message: string, { allowZero = false } = {}): number {
  const p = parseMoney(input)
  if (p === null || (!allowZero && p <= 0)) throw new Error(message)
  return p
}

// --------------------------------------------------------------------- jobs
export const APPLICATION_STATUSES = ['interested', 'preparing', 'applied', 'assessment', 'interview', 'selected', 'offer', 'rejected', 'withdrawn'] as const
export const applicationFormSchema = z.object({
  company: z.string().trim().min(1, 'Company is required').max(120),
  job_title: z.string().trim().min(1, 'Job title is required').max(120),
  jd_url: z.string().trim().refine((v) => v === '' || /^https?:\/\/\S+$/i.test(v), 'Must start with http:// or https://'),
  location: z.string().max(120),
  salary_lpa: z.string().refine((v) => v.trim() === '' || lpaToPaise(v) !== null, 'Enter a number like 12 or 18.5'),
  applied_date: day,
  source: z.string().max(60),
  status: z.enum(APPLICATION_STATUSES),
  contact_person: z.string().max(120),
  followup_date: day,
  resume_version: z.string().max(80),
  notes: z.string().max(4000),
})
export type ApplicationForm = z.infer<typeof applicationFormSchema>
export const blankApplication = (status: ApplicationForm['status'] = 'interested', today = ''): ApplicationForm =>
  ({ company: '', job_title: '', jd_url: '', location: '', salary_lpa: '', applied_date: status === 'applied' ? today : '', source: '', status, contact_person: '', followup_date: '', resume_version: '', notes: '' })
export const applicationToForm = (a: Partial<Record<keyof ApplicationForm, string | null>> & { salary_paise?: number | null }): ApplicationForm => {
  const b = blankApplication()
  const out = Object.fromEntries((Object.keys(b) as (keyof ApplicationForm)[]).map((k) => [k, (a[k] as string | null | undefined) ?? ''])) as ApplicationForm
  return { ...out, salary_lpa: a.salary_paise != null ? String(paiseToLpa(a.salary_paise)) : '' }
}
/** Given `today`, becoming "applied" with no date fills it in, the rule of moving the card (setApplicationStatus). `was`: the status it had. */
export const applicationToPayload = (v: ApplicationForm, today?: string, was?: string) => {
  const { salary_lpa, ...rest } = v
  const appliedNow = v.status === 'applied' && was !== 'applied' ? today : null
  return { ...rest, applied_date: v.applied_date || appliedNow || null, followup_date: v.followup_date || null, salary_paise: salary_lpa.trim() ? lpaToPaise(salary_lpa) : null }
}

export const INTERVIEW_MODES = ['video', 'phone', 'onsite', 'other'] as const
export const interviewFormSchema = z.object({
  application_id: z.string().min(1, 'Choose an application'),
  round_name: z.string().trim().min(1, 'Name the round').max(80),
  date: z.string().refine(isValidDay, 'Pick a date'),
  time: z.string().regex(/^\d{2}:\d{2}$/, 'Pick a time'),
  mode: z.enum(INTERVIEW_MODES),
  link: z.string().max(500),
  status: z.enum(['scheduled', 'completed', 'cancelled']),
  notes: z.string().max(2000),
})
export type InterviewForm = z.infer<typeof interviewFormSchema>
export const blankInterview = (applicationId: string, today: string): InterviewForm => ({ application_id: applicationId, round_name: 'Technical round', date: today, time: '11:00', mode: 'video', link: '', status: 'scheduled', notes: '' })
export const interviewToForm = (e: { application_id: string; round_name: string; scheduled_at: string; mode: InterviewForm['mode']; link?: string | null; status: InterviewForm['status']; notes?: string | null }, tz: string): InterviewForm =>
  ({ application_id: e.application_id, round_name: e.round_name, date: dateStrInTz(e.scheduled_at, tz), time: timeStrInTz(e.scheduled_at, tz), mode: e.mode, link: e.link ?? '', status: e.status, notes: e.notes ?? '' })
export const interviewToPayload = (v: InterviewForm, tz: string) => {
  const { date, time, ...rest } = v
  return { ...rest, scheduled_at: zonedToIso(date, time, tz) }
}

// ------------------------------------------------------------------ fitness
const nonNeg = (max: number, label: string) => z.coerce.number({ error: `${label}: enter a number` }).min(0, `${label} can’t be negative`).max(max, `${label} is too large`)
const optNum = (max: number, label: string) => z.union([z.literal(''), nonNeg(max, label)])
/** Counts stored in integer columns (reps, sets, minutes) must be whole: the database refuses 12.5. (A refine: in optWhole's union `.int()` would only say "Invalid input".) */
const whole = (max: number, label: string) => nonNeg(max, label).refine(Number.isInteger, `${label}: use a whole number`)
const optWhole = (max: number, label: string) => z.union([z.literal(''), whole(max, label)])

export const exerciseFormSchema = z.object({ name: z.string().trim().min(1, 'Name the exercise').max(80), muscle_group: z.string(), equipment: z.string().max(60) })
export const blankExercise = () => ({ name: '', muscle_group: 'Chest', equipment: '' })

/** Exercises next to each other with the same number are one superset (see workoutSets.js in core). */
const superset = z.number().int().positive().optional()
export const routineFormSchema = z.object({
  name: z.string().trim().min(1, 'Name the routine').max(80),
  notes: z.string().max(1000),
  exercises: z.array(z.object({ name: z.string().trim().min(1, 'Exercise name'), sets: whole(20, 'Sets'), reps: whole(1000, 'Reps'), weight_kg: nonNeg(1000, 'Weight'), superset })).min(1, 'Add at least one exercise'),
})
export type RoutineForm = z.input<typeof routineFormSchema>
export const blankRoutine = (): RoutineForm => ({ name: '', notes: '', exercises: [{ name: '', sets: 3, reps: 10, weight_kg: 0 }] })

export const workoutFormSchema = z.object({
  workout_date: z.string().refine(isValidDay, 'Pick a date'),
  routine_id: z.string(),
  name: z.string().trim().min(1, 'Name the workout').max(80),
  kind: z.enum(['strength', 'cardio', 'mixed', 'other']),
  duration_minutes: optWhole(1440, 'Duration'),
  cardio_minutes: optWhole(1440, 'Cardio minutes'),
  cardio_distance_km: optNum(1000, 'Distance'),
  notes: z.string().max(2000),
  exercises: z.array(z.object({ name: z.string().trim().min(1, 'Exercise name'), superset, sets: z.array(z.object({ reps: whole(1000, 'Reps'), weight: nonNeg(1000, 'Weight'), type: z.enum(SET_TYPE_VALUES).optional() })) })),
})
export type WorkoutForm = z.input<typeof workoutFormSchema>
export const blankWorkout = (date: string): WorkoutForm => ({ workout_date: date, routine_id: '', name: 'Workout', kind: 'strength', duration_minutes: '', cardio_minutes: '', cardio_distance_km: '', notes: '', exercises: [] })
export const workoutToForm = (w: { workout_date: string; routine_id?: string | null; name: string; kind: WorkoutForm['kind']; duration_minutes?: number | null; cardio_minutes?: number | null; cardio_distance_km?: number | null; notes?: string | null }, exercises: WorkoutForm['exercises']): WorkoutForm =>
  ({ workout_date: w.workout_date, routine_id: w.routine_id ?? '', name: w.name, kind: w.kind, duration_minutes: w.duration_minutes ?? '', cardio_minutes: w.cardio_minutes ?? '', cardio_distance_km: w.cardio_distance_km ?? '', notes: w.notes ?? '', exercises })
/** The workouts row (set rows are built by core's workoutRows). */
export const workoutFormToPayload = (v: z.output<typeof workoutFormSchema>) => {
  const n = (x: number | '') => (x === '' ? null : Number(x))
  return { workout_date: v.workout_date, routine_id: v.routine_id || null, name: v.name, kind: v.kind, status: 'completed' as const, duration_minutes: n(v.duration_minutes), cardio_minutes: n(v.cardio_minutes), cardio_distance_km: n(v.cardio_distance_km), notes: v.notes }
}

export const measurementFormSchema = (() => {
  const o = optNum
  return z.object({ measured_on: z.string().refine(isValidDay, 'Pick a date'), weight_kg: z.union([z.literal(''), z.coerce.number().min(20).max(500)]), chest_cm: o(300, 'Chest'), waist_cm: o(300, 'Waist'), hips_cm: o(300, 'Hips'), arm_cm: o(150, 'Arm'), thigh_cm: o(200, 'Thigh'), body_fat_pct: o(80, 'Body fat'), notes: z.string().max(500) })
})()
export type MeasurementForm = z.input<typeof measurementFormSchema>
export const blankMeasurement = (today: string): MeasurementForm => ({ measured_on: today, weight_kg: '', chest_cm: '', waist_cm: '', hips_cm: '', arm_cm: '', thigh_cm: '', body_fat_pct: '', notes: '' })
/**
 * Splits one form into the body_measurements row (or null if no tape measurements) and the weight to log in health_logs (or null). Throws if empty.
 * The row is upserted on (user, day), so it holds only the filled-in fields: a later entry the same day adds to the earlier one instead of blanking it.
 */
export function measurementFormToPayloads(v: z.output<typeof measurementFormSchema>) {
  const { weight_kg, measured_on, notes, ...rest } = v
  const tape = Object.fromEntries(Object.entries(rest).filter(([, x]) => x !== '').map(([k, x]) => [k, Number(x)]))
  const hasTape = Object.keys(tape).length > 0
  if (!hasTape && weight_kg === '') throw new Error('Enter at least one measurement.')
  return { body: hasTape ? { measured_on, ...(notes ? { notes } : {}), ...tape } : null, weight: weight_kg === '' ? null : Number(weight_kg), date: measured_on }
}

// ----------------------------------------------------------------- settings
const validTz = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true } catch { return false } }
export const CURRENCY_CODES = ['INR', 'USD', 'EUR'] as const
export const preferencesFormSchema = z.object({
  timezone: z.string().refine(validTz, 'Unknown timezone'),
  currency: z.enum(CURRENCY_CODES),
  week_starts_on: z.coerce.number().refine((n) => n === 0 || n === 1),
  daily_study_target_minutes: z.coerce.number({ error: 'Enter minutes' }).int().min(0).max(1440, 'Max 1440'),
  monthly_budget: z.string().refine((v) => v.trim() === '' || parseMoney(v) !== null, 'Enter an amount like 30000'),
  water_goal_ml: z.coerce.number().int().min(0).max(20000),
  steps_goal: z.coerce.number().int().min(0).max(200000),
})
export type PreferencesForm = z.input<typeof preferencesFormSchema>
export const preferencesToForm = (s: { timezone: string; currency: string; week_starts_on: number; daily_study_target_minutes: number; monthly_budget_paise: number; water_goal_ml: number; steps_goal: number }): PreferencesForm =>
  ({ timezone: s.timezone, currency: s.currency as PreferencesForm['currency'], week_starts_on: String(s.week_starts_on) as unknown as number, daily_study_target_minutes: s.daily_study_target_minutes, monthly_budget: s.monthly_budget_paise ? paiseToInput(s.monthly_budget_paise) : '', water_goal_ml: s.water_goal_ml, steps_goal: s.steps_goal })
export const preferencesToPayload = (v: z.output<typeof preferencesFormSchema>) => {
  const { monthly_budget, ...rest } = v
  return { ...rest, monthly_budget_paise: monthly_budget.trim() ? (parseMoney(monthly_budget) as number) : 0 }
}

export const focusPrefsFormSchema = z.object({
  short_break: z.coerce.number().int('Short break: 1–60 minutes.').min(1, 'Short break: 1–60 minutes.').max(60, 'Short break: 1–60 minutes.'),
  long_break: z.coerce.number().int('Long break: 1–120 minutes.').min(1, 'Long break: 1–120 minutes.').max(120, 'Long break: 1–120 minutes.'),
  long_every: z.coerce.number().int('Long break every: 2–10 sessions.').min(2, 'Long break every: 2–10 sessions.').max(10, 'Long break every: 2–10 sessions.'),
})

export const displayNameSchema = z.string().trim().min(1, 'Enter a name up to 80 characters.').max(80, 'Enter a name up to 80 characters.')
export const passwordChangeSchema = z.object({ a: z.string().min(8, 'Use at least 8 characters.'), b: z.string() }).refine((v) => v.a === v.b, { path: ['b'], message: 'Passwords do not match.' })
/** The word a user must type to confirm permanent account deletion. */
export const DELETE_CONFIRM_WORD = 'DELETE'

// ---------------------------------------------------------------- reminders
export const REMINDER_KIND_VALUES = ['task', 'study', 'workout', 'habit', 'bill', 'custom'] as const
export const REMINDER_REPEAT_VALUES = REMINDER_REPEATS
export const REMINDER_PRIORITY_VALUES = NOTIFICATION_PRIORITIES
export const reminderFormSchema = z.object({
  kind: z.enum(REMINDER_KIND_VALUES),
  title: z.string().trim().min(1, 'What should we remind you about?').max(160, 'Keep it under 160 characters'),
  remind_date: z.string().refine(isValidDay, 'Pick a date'),
  remind_time: z.string().regex(/^\d{2}:\d{2}$/, 'Pick a time'),
  repeat: z.enum(REMINDER_REPEAT_VALUES),
  priority: z.enum(REMINDER_PRIORITY_VALUES),
  body: z.string().trim().max(500, 'Keep the note under 500 characters'),
})
export type ReminderForm = z.infer<typeof reminderFormSchema>
export const blankReminder = (today: string): ReminderForm => ({ kind: 'custom', title: '', remind_date: today, remind_time: '09:00', repeat: 'none', priority: 'normal', body: '' })
export const reminderToForm = (r: { kind: ReminderForm['kind']; title: string; remind_date: string; remind_time: string; repeat: ReminderForm['repeat']; priority?: ReminderForm['priority']; body?: string }): ReminderForm =>
  ({ kind: r.kind, title: r.title, remind_date: r.remind_date, remind_time: r.remind_time.slice(0, 5), repeat: r.repeat, priority: r.priority ?? 'normal', body: r.body ?? '' })
/** Saving (new or edited) re-arms the reminder: active again and not yet fired. */
export const reminderToPayload = (v: ReminderForm) => ({ ...v, title: v.title.trim(), body: v.body.trim(), active: true, last_fired_on: null })

// ---------------------------------------------------------------- nutrition
// Forms hold strings. A food entry is edited as PER-SERVING nutrition times a quantity; the stored row holds the totals (quantity applied),
// so changing a food later never rewrites what was eaten. The rounding matches core/nutrition.js scaleNutrition (tests keep them equal).
const NUTRIENT_KEYS = ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g'] as const
type NutrientKey = (typeof NUTRIENT_KEYS)[number]
const round1 = (v: number) => Math.round(v * 10 + Math.sign(v) * 1e-9) / 10
const nutrientField = (label: string, max: number) =>
  z.string().trim().refine((v) => v === '' || (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) <= max), `${label}: 0–${max}`)
/** The most a whole entry may hold (food_logs checks), with the words for the error. */
const TOTAL_MAX: Record<NutrientKey, [number, string]> = { kcal: [20000, 'kcal'], protein_g: [2000, 'g of protein'], carbs_g: [4000, 'g of carbs'], fat_g: [2000, 'g of fat'], fiber_g: [1000, 'g of fibre'] }
const positiveQuantity = z.string().trim().refine((v) => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0 && Number(v) <= 1000, 'Quantity: more than 0, up to 1000')

export const foodLogFormSchema = z.object({
  name: z.string().trim().min(1, 'Name the food').max(120, 'Keep it under 120 characters'),
  category: z.string().trim().min(1, 'Choose a category').max(40),
  meal_type: z.enum(MEAL_TYPES),
  log_date: z.string().refine(isValidDay, 'Pick a date'),
  log_time: hhmm,
  quantity: positiveQuantity,
  serving_label: z.string().trim().min(1, 'Describe one serving, e.g. 1 katori').max(60),
  kcal: nutrientField('Calories', 5000), protein_g: nutrientField('Protein', 500), carbs_g: nutrientField('Carbs', 1000),
  fat_g: nutrientField('Fat', 500), fiber_g: nutrientField('Fibre', 200),
  notes: z.string().max(300, 'Keep notes under 300 characters'),
  food_id: z.string(), base_key: z.string(), variant: z.string().max(60),
}).superRefine((v, ctx) => {
  if (v.kcal === '') ctx.addIssue({ code: 'custom', path: ['kcal'], message: 'Enter the calories (0 if none)' })
  if (!/^\d+(\.\d{1,2})?$/.test(v.quantity)) return
  // The stored row holds totals (per serving × quantity), and the database caps each total (food_logs checks in 0009_nutrition.sql).
  const totals = foodLogFormTotals(v)
  const over = NUTRIENT_KEYS.find((k) => totals[k] > TOTAL_MAX[k][0])
  if (over) ctx.addIssue({ code: 'custom', path: ['quantity'], message: `That is more than ${TOTAL_MAX[over][0].toLocaleString('en-US')} ${TOTAL_MAX[over][1]} in total` })
})
export type FoodLogForm = z.infer<typeof foodLogFormSchema>

type FoodDraft = { name: string; category: string; meal_type: FoodLogForm['meal_type']; log_date: string; log_time?: string; quantity: number; serving_label: string; per: Record<NutrientKey, number>; notes?: string; food_id?: string | null; base_key?: string | null; variant?: string }
const txt = (n: number) => String(Math.round(n * 100) / 100)
/** A draft (from a picked food, a duplicated entry or a stored entry) as the entry form's text values. */
export const foodLogDraftToForm = (d: FoodDraft): FoodLogForm => ({
  name: d.name, category: d.category || 'Other', meal_type: d.meal_type, log_date: d.log_date, log_time: d.log_time ?? '',
  quantity: txt(d.quantity), serving_label: d.serving_label, kcal: txt(d.per.kcal), protein_g: txt(d.per.protein_g), carbs_g: txt(d.per.carbs_g),
  fat_g: txt(d.per.fat_g), fiber_g: txt(d.per.fiber_g), notes: d.notes ?? '', food_id: d.food_id ?? '', base_key: d.base_key ?? '', variant: d.variant ?? '',
})
/** Totals for the whole quantity (what is stored and shown), from the form's per-serving values. */
export const foodLogFormTotals = (v: Pick<FoodLogForm, 'quantity' | NutrientKey>): Record<NutrientKey, number> => {
  const q = Number(v.quantity) || 0
  return Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, round1((Number(v[k]) || 0) * q)])) as Record<NutrientKey, number>
}
export const foodLogFormToPayload = (v: FoodLogForm) => ({
  log_date: v.log_date, log_time: v.log_time || null, meal_type: v.meal_type, name: v.name.trim(), category: v.category.trim(),
  food_id: v.food_id || null, base_key: v.base_key || null, variant: v.variant, quantity: Math.round(Number(v.quantity) * 100) / 100,
  serving_label: v.serving_label.trim(), ...foodLogFormTotals(v), notes: v.notes,
})

/** "2 idlis = 2" per line -> [{ label, factor }]. Returns an error message for the first line that is not in that form. */
export function parseServings(text: string): { servings: { label: string; factor: number }[]; error: string | null } {
  const servings: { label: string; factor: number }[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const at = line.lastIndexOf('=')
    const label = at < 0 ? '' : line.slice(0, at).trim()
    const factor = at < 0 ? NaN : Number(line.slice(at + 1).trim())
    if (!label || label.length > 60 || !(factor > 0 && factor <= 100)) return { servings, error: `"${line.slice(0, 40)}": write it like 2 idlis = 2 (the number is how many base servings)` }
    servings.push({ label, factor })
  }
  return { servings, error: servings.length > 12 ? 'At most 12 serving sizes' : null }
}
export const servingsToText = (servings: { label: string; factor: number }[] | null | undefined) => (servings ?? []).map((s) => `${s.label} = ${s.factor}`).join('\n')

/** Other names typed as text (commas or new lines), each at most 60 characters, at most 12. */
export function parseAliases(text: string): { aliases: string[]; error: string | null } {
  const seen = new Set<string>()
  const aliases: string[] = []
  for (const raw of String(text ?? '').split(/[,\n]/)) {
    const t = raw.trim()
    if (!t || seen.has(t.toLowerCase())) continue
    seen.add(t.toLowerCase())
    aliases.push(t)
  }
  if (aliases.some((a) => a.length > 60)) return { aliases, error: 'Each other name can be up to 60 characters' }
  if (aliases.length > 12) return { aliases, error: 'At most 12 other names' }
  return { aliases, error: null }
}

export const customFoodFormSchema = z.object({
  name: z.string().trim().min(1, 'Name the food').max(80, 'Keep it under 80 characters'),
  category: z.string().trim().min(1, 'Choose a category').max(40),
  serving_label: z.string().trim().min(1, 'Describe one serving, e.g. 1 katori (150 g)').max(60),
  serving_g: z.string().trim().refine((v) => v === '' || (Number(v) > 0 && Number(v) <= 100000), 'Weight: more than 0 g'),
  kcal: nutrientField('Calories', 5000), protein_g: nutrientField('Protein', 500), carbs_g: nutrientField('Carbs', 1000),
  fat_g: nutrientField('Fat', 500), fiber_g: nutrientField('Fibre', 200),
  servings: z.string().max(1000),
  aliases: z.string().max(800, 'Too many other names'),
  source: z.string().trim().max(80, 'Keep it under 80 characters'),
  notes: z.string().max(300),
}).superRefine((v, ctx) => {
  if (v.kcal === '') ctx.addIssue({ code: 'custom', path: ['kcal'], message: 'Enter the calories (0 if none)' })
  const names = parseAliases(v.aliases)
  if (names.error) ctx.addIssue({ code: 'custom', path: ['aliases'], message: names.error })
  const { error } = parseServings(v.servings)
  if (error) ctx.addIssue({ code: 'custom', path: ['servings'], message: error })
})
export type CustomFoodForm = z.infer<typeof customFoodFormSchema>
export const blankCustomFood = (): CustomFoodForm => ({ name: '', category: 'Other', serving_label: '1 serving', serving_g: '', kcal: '', protein_g: '', carbs_g: '', fat_g: '', fiber_g: '', servings: '', aliases: '', source: '', notes: '' })
type FoodRow = { name: string; category?: string | null; serving_label?: string | null; serving_g?: number | string | null; kcal?: number | string | null; protein_g?: number | string | null; carbs_g?: number | string | null; fat_g?: number | string | null; fiber_g?: number | string | null; servings?: { label: string; factor: number }[] | null; aliases?: string[] | null; source?: string | null; notes?: string | null }
export const customFoodToForm = (f: FoodRow): CustomFoodForm => ({
  name: f.name, category: f.category || 'Other', serving_label: f.serving_label || '1 serving', serving_g: f.serving_g != null ? String(Number(f.serving_g)) : '',
  kcal: String(Number(f.kcal ?? 0)), protein_g: String(Number(f.protein_g ?? 0)), carbs_g: String(Number(f.carbs_g ?? 0)), fat_g: String(Number(f.fat_g ?? 0)),
  fiber_g: String(Number(f.fiber_g ?? 0)), servings: servingsToText(f.servings), aliases: (f.aliases ?? []).join(', '), source: f.source ?? '', notes: f.notes ?? '',
})
export const customFoodToPayload = (v: CustomFoodForm) => ({
  name: v.name.trim(), category: v.category.trim(), serving_label: v.serving_label.trim(), serving_g: v.serving_g === '' ? null : Number(v.serving_g),
  kcal: Number(v.kcal || 0), protein_g: Number(v.protein_g || 0), carbs_g: Number(v.carbs_g || 0), fat_g: Number(v.fat_g || 0), fiber_g: Number(v.fiber_g || 0),
  servings: parseServings(v.servings).servings, aliases: parseAliases(v.aliases).aliases, source: v.source.trim(), notes: v.notes,
})

const goalField = (label: string, min: number, max: number) =>
  z.string().trim().refine((v) => v === '' || (/^\d+$/.test(v) && Number(v) >= min && Number(v) <= max), `${label}: ${min}–${max}, or leave empty for no goal`)
export const nutritionGoalsFormSchema = z.object({
  calorie_goal: goalField('Calories', 500, 10000), protein_goal_g: goalField('Protein', 1, 1000), carbs_goal_g: goalField('Carbs', 1, 2000),
  fat_goal_g: goalField('Fat', 1, 1000), fiber_goal_g: goalField('Fibre', 1, 500), water_goal_ml: goalField('Water', 250, 20000),
})
export type NutritionGoalsForm = z.infer<typeof nutritionGoalsFormSchema>
export const nutritionGoalsToForm = (g?: { calorie_goal?: number | null; protein_goal_g?: number | null; carbs_goal_g?: number | null; fat_goal_g?: number | null; fiber_goal_g?: number | null } | null, waterGoalMl?: number | null): NutritionGoalsForm => ({
  calorie_goal: g?.calorie_goal != null ? String(g.calorie_goal) : '', protein_goal_g: g?.protein_goal_g != null ? String(g.protein_goal_g) : '', carbs_goal_g: g?.carbs_goal_g != null ? String(g.carbs_goal_g) : '',
  fat_goal_g: g?.fat_goal_g != null ? String(g.fat_goal_g) : '', fiber_goal_g: g?.fiber_goal_g != null ? String(g.fiber_goal_g) : '', water_goal_ml: waterGoalMl ? String(waterGoalMl) : '',
})
/** For `saveNutritionGoals`. Empty = null = no goal. */
export const nutritionGoalsToPayload = (v: NutritionGoalsForm) => {
  const n = (s: string) => (s === '' ? null : Number(s))
  return { calorie_goal: n(v.calorie_goal), protein_goal_g: n(v.protein_goal_g), carbs_goal_g: n(v.carbs_goal_g), fat_goal_g: n(v.fat_goal_g), fiber_goal_g: n(v.fiber_goal_g), water_goal_ml: n(v.water_goal_ml) }
}

export const waterAmountSchema = z.string().trim().refine((v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 5000, 'Enter 1–5000 ml')

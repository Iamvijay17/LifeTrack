import { describe, expect, it } from 'vitest'
import { NOTIFY_ON, REPORTS, TEMPLATES, actionDef, actionSummary, chain, fromTemplate, goalLines, isValidTimeZone, optionalTablesFor, privateTablesFor, tablesFor, triggerSummary, validateWorkflow } from '../src/automation'
import { createdIds, effectCounts, evaluateCondition, factsFor, findOccurrences, nextSlot, planRun, slotTime, variablesFor } from '../src/automationEngine'
import { buildReport, fmtValue } from '../src/automationReports'

const TZ = 'Asia/Kolkata'
const at = (day, time) => Date.parse(`${day}T${time}:00+05:30`)
const wf = (spec, extra = {}) => ({ id: 'w1', name: 'R', enabled: true, activated_at: '2026-11-01T00:00:00Z', graph: chain(spec), ...extra })
// Monday 2026-12-14 08:00 IST
const ctx = (over = {}) => ({ today: '2026-12-14', tz: TZ, nowMs: at('2026-12-14', '08:01'), weekStartsOn: 1, currency: 'INR', automationIds: new Set(), ...over })
const sched = { id: 's', type: 'schedule' }
const occ = { key: 'slot', subject: sched, label: 'x', at: 0 }
const tx = (id, date, type, amount, category = 'Food') => ({ id, txn_date: date, type, amount_paise: amount, category })
const rawTables = (over = {}) => ({ habits: [], habit_logs: [], habit_pauses: [], study_sessions: [], focus_sessions: [], learning_topics: [], goals: [], milestones: [], job_applications: [], application_history: [], interview_events: [], workouts: [], exercise_logs: [], health_logs: [], transactions: [], tasks: [], notes: [], budgets: [], time_entries: [], time_categories: [], ...over })
const srcOf = (over = {}) => { const raw = rawTables(over); return { tasks: raw.tasks, habits: raw.habits, habitLogs: raw.habit_logs, habitPauses: [], goals: raw.goals, milestones: [], sessions: raw.study_sessions, raw } }
const step = (plan, kind) => plan.steps.find((s) => s.kind === kind)

describe('the month-end trigger', () => {
  it('fires on the last day of every month, whatever its length', () => {
    for (const d of ['2026-01-31', '2026-02-28', '2026-04-30', '2028-02-29', '2026-12-31']) expect(slotTime('schedule_month_end', { time: '20:00' }, d), d).toBe('20:00')
    for (const d of ['2026-02-27', '2026-12-30', '2026-01-01']) expect(slotTime('schedule_month_end', { time: '20:00' }, d), d).toBeNull()
    expect(triggerSummary('schedule_month_end', { time: '20:00' })).toBe('Last day of every month at 20:00')
  })
  it('claims its slot once, under a key naming the day', () => {
    const w = wf({ trigger: { kind: 'schedule_month_end', config: { time: '20:00' } }, actions: [{ kind: 'complete', config: {} }] })
    const [o] = findOccurrences(w, srcOf(), ctx({ today: '2026-12-31', nowMs: at('2026-12-31', '20:02') }))
    expect(o.key).toBe('slot:2026-12-31@20:00')
    expect(findOccurrences(w, srcOf(), ctx({ today: '2026-12-30', nowMs: at('2026-12-30', '20:02') }))).toEqual([])
  })
})

describe('next run', () => {
  it('finds the next slot in the routine\'s own time zone', () => {
    expect(nextSlot('schedule_weekly', { day: 1, time: '08:00' }, { tz: TZ, nowMs: at('2026-12-14', '08:01') })).toMatchObject({ date: '2026-12-21', time: '08:00' })
    expect(nextSlot('schedule_weekly', { day: 1, time: '08:00' }, { tz: TZ, nowMs: at('2026-12-14', '07:59') })).toMatchObject({ date: '2026-12-14' })
    // the same instant is still Sunday evening in New York: Monday 08:00 there is 5.5 hours later than in Kolkata
    const ny = nextSlot('schedule_weekly', { day: 1, time: '08:00' }, { tz: 'America/New_York', nowMs: at('2026-12-14', '08:01') })
    expect(ny.date).toBe('2026-12-14')
    expect(ny.at).toBeGreaterThan(at('2026-12-14', '08:01'))
  })
  it('walks to the end of the month, skips past one-offs and has nothing for a trigger without a schedule', () => {
    expect(nextSlot('schedule_month_end', { time: '20:00' }, { tz: TZ, nowMs: at('2026-02-10', '10:00') }).date).toBe('2026-02-28')
    expect(nextSlot('schedule_once', { date: '2026-01-01', time: '09:00' }, { tz: TZ, nowMs: at('2026-12-14', '10:00') })).toBeNull()
    expect(nextSlot('task_created', {}, { tz: TZ, nowMs: at('2026-12-14', '10:00') })).toBeNull()
    expect(nextSlot('schedule_daily', undefined, { tz: TZ, nowMs: 0 })).toBeNull()
  })
})

describe('conditions about the day and the goals', () => {
  const monday = { id: 'g', title: 'A', period: 'weekly', start_date: '2026-12-14', status: 'active' }
  it('knows whether this week\'s and this month\'s goals exist', () => {
    const f0 = factsFor(sched, srcOf(), ctx())
    expect(f0['week.has_goals']).toBe('false')
    expect(f0['month.has_goals']).toBe('false')
    const f1 = factsFor(sched, srcOf({ goals: [monday, { id: 'm', title: 'M', period: 'monthly', start_date: '2026-12-01', status: 'completed' }] }), ctx())
    expect(f1['week.has_goals']).toBe('true')
    expect(f1['month.has_goals']).toBe('true')
    // last week's goal does not count; one with no start date counts by when it was made
    expect(factsFor(sched, srcOf({ goals: [{ ...monday, start_date: '2026-12-07' }] }), ctx())['week.has_goals']).toBe('false')
    expect(factsFor(sched, srcOf({ goals: [{ id: 'n', title: 'N', period: 'weekly', start_date: null, created_at: '2026-12-15T05:00:00Z' }] }), ctx())['week.has_goals']).toBe('true')
    expect(factsFor(sched, srcOf({ goals: [{ id: 'n', title: 'N', period: 'weekly', start_date: null, created_at: null }] }), ctx())['week.has_goals']).toBe('false')
  })
  it('knows the last day of the month and how many tasks are unfinished', () => {
    expect(factsFor(sched, srcOf(), ctx({ today: '2026-12-31' }))['period.is_month_end']).toBe('true')
    expect(factsFor(sched, srcOf(), ctx())['period.is_month_end']).toBe('false')
    const tasks = [{ id: 'a', title: 'a', status: 'pending', due_date: '2026-12-14' }, { id: 'b', title: 'b', status: 'pending', due_date: '2026-12-01' }, { id: 'c', title: 'c', status: 'done', due_date: '2026-12-14' }, { id: 'd', title: 'd', status: 'pending', due_date: '2026-12-20' }]
    expect(factsFor(sched, srcOf({ tasks }), ctx())['day.open_tasks']).toBe(2)
  })
  it('the Monday rule from the brief: no weekly goals yet, so create them', () => {
    const w = fromTemplate('routine-weekly-goals')
    const pass = planRun(w, occ, srcOf(), ctx())
    expect(pass.status).toBe('planned')
    const blocked = planRun(w, occ, srcOf({ goals: [monday] }), ctx())
    expect(blocked.status).toBe('skipped')
    expect(blocked.reason).toBe('The conditions were not met.')
    expect(evaluateCondition({ mode: 'all', rules: [{ field: 'week.has_goals', op: 'eq', value: 'false' }] }, factsFor(sched, srcOf(), ctx())).pass).toBe(true)
  })
})

describe('create the goals', () => {
  const spec = (c) => wf({ trigger: { kind: 'schedule_weekly', config: { day: 1, time: '08:00' } }, actions: [{ kind: 'create_goals', config: { period: 'weekly', category: 'Fitness', titles: 'Run 10 km\nRead {{week.start}}\n\n  Run 10 km  ', ...c } }] })
  it('plans one goal per distinct line, with the week\'s dates and variables filled in', () => {
    const s = step(planRun(spec(), occ, srcOf(), ctx()), 'create_goals')
    expect(s.status).toBe('planned')
    expect(s.effect).toMatchObject({ op: 'insert_many', table: 'goals', match: ['title', 'period', 'start_date'] })
    expect(s.effect.rows.map((r) => r.title)).toEqual(['Run 10 km', 'Read 2026-12-14'])
    expect(s.effect.rows[0]).toMatchObject({ category: 'Fitness', period: 'weekly', start_date: '2026-12-14', due_date: '2026-12-20', status: 'active' })
    expect(effectCounts([s])).toEqual({ goals: 2 })
  })
  it('does not create a goal that already exists for the week, in any letter case', () => {
    const have = { id: 'g', title: 'run 10 KM', period: 'weekly', start_date: '2026-12-14', status: 'active' }
    const s = step(planRun(spec(), occ, srcOf({ goals: [have] }), ctx()), 'create_goals')
    expect(s.effect.rows.map((r) => r.title)).toEqual(['Read 2026-12-14'])
    const all = step(planRun(spec({ titles: 'run 10 km' }), occ, srcOf({ goals: [have] }), ctx()), 'create_goals')
    expect(all).toMatchObject({ status: 'skipped', detail: 'The weekly goals for 2026-12-14 already exist.' })
  })
  it('a monthly set spans the month, and an empty list does nothing', () => {
    const s = step(planRun(spec({ period: 'monthly', titles: 'Ship {{month.name}}' }), occ, srcOf(), ctx()), 'create_goals')
    expect(s.effect.rows[0]).toMatchObject({ title: 'Ship December 2026', start_date: '2026-12-01', due_date: '2026-12-31', period: 'monthly' })
    expect(step(planRun(spec({ titles: '' }), occ, srcOf(), ctx()), 'create_goals').status).toBe('skipped')
  })
  it('refuses more than ten goals or an overlong title when the routine is saved', () => {
    expect(validateWorkflow(spec({ titles: Array.from({ length: 11 }, (_, i) => `g${i}`).join('\n') })).errors.map((e) => e.message)).toContain('Create at most 10 goals at a time.')
    expect(validateWorkflow(spec({ titles: 'x'.repeat(121) })).errors.map((e) => e.message)).toContain('A goal title can be at most 120 characters.')
    expect(goalLines(' a \n\n b ')).toEqual(['a', 'b'])
    expect(actionSummary('create_goals', { period: 'monthly', titles: 'a\nb' })).toBe('Create monthly goals (2)')
  })
})

describe('summary reports', () => {
  const finance = { transactions: [tx('a', '2026-11-05', 'expense', 50000, 'Food'), tx('b', '2026-12-05', 'expense', 80000, 'Food'), tx('c', '2026-12-06', 'income', 300000, 'Salary'), tx('d', '2026-12-07', 'expense', 20000, 'Travel')] }
  const rep = (report, which, over = finance, c = ctx({ today: '2026-12-31', nowMs: at('2026-12-31', '20:01') })) => buildReport(report, which, srcOf(over), c)
  it('writes the finance report for the month so far with money, change and categories', () => {
    const r = rep('monthly_finance', 'current')
    expect(r).toMatchObject({ hasData: true, periodLabel: '1 Dec 2026 to 31 Dec 2026', title: 'Monthly finance report: 2026-12-01 to 2026-12-31' })
    expect(r.body).toContain('# Monthly finance report')
    expect(r.body).toMatch(/Expenses: \*\*₹1,000\.00\*\*|Expenses: \*\*₹1,000\*\*/)
    expect(r.body).toContain('## Top spending categories')
    expect(r.body).toContain('Food')
    expect(r.body).toContain('Only what you recorded is included')
    expect(r.headline).toMatch(/better, \d+ worse/)
  })
  it('the previous period is the last finished month, ending the day before this one began', () => {
    const r = rep('monthly_finance', 'previous', finance, ctx({ today: '2026-12-01', nowMs: at('2026-12-01', '08:00') }))
    expect(r.title).toBe('Monthly finance report: 2026-11-01 to 2026-11-30')
    expect(r.body).not.toContain('(so far)')
    const w = rep('weekly_progress', 'previous', { study_sessions: [{ id: 's', session_date: '2026-12-08', status: 'completed', duration_seconds: 3600, problems_solved: 2 }] }, ctx())
    expect(w.title).toBe('Weekly progress summary: 2026-12-07 to 2026-12-13')
    expect(w.body).toContain('Study time')
  })
  it('says nothing was recorded instead of writing zeros', () => {
    const r = rep('monthly_body', 'current')
    expect(r).toMatchObject({ hasData: false, body: '' })
    const wf2 = wf({ trigger: { kind: 'schedule_month_end', config: { time: '20:30' } }, actions: [{ kind: 'generate_report', config: { report: 'monthly_body', which: 'current', notify: 'yes' } }] })
    const s = step(planRun(wf2, occ, srcOf(), ctx({ today: '2026-12-31' })), 'generate_report')
    expect(s).toMatchObject({ status: 'skipped' })
    expect(s.detail).toMatch(/nothing was recorded/)
  })
  it('plans a note plus a notification, and never writes the same report twice', () => {
    const w = fromTemplate('routine-month-finance')
    const c = ctx({ today: '2026-12-31', nowMs: at('2026-12-31', '20:01') })
    const s = step(planRun(w, occ, srcOf(finance), c), 'generate_report')
    expect(s.effect).toMatchObject({ op: 'report', note: { category: 'Reports', tags: ['report', 'automation'] }, notify: { link: '/notes' } })
    expect(effectCounts([s])).toEqual({ notes: 1 })
    const again = step(planRun(w, occ, srcOf({ ...finance, notes: [{ id: 'n', title: s.effect.note.title }] }), c), 'generate_report')
    expect(again).toMatchObject({ status: 'skipped' })
    const quiet = fromTemplate('routine-month-finance')
    quiet.graph.nodes.find((n) => n.kind === 'generate_report').config.notify = 'no'
    expect(step(planRun(quiet, occ, srcOf(finance), c), 'generate_report').effect.notify).toBeNull()
    expect(step(planRun(wf({ trigger: { kind: 'schedule_daily', config: { time: '09:00' } }, actions: [{ kind: 'generate_report', config: { report: 'nope' } }] }), occ, srcOf(finance), c), 'generate_report').status).toBe('skipped')
  })
  it('every report in the catalogue builds, and values format by kind', () => {
    for (const r of REPORTS) expect(() => rep(r.value, 'current')).not.toThrow()
    expect(fmtValue('minutes', 90)).toBe('1h 30m')
    expect(fmtValue('rate', 0.256)).toBe('26%')
    expect(fmtValue('kg', 70.04)).toBe('70 kg')
    expect(fmtValue('ml', 1999.6)).toBe('2000 ml')
    expect(fmtValue('score', 4)).toBe('4 / 5')
    expect(fmtValue('count', 3.04)).toBe('3')
    expect(fmtValue('steps', 12345)).toBe('12,345')
    expect(fmtValue('money', null)).toBe('n/a')
  })
})

describe('unfinished tasks and the daily checklist', () => {
  const tasks = [{ id: 'a', title: 'File taxes', status: 'pending', due_date: '2026-12-10' }, { id: 'b', title: 'Call mum', status: 'in_progress', due_date: '2026-12-14' }, { id: 'c', title: 'Done one', status: 'done', due_date: '2026-12-14' }, { id: 'd', title: 'Later', status: 'pending', due_date: '2026-12-30' }]
  const open = (scope) => wf({ trigger: { kind: 'schedule_daily', config: { time: '20:30' } }, actions: [{ kind: 'notify_open_tasks', config: { scope } }] })
  it('lists what is still open, with overdue ones counted and raised in priority', () => {
    const s = step(planRun(open('overdue'), occ, srcOf({ tasks }), ctx()), 'notify_open_tasks')
    expect(s.effect).toMatchObject({ op: 'notify', title: '2 unfinished tasks (1 overdue)', priority: 'high', link: '/planner' })
    expect(s.effect.body).toBe('File taxes, Call mum')
    const today = step(planRun(open('today'), occ, srcOf({ tasks }), ctx()), 'notify_open_tasks')
    expect(today.effect).toMatchObject({ title: '1 unfinished task', priority: 'normal' })
  })
  it('sends nothing when every task is done', () => {
    expect(step(planRun(open('overdue'), occ, srcOf({ tasks: [tasks[2]] }), ctx()), 'notify_open_tasks')).toMatchObject({ status: 'skipped', detail: 'No unfinished tasks.' })
  })
  it('summarises many tasks without a long message', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, title: `T${i}`, status: 'pending', due_date: '2026-12-14' }))
    expect(step(planRun(open('today'), occ, srcOf({ tasks: many }), ctx()), 'notify_open_tasks').effect.body).toMatch(/and 3 more$/)
  })
  const checklist = fromTemplate('routine-daily-checklist')
  const habits = [{ id: 'h1', name: 'Read', frequency: 'daily', start_date: '2026-09-01', days_of_week: [], archived_at: null }, { id: 'h2', name: 'Gym', frequency: 'custom', start_date: '2026-09-01', days_of_week: [3], archived_at: null }]
  it('builds one task with today\'s habits and tasks, not listing a habit that is not scheduled today', () => {
    const s = step(planRun(checklist, occ, { ...srcOf({ tasks, habits }) }, ctx()), 'create_daily_checklist')
    expect(s.effect.row).toMatchObject({ title: 'Daily routine checklist: 2026-12-14', category: 'Routine', due_date: '2026-12-14' })
    expect(s.effect.row.notes).toContain('- [ ] Read')
    expect(s.effect.row.notes).not.toContain('Gym')
    expect(s.effect.row.notes).toContain('- [ ] Call mum')
  })
  it('does nothing when nothing is scheduled, and not twice for the same day', () => {
    expect(step(planRun(checklist, occ, srcOf(), ctx()), 'create_daily_checklist').status).toBe('skipped')
    const s = step(planRun(checklist, occ, srcOf({ tasks: [...tasks, { id: 'x', title: 'Daily routine checklist: 2026-12-14', status: 'pending', due_date: '2026-12-14' }], habits }), ctx()), 'create_daily_checklist')
    expect(s).toMatchObject({ status: 'skipped', detail: 'Today\'s checklist already exists.' })
  })
  it('a paused habit is left off', () => {
    const src = { ...srcOf({ habits }), habitPauses: [{ habit_id: 'h1', start_date: '2026-12-01', end_date: null }], tasks: [] }
    expect(step(planRun(checklist, occ, src, ctx()), 'create_daily_checklist').status).toBe('skipped')
  })
})

describe('archive completed goals', () => {
  const goals = [
    { id: 'a', title: 'Old', status: 'completed', period: 'monthly', completed_at: '2026-11-20T00:00:00Z' },
    { id: 'b', title: 'Fresh', status: 'completed', period: 'monthly', completed_at: '2026-12-13T00:00:00Z' },
    { id: 'c', title: 'Weekly', status: 'completed', period: 'weekly', completed_at: '2026-12-13T00:00:00Z' },
    { id: 'd', title: 'Running', status: 'active', period: 'monthly' },
  ]
  const run = (config) => step(planRun(wf({ trigger: { kind: 'schedule_month_end', config: { time: '23:00' } }, actions: [{ kind: 'archive_completed_goals', config }] }), occ, srcOf({ goals }), ctx()), 'archive_completed_goals')
  it('archives only completed goals of the chosen period and keeps their completion date', () => {
    const s = run({ period: 'monthly', older_days: 0 })
    expect(s.effect).toMatchObject({ op: 'update_many', table: 'goals', ids: ['a', 'b'], patch: { status: 'archived' } })
    expect(s.effect.patch).not.toHaveProperty('completed_at')
    expect(run({ period: 'any' }).effect.ids).toEqual(['a', 'b', 'c'])
    expect(effectCounts([s])).toEqual({ goals: 2 })
  })
  it('can wait until a goal has been finished for some days, and says when there is nothing to do', () => {
    expect(run({ period: 'monthly', older_days: 7 }).effect.ids).toEqual(['a'])
    expect(run({ period: 'weekly', older_days: 30 })).toMatchObject({ status: 'skipped', detail: 'There are no completed goals to archive.' })
  })
  it('is flagged as changing existing data, so switching it on asks first', () => {
    expect(actionDef('archive_completed_goals').modifies).toBe(true)
  })
})

describe('validation, tables and bookkeeping', () => {
  it('checks the routine\'s time zone and notification choice', () => {
    const base = fromTemplate('routine-daily-checklist')
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true)
    expect(isValidTimeZone('Mars/Base')).toBe(false)
    expect(isValidTimeZone('')).toBe(false)
    expect(validateWorkflow({ ...base, timezone: 'Mars/Base' }).errors[0].message).toBe('That time zone is not recognised.')
    expect(validateWorkflow({ ...base, timezone: 'America/New_York', notify_on: 'always' }).ok).toBe(true)
    expect(validateWorkflow({ ...base, notify_on: 'sometimes' }).errors[0].message).toBe('Choose when to be notified.')
    expect(NOTIFY_ON.map((o) => o.value)).toEqual(['failure', 'always', 'never'])
  })
  it('loads only the tables a routine reads, and treats time and budgets as optional', () => {
    expect(tablesFor(fromTemplate('routine-weekly-goals'))).toEqual(['goals'])
    expect(tablesFor(fromTemplate('routine-unfinished'))).toEqual(['tasks'])
    expect(tablesFor(fromTemplate('routine-month-archive'))).toEqual(['goals'])
    expect(tablesFor(fromTemplate('routine-daily-checklist')).sort()).toEqual(['habit_logs', 'habits', 'tasks'])
    expect(tablesFor(fromTemplate('routine-month-finance'))).toContain('transactions')
    expect(tablesFor(fromTemplate('routine-month-finance'))).not.toContain('time_entries')
    expect(optionalTablesFor(fromTemplate('routine-month-finance'))).toEqual(['budgets', 'time_entries', 'time_categories', 'habit_pauses'])
    expect(optionalTablesFor(fromTemplate('routine-daily-checklist'))).toEqual(['habit_pauses'])
    expect(optionalTablesFor(fromTemplate('routine-weekly-goals'))).toEqual([])
    expect(optionalTablesFor(undefined)).toEqual([])
  })
  it('every routine template exists, validates and is in the Routines group', () => {
    const routines = TEMPLATES.filter((t) => t.group === 'Routines')
    expect(routines.map((t) => t.key)).toEqual(['routine-weekly-goals', 'routine-weekly-summary', 'routine-month-finance', 'routine-month-productivity', 'routine-month-body', 'routine-month-archive', 'routine-daily-checklist', 'routine-unfinished'])
    for (const t of routines) expect(validateWorkflow(fromTemplate(t.key)).ok, t.key).toBe(true)
  })
  it('gives the text fields the week and month to use', () => {
    const v = variablesFor(sched, srcOf(), ctx())
    expect(v.week).toEqual({ start: '2026-12-14', end: '2026-12-20' })
    expect(v.month.name).toBe('December 2026')
  })
  it('remembers every id a step created, including a list of them', () => {
    expect([...createdIds([{ steps: [{ status: 'ok', ref: 'a' }, { status: 'ok', refs: ['b', 'c'] }, { status: 'failed', ref: 'z' }] }])].sort()).toEqual(['a', 'b', 'c'])
  })
})

// A schedule slot that was missed (app closed) is caught up to 12 hours later, often on the next day. It must still be about the slot's day.
describe('a slot caught up after midnight', () => {
  const late = ctx({ today: '2026-12-01', nowMs: at('2026-12-01', '07:00') })
  const run = (spec, src, c = late) => {
    const w = wf(spec)
    const [o] = findOccurrences(w, src, c)
    return planRun(w, o, src, c)
  }
  const monthEndAt = { kind: 'schedule_month_end', config: { time: '20:00' } }

  it('writes the report for the month that ended, and leaves the new month\'s report free to be written', () => {
    const transactions = [tx('a', '2026-11-05', 'expense', 50000), tx('b', '2026-12-20', 'expense', 100)]
    const spec = { trigger: monthEndAt, actions: [{ kind: 'generate_report', config: { report: 'monthly_finance', which: 'current', notify: 'no' } }] }
    const note = step(run(spec, srcOf({ transactions })), 'generate_report').effect.note
    expect(note.title).toBe('Monthly finance report: 2026-11-01 to 2026-11-30')
    const december = run(spec, srcOf({ transactions, notes: [note] }), ctx({ today: '2026-12-31', nowMs: at('2026-12-31', '20:01') }))
    expect(step(december, 'generate_report').effect.note.title).toBe('Monthly finance report: 2026-12-01 to 2026-12-31')
  })
  it('judges the day conditions, the goals and the text by the slot\'s day', () => {
    const plan = run({ trigger: monthEndAt, conditions: [{ mode: 'all', rules: [{ field: 'period.is_month_end', op: 'eq', value: 'true' }, { field: 'day.weekday', op: 'eq', value: '1' }] }], actions: [{ kind: 'create_goals', config: { period: 'monthly', titles: 'Review {{month.name}}' } }] }, srcOf())
    expect(step(plan, 'create_goals').effect.rows).toMatchObject([{ title: 'Review November 2026', start_date: '2026-11-01', due_date: '2026-11-30' }])
  })
  it('names a late daily review after its own day, so tonight\'s is not a second one with the same title', () => {
    const tasks = [
      { id: 'y', title: 'Yesterday', status: 'done', completed_at: '2026-11-30T10:00:00+05:30' },
      { id: 't', title: 'This morning', status: 'done', completed_at: '2026-12-01T06:00:00+05:30' },
    ]
    const row = step(run({ trigger: { kind: 'daily_review', config: { time: '21:00' } }, actions: [{ kind: 'create_review_task', config: { period: 'daily' } }] }, srcOf({ tasks })), 'create_review_task').effect.row
    expect(row).toMatchObject({ title: 'Daily review: 2026-11-30', due_date: '2026-12-01' })
    expect(row.notes.split('\n')[0]).toBe('2026-11-30: 1 task done, 0 still open.')
  })
})

describe('the lockable tables a routine needs', () => {
  it('are only those of the reports it writes, and the notes they go to', () => {
    expect(privateTablesFor(fromTemplate('routine-weekly-goals'))).toEqual([])
    expect(privateTablesFor(fromTemplate('routine-unfinished'))).toEqual([])
    expect(privateTablesFor(fromTemplate('routine-month-finance'))).toEqual(['notes', 'transactions', 'budgets'])
    expect(privateTablesFor(fromTemplate('routine-month-productivity'))).toEqual(['notes'])
    expect(privateTablesFor(fromTemplate('routine-month-body'))).toContain('health_logs')
    expect(privateTablesFor(fromTemplate('routine-weekly-summary'))).toEqual(expect.arrayContaining(['transactions', 'workouts', 'health_logs']))
    expect(privateTablesFor(undefined)).toEqual([])
  })
})

// Smart notifications from the send-reminders job: they reach a phone whose app is closed, with the apps' own rules and keys, and nobody is told twice.
import { describe, expect, it } from 'vitest'
import { addDays, monthEnd, monthStart, timeStrInTz, todayStr, weekday, zonedToMs } from '@lifetrack/utils'
import * as sources from '../src/notificationSources'
import { alertNotification, dueCalendarAlerts } from '../src/calendarAlerts'
import { loggingCandidates, logNudgeEnabled } from '../src/logNudge'
import { LOCKABLE_MODULES } from '../src/moduleLocks'
import { categoryEnabled, deliveryMessages, dismissPatch, mayInterrupt, notificationSettings, readPatch } from '../src/notifications'
import { healthLogsWithDrinks } from '../src/nutrition'
import { afterFire, dueReminders, reminderNotification } from '../src/reminders'
import { runReminders } from '../../../supabase/functions/send-reminders/logic.js'

const { dueCandidates, SOURCE_CLIENT_GRACE_MS, sourceCandidates } = sources
// The same parts index.ts hands over.
const core = {
  ...sources, healthLogsWithDrinks, addDays, monthEnd, monthStart, weekday, timeStrInTz, todayStr,
  afterFire, dueReminders, reminderNotification, dueCalendarAlerts, alertNotification, loggingCandidates, logNudgeEnabled,
  categoryEnabled, deliveryMessages, mayInterrupt, notificationSettings,
}

const ME = 'user-1'
const D = '2026-11-11' // a Wednesday
const IST = 'Asia/Kolkata'
const MIN = 60_000
const at = (time, day = D, tz = IST) => zonedToMs(day, time, tz)
const iso = (ms) => new Date(ms).toISOString()

// ---------------------------------------------------------------------------------------------------------------------- rows, as the tables hold them
let made = 0
const row = (o) => ({ id: `row-${String(++made).padStart(5, '0')}`, user_id: ME, created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z', notes: 'private', ...o })
const task = (o) => row({ title: 'A task', status: 'pending', priority: 'medium', due_date: D, start_time: null, ...o })
const habit = (o) => row({ name: 'Read', frequency: 'daily', days_of_week: [], weekly_target: 3, start_date: '2026-10-01', archived_at: null, rest_days: [], ...o })
const habitLog = (o) => row({ log_date: D, status: 'done', ...o })
const pause = (o) => row({ start_date: D, end_date: null, reason: '', ...o })
const workout = (o) => row({ name: 'Push day', workout_date: D, status: 'completed', ...o })
const routine = (o) => row({ id: 'push', name: 'Push day', exercises: [], ...o })
const application = (o) => row({ company: 'Acme', status: 'applied', followup_date: null, ...o })
const interview = (o) => row({ application_id: 'acme', round_name: 'Round 2', scheduled_at: iso(at('15:30')), status: 'scheduled', ...o })
const bill = (o) => row({ type: 'expense', amount_paise: 1500000, category: 'Bills', note: 'Rent', frequency: 'monthly', anchor_day: 11, next_date: D, end_date: null, active: true, ...o })
const budget = (o) => row({ month: '2026-11-01', category: '', amount_paise: 1000000, ...o })
const spent = (o) => row({ type: 'expense', txn_date: '2026-11-05', amount_paise: 850000, category: 'Food', ...o })
const topic = (o) => row({ name: 'Graphs', group_name: 'DSA', revision_dates: [D], archived: false, ...o })
const goal = (o) => row({ title: 'Ship v2', status: 'active', due_date: D, ...o })
const milestone = (o) => row({ goal_id: 'ship', title: 'Write docs', due_date: D, done: false, ...o })
const healthLog = (o) => row({ log_date: D, sleep_minutes: null, weight_kg: null, water_ml: 0, ...o })
const drink = (o) => row({ log_date: D, log_time: null, amount_ml: 500, ...o })
const remind = (what, recap) => ({ habit_prefs: { health_reminders: what, ...(recap ? { health_recap: recap } : {}) } })

const TABLES = {
  tasks: 'tasks', habits: 'habits', habitLogs: 'habit_logs', habitPauses: 'habit_pauses', workouts: 'workouts', routines: 'routines', interviews: 'interview_events',
  applications: 'job_applications', topics: 'learning_topics', recurringRules: 'recurring_rules', goals: 'goals', milestones: 'milestones', transactions: 'transactions', budgets: 'budgets',
}
/** The order in which the apps load a table, and the job too: the names in a digest come out in it. */
const inOrder = (list) => [...list].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
const inList = (text) => text.slice(1, -1).split(',')
/** PostgREST's filters, as far as the job uses them. As in SQL, a null matches nothing but `is`. */
const OPERATORS = {
  eq: (a, b) => a === b,
  gt: (a, b) => a > b,
  gte: (a, b) => a >= b,
  lte: (a, b) => a <= b,
  in: (a, b) => inList(b).includes(a),
  ov: (a, b) => inList(b).some((x) => a.includes(x)),
}
/** A row as the job gets it: only the columns it asked for. A rule that looks at another one fails here, instead of quietly reading undefined.
 *  (`pauses` is no column: withPauses puts it on the habits that have some.) */
const only = (r, columns) => {
  const got = Object.fromEntries(columns.split(',').map((c) => { if (!(c in r)) throw new Error(`no column ${c}`); return [c, r[c]] }))
  return new Proxy(got, { get: (t, k) => { if (typeof k === 'string' && k !== 'pauses' && !(k in t)) throw new Error(`a rule reads ${k}, which the job does not ask for`); return t[k] } })
}
const matches = (r, [operator, column, value]) => {
  if (!(column in r)) throw new Error(`no column ${column}`)
  return operator === 'is' ? r[column] === value : r[column] != null && OPERATORS[operator](r[column], value)
}

/** Everybody's rows, their settings, phones and locks, and the notifications table with its unique key. */
function world({ rows = {}, settings = {}, phones = [ME], lock = {} } = {}) {
  const tables = { ...Object.fromEntries([...Object.values(TABLES), 'health_logs', 'water_logs'].map((t) => [t, []])), ...rows }
  const people = Object.fromEntries(phones.map((id) => [id, { timezone: IST, notification_prefs: {} }]))
  for (const [id, s] of Object.entries(settings)) people[id] = { timezone: IST, notification_prefs: {}, ...s }
  const w = { tables, people, notifications: [], reads: [], lock, lastSmartAt: null }
  w.db = {
    listActiveReminders: async () => [],
    listSettings: async (ids) => new Map(ids.filter((id) => people[id]).map((id) => [id, { user_id: id, ...people[id] }])),
    insertNotification: async (n) => {
      if (w.notifications.some((x) => x.user_id === n.user_id && x.dedupe_key === n.dedupe_key)) return null
      const saved = { id: `n${w.notifications.length + 1}`, created_at: iso(w.nowMs ?? 0), read_at: null, dismissed_at: null, snoozed_until: null, ...n }
      w.notifications.push(saved)
      return { ...saved }
    },
    updateReminder: async () => {},
    listTokens: async (ids) => phones.filter((id) => ids.includes(id)).map((id) => ({ user_id: id, token: `phone-of-${id}` })),
    deleteTokens: async () => {},
    listPushUserIds: async () => [...phones],
    listSecurity: async (ids) => new Map(ids.filter((id) => w.lock[id]).map((id) => [id, w.lock[id]])),
    readRows: async ({ table, columns, ids, filters }) => {
      w.reads.push(table)
      return inOrder(tables[table].filter((r) => ids.includes(r.user_id) && filters.every((f) => matches(r, f))))
        .map((r) => only(r, columns))
    },
    lastSmartAt: async () => { w.reads.push('job_runs'); return w.lastSmartAt },
  }
  /** One run of the job. Like index.ts it leaves its `smartAt` for the next run. */
  w.run = async (nowMs) => {
    w.nowMs = nowMs
    w.reads.length = 0
    const sent = []
    const stats = await runReminders({ db: w.db, push: { send: async (m) => { sent.push(...m); return m.map(() => ({ status: 'ok' })) } }, core, nowMs })
    w.lastSmartAt = stats.smartAt ? Date.parse(stats.smartAt) : null
    return { stats, sent, titles: sent.map((m) => m.title) }
  }
  /** Runs it every `step` minutes from `from` up to and including `to`; what it pushed, as [time, title]. */
  w.runs = async (from, to, step = 1) => {
    const out = []
    for (let t = from; t <= to; t += step * MIN) for (const title of (await w.run(t)).titles) out.push([timeStrInTz(new Date(t), IST), title])
    return out
  }
  /** What an open app says at `nowMs`: the rules on every row it has, saved under the same key. Returns the keys it was the first to save. */
  w.app = async (nowMs, id = ME, graceMs = SOURCE_CLIENT_GRACE_MS) => {
    w.nowMs = nowMs
    const mine = (table) => inOrder(tables[table].filter((r) => r.user_id === id))
    const data = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, mine(table)]))
    data.healthLogs = healthLogsWithDrinks(mine('health_logs'), mine('water_logs'))
    const s = people[id]
    const candidates = sourceCandidates(data, { nowMs, tz: s.timezone, settings: notificationSettings(s.notification_settings), prefs: s.notification_prefs, user: s })
    const told = []
    for (const c of dueCandidates(candidates, nowMs, graceMs)) {
      if (await w.db.insertNotification({ user_id: id, kind: c.kind, title: c.title, body: c.body, link: c.link, priority: c.priority, dedupe_key: c.key })) told.push(c.key)
    }
    return told
  }
  return w
}
const inbox = (w) => w.notifications.map(({ user_id, kind, title, body, link, priority, dedupe_key }) => ({ user_id, kind, title, body, link, priority, dedupe_key })).sort((a, b) => (a.user_id + a.dedupe_key).localeCompare(b.user_id + b.dedupe_key))

// ------------------------------------------------------------------------------------------------------------------------------------- one of each
const PLAN = { workout_plan: { 3: 'push' } }
const ACME = application({ id: 'acme' })
const SOURCES = [
  // what, when it falls due, the rows, the settings, and what arrives
  ['tasks due today', '08:00', { tasks: [task({ title: 'File taxes', priority: 'high' }), task({ title: 'Call plumber' })] }, {}, ['2 tasks due today', 'File taxes · Call plumber', '/planner', 'task']],
  ['overdue tasks', '08:00', { tasks: [task({ title: 'Old one', due_date: '2026-11-01' })] }, {}, ['1 overdue task', 'Old one', '/planner', 'task']],
  ['habits left', '20:00', { habits: [habit(), habit({ name: 'Meditate' })] }, {}, ['2 habits left today', 'Read · Meditate', '/habits', 'habit']],
  ['the planned workout', '08:00', { routines: [routine()] }, PLAN, ['Today’s workout: Push day', 'Planned for today', '/fitness', 'workout']],
  ['an interview', '14:30', { interview_events: [interview()], job_applications: [ACME] }, {}, ['Interview: Acme · Round 2', 'Starts today at 3:30 PM', '/jobs', 'job']],
  ['a job follow-up', '08:00', { job_applications: [application({ followup_date: D })] }, {}, ['Follow up with Acme', '', '/jobs', 'job']],
  ['a bill due today', '08:00', { recurring_rules: [bill()] }, {}, ['Rent is due today', '₹15,000', '/finance?view=bills', 'bill']],
  ['a bill due in three days', '08:00', { recurring_rules: [bill({ next_date: '2026-11-14' })] }, {}, ['Rent is due on Sat, 14 Nov', '₹15,000', '/finance?view=bills', 'bill']],
  ['a bill due tomorrow', '20:00', { recurring_rules: [bill({ next_date: '2026-11-12' })] }, {}, ['Rent is due tomorrow', '₹15,000', '/finance?view=bills', 'bill']],
  ['the month’s budget', '08:00', { transactions: [spent()] }, { monthly_budget_paise: 1000000 }, ['85% of this month’s budget used', '₹1,500 left this month', '/finance', 'bill']],
  ['a category’s budget', '08:00', { transactions: [spent()], budgets: [budget({ category: 'Food', amount_paise: 800000 })] }, {}, ['Food is over budget by ₹500', 'You have spent 106% of this month’s Food budget', '/finance', 'bill']],
  ['a topic to revise', '08:00', { learning_topics: [topic()] }, {}, ['Revise Graphs', '', '/learning', 'study']],
  ['a goal and its milestone', '08:00', { goals: [goal({ id: 'ship', due_date: '2026-11-12' })], milestones: [milestone()] }, {}, ['2 goal deadlines coming up', 'Ship v2 (tomorrow) · Write docs (today)', '/goals', 'goal']],
  ['water', '11:00', { health_logs: [healthLog({ water_ml: 200 })], water_logs: [drink()] }, { water_goal_ml: 3000, ...remind({ water: { on: true, every: 120, from: '11:00', to: '12:00' } }) }, ['Time for some water', '500 of 3000 ml so far', '/health', 'health']],
  ['winding down', '21:45', {}, remind({ winddown: { on: true } }), ['Start winding down for the night', '', '/health', 'health']],
  ['bedtime', '22:30', {}, remind({ bedtime: { on: true } }), ['Bedtime', '', '/health', 'health']],
  ['last night’s sleep', '08:00', {}, remind({ morning: { on: true } }), ['Log last night’s sleep', '', '/health', 'health']],
  ['the weekly weigh-in', '07:30', {}, remind({ weighin: { on: true, weekday: 3 } }), ['Weekly weigh-in', '', '/health', 'health']],
  ['the weekly health recap', '09:00', { health_logs: [0, 1, 2].map((n) => healthLog({ log_date: addDays(D, -n), sleep_minutes: 420 })) }, remind({}, { on: true, weekday: 3 }), ['Your weekly health recap is ready', '', '/health?tab=insights', 'health']],
]

describe('smart notifications reach a closed app', () => {
  it.each(SOURCES)('%s, at %s', async (what, time, rows, settings, [title, body, link, kind]) => {
    const w = world({ rows, settings: { [ME]: settings } })
    expect(await w.runs(at(time) - 3 * MIN, at(time) + 20 * MIN)).toEqual([[time, title]]) // at its minute, once
    const [saved] = w.notifications
    expect(w.notifications).toHaveLength(1)
    expect(saved).toMatchObject({ user_id: ME, kind, title, body, link })
    expect(saved.due_at).toBeUndefined() // it is told on time, so it is never one that was "missed"
    const again = await world({ rows, settings: { [ME]: settings } }).run(at(time))
    expect(again.stats).toMatchObject({ smart: 1, pushed: 1, failed: 0, smartAt: iso(at(time)) })
    expect(again.sent).toEqual([{ to: 'phone-of-user-1', title, body, sound: 'default', priority: 'high', channelId: 'reminders', data: { notificationId: 'n1', kind, link, priority: saved.priority } }])
  })

  it('says nothing about what is done, cancelled, paused, closed or for another day', async () => {
    const quiet = {
      tasks: [task({ status: 'done' }), task({ status: 'cancelled', due_date: '2026-11-01' }), task({ due_date: '2026-11-12' }), task({ due_date: null })],
      habits: [habit({ id: 'h1' }), habit({ archived_at: '2026-11-01T00:00:00Z' }), habit({ id: 'h2' }), habit({ rest_days: [3] }), habit({ frequency: 'custom', days_of_week: [1] }), habit({ id: 'h3', frequency: 'weekly', weekly_target: 2 })],
      habit_logs: [habitLog({ habit_id: 'h1' }), habitLog({ habit_id: 'h3', log_date: '2026-11-09' }), habitLog({ habit_id: 'h3', log_date: '2026-11-10' })],
      habit_pauses: [pause({ habit_id: 'h2', start_date: '2026-11-01' })],
      workouts: [workout()],
      routines: [routine()],
      interview_events: [interview({ status: 'cancelled' })],
      job_applications: [ACME, application({ followup_date: D, status: 'rejected' })],
      recurring_rules: [bill({ active: false }), bill({ type: 'income' }), bill({ next_date: '2026-11-12', end_date: D }), bill({ frequency: 'weekly', next_date: '2026-11-14' })],
      budgets: [budget({ amount_paise: 5000000 }), budget({ month: '2026-10-01', amount_paise: 100 })],
      transactions: [spent(), spent({ txn_date: '2026-10-20', amount_paise: 9000000 }), spent({ type: 'income', amount_paise: 9000000 })],
      learning_topics: [topic({ archived: true }), topic({ revision_dates: ['2026-11-10'] })],
      goals: [goal({ status: 'completed', id: 'ship' }), goal({ due_date: '2026-12-31', id: 'far' })],
      milestones: [milestone(), milestone({ goal_id: 'far', done: true })],
      health_logs: [healthLog({ sleep_minutes: 400, weight_kg: 70 })],
      water_logs: [drink({ amount_ml: 3000 })],
    }
    const settings = { ...PLAN, water_goal_ml: 3000, monthly_budget_paise: 1000, ...remind({ water: { on: true }, morning: { on: true }, weighin: { on: true, weekday: 3 } }, { on: true, weekday: 3 }) }
    const w = world({ rows: quiet, settings: { [ME]: settings } })
    expect(await w.runs(at('00:00'), at('23:55'), 5)).toEqual([])
    expect(w.notifications).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------------------------------- nothing arrives twice
/** A full day: something from every source, with rows around it that must not count. */
const fullDay = () => {
  const rows = {}
  for (const [, , some] of SOURCES) for (const [table, list] of Object.entries(some)) rows[table] = [...(rows[table] ?? []), ...list.filter((r) => !(rows[table] ?? []).some((x) => x.id === r.id || (table === 'health_logs' && x.log_date === r.log_date)))]
  rows.tasks.push(task({ status: 'done' }), task({ due_date: '2026-11-13' }))
  return rows
}
const FULL_DAY = {
  ...PLAN, monthly_budget_paise: 1000000, water_goal_ml: 3000,
  ...remind({ water: { on: true, every: 120 }, winddown: { on: true }, bedtime: { on: true }, morning: { on: true }, weighin: { on: true, weekday: 3 } }, { on: true, weekday: 3 }),
}

describe('nothing arrives twice', () => {
  it('with the app open on two devices all day, every notification is made once and by the server', async () => {
    const w = world({ rows: fullDay(), settings: { [ME]: FULL_DAY } })
    const fromApps = []
    let fromServer = 0
    for (let t = at('00:00'); t < at('00:00', '2026-11-12'); t += 5 * MIN) {
      fromApps.push(...(await w.app(t))) // the same minute as the server, and just before it
      fromServer += (await w.run(t)).stats.smart
      fromApps.push(...(await w.app(t + 2 * MIN)), ...(await w.app(t + 3 * MIN)))
    }
    // Only a budget is said by an open app first: it is true at once, whatever the time, and the server looks at it in the morning.
    expect(fromApps.sort()).toEqual(['src:budget:2026-11:Food:danger', 'src:budget:2026-11:danger'])
    const keys = w.notifications.map((n) => n.dedupe_key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toHaveLength(fromServer + 2)
    expect(fromServer).toBeGreaterThan(20)
  })

  it('what an app has already said is not pushed again', async () => {
    const w = world({ rows: fullDay(), settings: { [ME]: FULL_DAY } })
    await w.app(at('08:00') + 5_000, ME, 0) // an old version of the app, which does not wait
    const { stats, sent } = await w.run(at('08:00') + 6_000)
    expect(sent).toEqual([])
    expect(stats).toMatchObject({ smart: 0, pushed: 0, failed: 0 })
    expect(stats.duplicates).toBeGreaterThan(5)
  })

  it('two runs at the same moment push once', async () => {
    const w = world({ rows: { tasks: [task()], recurring_rules: [bill()] } })
    const both = await Promise.all([w.run(at('08:00')), w.run(at('08:00'))])
    expect(both.flatMap((r) => r.titles).sort()).toEqual(['Due today: A task', 'Rent is due today'])
    expect(w.notifications).toHaveLength(2)
  })

  it('a run that overlaps a slow one, and one that looks back over the whole window again, repeat nothing', async () => {
    const w = world({ rows: { tasks: [task()] } })
    expect((await w.run(at('08:00'))).titles).toEqual(['Due today: A task'])
    for (let m = 1; m <= 14; m++) {
      w.lastSmartAt = null // as if no run had been recorded
      expect((await w.run(at('08:00') + m * MIN)).titles).toEqual([])
    }
    expect(w.notifications).toHaveLength(1)
  })

  it('one that was read, dismissed or settled in an app does not come back', async () => {
    const w = world({ rows: { tasks: [task()], habits: [habit()] } })
    await w.run(at('08:00'))
    const [n] = w.notifications
    Object.assign(n, readPatch(at('08:05'))) // settled: the task was finished, so the app marked it read
    w.tables.tasks.push(task({ title: 'Added later' }))
    expect(await w.runs(at('08:01'), at('08:30'))).toEqual([])
    Object.assign(n, dismissPatch(n, at('08:30')))
    expect(await w.runs(at('08:31'), at('19:56'), 5)).toEqual([])
    expect(await w.runs(at('20:00'), at('23:55'), 5)).toEqual([['20:00', '1 habit left today']])
    expect(w.notifications).toHaveLength(2)
  })

  it('one that was deleted does not come back a minute later', async () => {
    const w = world({ rows: { tasks: [task()], interview_events: [interview({ scheduled_at: iso(at('09:00')) })], job_applications: [ACME] } })
    expect((await w.run(at('08:00'))).titles).toHaveLength(2)
    w.notifications.length = 0
    expect(await w.runs(at('08:01'), at('09:01'))).toEqual([])
  })
})

// --------------------------------------------------------------------------------------------------------- the same as an open app would have said
describe('the server says what an open app would have said', () => {
  // A small, repeatable generator, so a failure can be looked at again.
  const generator = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
  const PEOPLE = {
    kolkata: { timezone: IST, monthly_budget_paise: 900000 },
    auckland: { timezone: 'Pacific/Auckland', week_starts_on: 0, notification_settings: { morning: '06:30', evening: '21:10', lead_minutes: 30 } },
    losangeles: { timezone: 'America/Los_Angeles', currency: 'USD', notification_settings: { morning: '09:40', evening: '18:20', lead_minutes: 1440 }, notification_prefs: { study: false } },
  }
  // From midnight in Auckland to midnight in Los Angeles a day later: D begins and ends inside it everywhere.
  const BEGIN = at('00:00', D, 'Pacific/Auckland')
  const END = at('00:00', addDays(D, 1), 'America/Los_Angeles')
  const crowd = (random) => {
    const pick = (list) => list[Math.floor(random() * list.length)]
    const day = (spread = 6) => addDays(D, Math.floor(random() * (2 * spread + 1)) - spread)
    const many = (n, make) => Object.keys(PEOPLE).flatMap((user_id) => Array.from({ length: n }, (_, i) => make(user_id, i)))
    const created_at = () => `2026-10-${String(1 + Math.floor(random() * 28)).padStart(2, '0')}T00:00:00Z`
    const app = (user, i) => `${user}-app-${i}`
    return {
      tasks: many(30, (user_id, i) => task({ user_id, created_at: created_at(), title: `Task ${i}`, status: pick(['pending', 'in_progress', 'done', 'skipped', 'cancelled']), priority: pick(['low', 'medium', 'high', 'urgent']), due_date: pick([null, day(), day(2)]), start_time: pick([null, '10:00:00', '07:15:00']) })),
      habits: many(12, (user_id, i) => habit({ user_id, id: `${user_id}-habit-${i}`, created_at: created_at(), name: `Habit ${i}`, frequency: pick(['daily', 'weekly', 'custom']), days_of_week: [1, 3, 4], weekly_target: pick([1, 2, 3]), start_date: addDays(day(), -10), archived_at: pick([null, null, '2026-11-01T00:00:00Z']), rest_days: pick([[], [], [3]]) })),
      habit_logs: many(60, (user_id) => habitLog({ user_id, habit_id: `${user_id}-habit-${Math.floor(random() * 12)}`, log_date: day(9), status: pick(['done', 'done', 'skipped', 'rest']) })),
      habit_pauses: many(4, (user_id) => { const from = day(); return pause({ user_id, habit_id: `${user_id}-habit-${Math.floor(random() * 12)}`, start_date: from, end_date: pick([null, addDays(from, 2)]) }) }),
      workouts: many(4, (user_id) => workout({ user_id, workout_date: day(3), status: pick(['completed', 'skipped', 'rest']) })),
      routines: many(2, (user_id, i) => routine({ user_id, id: `${user_id}-routine-${i}`, name: `Routine ${i}` })),
      job_applications: many(10, (user_id, i) => application({ user_id, id: app(user_id, i), created_at: created_at(), company: `Company ${i}`, status: pick(['applied', 'interview', 'rejected', 'withdrawn']), followup_date: pick([null, day(2), D]) })),
      interview_events: many(12, (user_id) => interview({ user_id, application_id: app(user_id, Math.floor(random() * 10)), scheduled_at: iso(BEGIN + 86_400_000 + Math.floor(random() * 90) * 30 * MIN), status: pick(['scheduled', 'scheduled', 'completed', 'cancelled']) })),
      recurring_rules: many(16, (user_id, i) => bill({ user_id, created_at: created_at(), note: pick([`Bill ${i}`, '']), type: pick(['expense', 'expense', 'income']), frequency: pick(['daily', 'weekly', 'monthly', 'yearly']), next_date: day(4), end_date: pick([null, null, day()]), active: random() > 0.2 })),
      budgets: many(1, (user_id) => budget({ user_id, category: 'Food', amount_paise: pick([300000, 3000000]) })),
      transactions: many(20, (user_id) => spent({ user_id, txn_date: day(12), amount_paise: 10000 * Math.floor(1 + random() * 20), category: pick(['Food', 'Travel']), type: pick(['expense', 'expense', 'income']) })),
      learning_topics: many(12, (user_id, i) => topic({ user_id, created_at: created_at(), name: `Topic ${i}`, revision_dates: [day(2), day()], archived: random() > 0.8 })),
      goals: many(8, (user_id, i) => goal({ user_id, id: `${user_id}-goal-${i}`, created_at: created_at(), title: `Goal ${i}`, status: pick(['active', 'active', 'completed', 'archived']), due_date: pick([null, day(2)]) })),
      milestones: many(12, (user_id, i) => milestone({ user_id, created_at: created_at(), title: `Step ${i}`, goal_id: `${user_id}-goal-${Math.floor(random() * 8)}`, due_date: day(2), done: random() > 0.6 })),
      health_logs: Object.keys(PEOPLE).flatMap((user_id) => Array.from({ length: 12 }, (_, i) => healthLog({ user_id, log_date: addDays(D, i - 8), sleep_minutes: pick([null, 400, 450]), weight_kg: pick([null, 70]), water_ml: pick([0, 500]) }))),
      water_logs: many(10, (user_id) => drink({ user_id, log_date: day(2), amount_ml: pick([250, 500]) })),
    }
  }
  it.each([1, 2, 3])('for three people in three time zones, whatever else is in their tables (seed %i)', async (seed) => {
    const random = generator(seed)
    const rows = crowd(random)
    const plan = (id) => Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [`${id}-routine-0`, `${id}-routine-1`, 'gone', 'rest', null][Math.floor(random() * 5)]]))
    const reminders = remind({ water: { on: true, every: 180 }, winddown: { on: true, time: '21:40' }, bedtime: { on: true }, morning: { on: true }, weighin: { on: true, weekday: 3 } }, { on: true, weekday: 3 })
    const settings = Object.fromEntries(Object.entries(PEOPLE).map(([id, s]) => [id, { water_goal_ml: 2000, workout_plan: plan(id), ...reminders, ...s }]))
    const phones = Object.keys(PEOPLE)
    const server = world({ rows, settings, phones })
    const apps = world({ rows, settings, phones })
    for (let t = BEGIN; t < END; t += 10 * MIN) {
      await server.run(t)
      if ((t - BEGIN) % (30 * MIN) === 0) for (const id of phones) await apps.app(t, id, 0)
    }
    // D is a whole day for all three; the day before and the day after are only partly inside.
    const AHEAD = { 'bills-tomorrow': 1, 'bills-soon': 3 }
    const wholeDay = (w) => inbox(w).filter((n) => { const day = /\d{4}-\d\d-\d\d/.exec(n.dedupe_key)?.[0]; return !day || day === addDays(D, AHEAD[n.dedupe_key.split(':')[1]] ?? 0) })
    expect(wholeDay(server)).toEqual(wholeDay(apps))
    expect(wholeDay(server).length).toBeGreaterThan(30)
  })
})

// ------------------------------------------------------------------------------------------------------------------- what the person has chosen
describe('time zones', () => {
  it('everyone hears in their own morning, about their own day', async () => {
    const zones = { a: 'Pacific/Auckland', b: IST, c: 'America/Los_Angeles' }
    const phones = Object.keys(zones)
    const settings = Object.fromEntries(phones.map((id) => [id, { timezone: zones[id] }]))
    const tasks = phones.flatMap((user_id) => ['2026-11-10', D, '2026-11-12'].map((due_date) => task({ user_id, due_date, title: `${user_id} on ${due_date}`, status: 'pending' })))
    for (const id of phones) {
      const w = world({ rows: { tasks }, settings, phones })
      const eight = at('08:00', D, zones[id])
      expect((await w.run(eight - MIN)).sent.filter((m) => m.to === `phone-of-${id}`)).toEqual([])
      const { sent } = await w.run(eight)
      expect(sent.map((m) => [m.to, m.title])).toEqual([[`phone-of-${id}`, `Due today: ${id} on ${D}`], [`phone-of-${id}`, '1 overdue task']])
      expect(w.notifications.map((n) => n.dedupe_key)).toEqual([`src:tasks-today:${D}`, `src:tasks-overdue:${D}`])
    }
  })
  it('people who are on three different days at once each get their own', async () => {
    // 10:00 UTC on the 11th: midnight of the 12th in Kiritimati, and still 22:00 on the 10th twelve hours west of Greenwich.
    const people = { east: ['Pacific/Kiritimati', '00:00', '2026-11-12'], mid: ['UTC', '10:00', D], west: ['Etc/GMT+12', '22:00', '2026-11-10'] }
    const phones = Object.keys(people)
    const settings = Object.fromEntries(phones.map((id) => [id, { timezone: people[id][0], notification_settings: { morning: people[id][1], evening: '23:00' }, monthly_budget_paise: 1000 }]))
    const days = ['2026-11-09', '2026-11-10', D, '2026-11-12', '2026-11-13']
    const each = (make) => phones.flatMap((user_id) => days.map((day) => make(user_id, day)))
    const rows = {
      learning_topics: each((user_id, day) => topic({ user_id, name: `${user_id} ${day}`, revision_dates: [day] })),
      job_applications: each((user_id, day) => application({ user_id, company: `${user_id} ${day}`, followup_date: day })),
      recurring_rules: each((user_id, day) => bill({ user_id, note: `${user_id} ${day}`, next_date: day })),
      goals: each((user_id, day) => goal({ user_id, title: `${user_id} ${day}`, due_date: day })),
      transactions: phones.map((user_id) => spent({ user_id })),
    }
    const w = world({ rows, settings, phones })
    await w.run(Date.parse('2026-11-11T10:00:00Z'))
    const told = (id, source) => w.notifications.find((n) => n.user_id === id && n.dedupe_key.startsWith(`src:${source}:`))?.title
    for (const id of phones) {
      const today = people[id][2]
      expect(told(id, 'revision')).toBe(`Revise ${id} ${today}`)
      expect(told(id, 'followups')).toBe(`Follow up with ${id} ${today}`)
      expect(told(id, 'bills-today')).toBe(`${id} ${today} is due today`)
      expect(told(id, 'budget')).toMatch(/^Over budget by /)
      expect(told(id, 'goals')).toBe(today === '2026-11-12' || today === D || today === '2026-11-10' ? '2 goal deadlines coming up' : undefined)
    }
    expect((await w.run(Date.parse('2026-11-11T10:01:00Z'))).sent).toEqual([])
  })
  it('on the day the clocks change the morning is still the morning, and a time that is skipped comes once', async () => {
    const NY = 'America/New_York'
    const day = '2026-03-08' // at 02:00 it becomes 03:00
    const morning = world({ rows: { tasks: [task({ due_date: day })] }, settings: { [ME]: { timezone: NY } } })
    expect((await morning.run(Date.parse('2026-03-08T11:59:00Z'))).sent).toEqual([])
    expect((await morning.run(Date.parse('2026-03-08T12:00:00Z'))).titles).toEqual(['Due today: A task']) // 08:00 there, an hour earlier than the day before
    const skipped = world({ rows: { tasks: [task({ due_date: day })] }, settings: { [ME]: { timezone: NY, notification_settings: { morning: '02:30' } } } })
    expect(await skipped.runs(Date.parse('2026-03-08T05:00:00Z'), Date.parse('2026-03-08T20:00:00Z'), 5)).toHaveLength(1)
  })
  it('a time zone nobody knows is read as the default, and does not stop the others', async () => {
    const w = world({ rows: { tasks: [task(), task({ user_id: 'user-2' })] }, phones: [ME, 'user-2'], settings: { [ME]: { timezone: 'Mars/Olympus_Mons' } } })
    const { stats } = await w.run(at('08:00'))
    expect(stats).toMatchObject({ smart: 2, failed: 0 })
  })
})

describe('switches and quiet hours', () => {
  const rows = { tasks: [task()], learning_topics: [topic()], recurring_rules: [bill()] }
  it('a category that is off is not told and not read', async () => {
    const w = world({ rows, settings: { [ME]: { notification_prefs: { task: false, bill: false } } } })
    expect((await w.run(at('08:00'))).titles).toEqual(['Revise Graphs'])
    expect(w.reads.filter((t) => ['tasks', 'recurring_rules', 'budgets', 'transactions'].includes(t))).toEqual([])
  })
  it('with smart notifications off, or no phone, nothing is read at all', async () => {
    const off = world({ rows, settings: { [ME]: { notification_settings: { smart: false } } } })
    expect((await off.run(at('08:00'))).stats).toMatchObject({ smart: 0, pushed: 0 })
    expect(off.reads).toEqual([])
    const none = world({ rows, phones: [], settings: { [ME]: {} } })
    expect((await none.run(at('08:00'))).stats).toMatchObject({ smart: 0, pushed: 0 })
    expect(none.reads).toEqual([])
    expect(none.notifications).toEqual([])
  })
  it('follows the morning and evening times and the interview lead the person has chosen', async () => {
    const settings = { [ME]: { notification_settings: { morning: '06:15', evening: '21:30', lead_minutes: 15 } } }
    const w = world({ rows: { ...rows, habits: [habit()], interview_events: [interview()], job_applications: [ACME] }, settings })
    expect((await w.runs(at('00:00'), at('23:55'), 5)).map(([time]) => time)).toEqual(['06:15', '06:15', '06:15', '15:15', '21:30'])
  })
  it('in quiet hours it goes to the inbox and is not pushed; an urgent one is, if that is allowed', async () => {
    const quiet = (extra) => ({ [ME]: { notification_settings: { quiet: { enabled: true, from: '22:00', to: '09:00', ...extra } } } })
    const a = world({ rows, settings: quiet() })
    const first = await a.run(at('08:00'))
    expect(first.sent).toEqual([])
    expect(first.stats).toMatchObject({ smart: 3, quietHeld: 3, pushed: 0 })
    expect(a.notifications).toHaveLength(3)
    expect((await a.runs(at('08:01'), at('10:00'))).length).toBe(0) // it is in the inbox; the end of the quiet hours pushes nothing
    const urgent = { ...rows, tasks: [task({ priority: 'urgent' })] }
    expect((await world({ rows: urgent, settings: quiet() }).run(at('08:00'))).titles).toEqual(['Due today: A task'])
    expect((await world({ rows: urgent, settings: quiet({ allow_urgent: false }) }).run(at('08:00'))).titles).toEqual([])
  })
})

// --------------------------------------------------------------------------------------------------------------------------------------- locks
describe('locks', () => {
  const byModule = (...locked_modules) => ({ [ME]: { app_lock_enabled: true, lock_scope: 'modules', locked_modules } })
  const wholeApp = { [ME]: { app_lock_enabled: true, lock_scope: 'app', locked_modules: [] } }
  const day = (lock) => world({ rows: fullDay(), settings: { [ME]: FULL_DAY }, lock })
  /** A whole day of runs: every push (the summaries' texts too), every row saved and every table read. */
  const live = async (w) => {
    const pushes = [], read = new Set()
    for (let t = at('00:00'); t < at('00:00', '2026-11-12'); t += 5 * MIN) {
      pushes.push(...(await w.run(t)).sent)
      for (const table of w.reads) read.add(table)
    }
    return { pushes, read, texts: pushes.map((m) => `${m.title} ${m.body}`).join('\n'), kinds: new Set(w.notifications.map((n) => n.kind)) }
  }
  it('every category of a lockable module is known, so a new one cannot slip through', () => {
    const known = new Set(Object.values(sources.SOURCE_MODULES))
    for (const m of LOCKABLE_MODULES) for (const [kind, tables] of Object.entries(sources.SOURCE_TABLES)) {
      if (kind !== 'log' && m.tables.some((t) => tables.includes(t))) expect([kind, sources.SOURCE_MODULES[kind]]).toEqual([kind, m.key])
    }
    for (const m of known) expect(LOCKABLE_MODULES.map((x) => x.key)).toContain(m)
  })
  it.each([
    ['finance', 'bill', ['recurring_rules', 'budgets', 'transactions'], ['Rent', '₹', 'Food', 'budget']],
    ['jobs', 'job', ['job_applications'], ['Acme', 'Round 2', 'Follow up']],
    ['fitness', 'workout', ['workouts', 'routines'], ['Push day', 'workout']],
  ])('%s locked by name says nothing, is not read, and leaves the rest as it was', async (module, kind, tables, secrets) => {
    const w = day(byModule(module))
    const { texts, read, kinds } = await live(w)
    expect(kinds.has(kind)).toBe(false)
    for (const t of tables) expect(read.has(t), t).toBe(false)
    const saved = w.notifications.map((n) => `${n.title} ${n.body} ${n.dedupe_key}`).join('\n')
    for (const secret of secrets) expect(texts + saved, secret).not.toContain(secret)
    const open = day({})
    await live(open)
    expect(inbox(w)).toEqual(inbox(open).filter((n) => n.kind !== kind))
  })
  it('Health locked by name still says bedtime and winding down, which are times and not records; with Food & nutrition locked the drinks are not read', async () => {
    const health = day(byModule('health'))
    const { read } = await live(health)
    expect(health.notifications.filter((n) => n.kind === 'health').map((n) => n.title)).toEqual(['Start winding down for the night', 'Bedtime'])
    expect(read.has('health_logs') || read.has('water_logs')).toBe(false)
    const food = day(byModule('nutrition'))
    expect((await live(food)).read.has('water_logs')).toBe(false)
    expect(food.notifications.find((n) => n.dedupe_key === `src:health:water:${D}:11:00`).body).toBe('200 of 3000 ml so far') // the daily log alone
  })
  it.each(SOURCES)('with the whole-app lock a push about %s shows nothing that is in a lockable module', async (what, time, rows, settings, [title, body, , kind]) => {
    const { sent } = await world({ rows, settings: { [ME]: settings }, lock: wholeApp }).run(at(time))
    const hidden = { workout: 'Fitness reminder', job: 'Jobs reminder', bill: 'Finance reminder' }[kind]
    const shown = sent.map((m) => [m.title, m.body])
    if (what === 'a category’s budget') expect(shown).toEqual([]) // its key names the category, so it waits for the app
    else if (hidden) expect(shown).toEqual([[hidden, 'Open LifeTrack to see it']])
    else if (kind === 'health') expect(shown).toEqual([[title, '']]) // the reminder they asked for, without the figure
    else expect(shown).toEqual([[title, body]]) // tasks, habits, goals and learning cannot be locked: like reminders and calendar alerts they keep their words
  })
  it('that holds for a whole day too, with its summary, which counts every one of them', async () => {
    const w = day(wholeApp)
    const { texts, pushes } = await live(w)
    const morning = w.notifications.filter((n) => n.created_at === iso(at('08:00'))).length
    expect(pushes.map((m) => m.title)).toContain(`${morning} new notifications`)
    expect(pushes.find((m) => m.title === `${morning} new notifications`).body).toBe(`2 tasks due today · 1 overdue task · Fitness reminder · +${morning - 3} more`)
    for (const secret of ['Rent', '₹', 'Food', 'Acme', 'Round 2', 'Push day', 'ml', 'budget', 'bill', '%']) expect(texts, secret).not.toContain(secret)
  })
  it('with the whole-app lock the inbox names nothing of Finance, which a locked session cannot read; the rest is there in full', async () => {
    const w = day(wholeApp)
    await live(w)
    const finance = w.notifications.filter((n) => n.kind === 'bill')
    expect(finance.map((n) => [n.title, n.body]).sort()).toEqual([
      ['A bill is due in 3 days', ''], ['A bill is due today', ''], ['A bill is due tomorrow', ''], ['Your budget needs a look', ''],
    ])
    expect(finance.map((n) => n.dedupe_key).join()).not.toContain('Food')
    expect(w.notifications.find((n) => n.kind === 'workout')).toMatchObject({ title: 'Today’s workout: Push day' })
    expect(w.notifications.find((n) => n.dedupe_key.startsWith('src:interview:'))).toMatchObject({ title: 'Interview: Acme · Round 2' })
  })
  it('several hidden ones of the same module are one push', async () => {
    const rows = { recurring_rules: [bill(), bill({ next_date: '2026-11-14' })], transactions: [spent()] }
    const w = world({ rows, settings: { [ME]: { monthly_budget_paise: 1000000 } }, lock: wholeApp })
    expect((await w.run(at('08:00'))).sent.map((m) => [m.title, m.body])).toEqual([['Finance reminder', 'Open LifeTrack to see it']])
    expect(w.notifications).toHaveLength(3)
  })
  it('when the locks cannot be read nobody is told anything, and the next run tries again', async () => {
    const w = world({ rows: { tasks: [task()], recurring_rules: [bill()] } })
    const { listSecurity } = w.db
    w.db.listSecurity = async () => { throw new Error('down') }
    const { stats, sent } = await w.run(at('08:00'))
    expect(sent).toEqual([])
    expect(stats).toMatchObject({ smart: 0, failed: 1 })
    expect(stats.smartAt).toBeUndefined()
    w.db.listSecurity = listSecurity
    expect((await w.run(at('08:01'))).titles).toEqual(['Due today: A task', 'Rent is due today'])
  })
  it('an app lock that is switched off locks nothing', async () => {
    const w = world({ rows: { recurring_rules: [bill()] }, lock: { [ME]: { app_lock_enabled: false, lock_scope: 'modules', locked_modules: ['finance'] } } })
    expect((await w.run(at('08:00'))).titles).toEqual(['Rent is due today'])
  })
})

// ----------------------------------------------------------------------------------------------------------- many at once, cost and failures
describe('a full morning', () => {
  it('up to three are pushed one by one, more are one push that opens the inbox', async () => {
    const three = { tasks: [task()], learning_topics: [topic()], recurring_rules: [bill()] }
    expect((await world({ rows: three }).run(at('08:00'))).sent).toHaveLength(3)
    const w = world({ rows: { ...three, goals: [goal()], job_applications: [application({ followup_date: D })] } })
    const { sent, stats } = await w.run(at('08:00'))
    expect(sent).toEqual([expect.objectContaining({ title: '5 new notifications', body: 'Due today: A task · Follow up with Acme · Rent is due today · +2 more', data: { link: '/notifications', priority: 'high' } })])
    expect(stats).toMatchObject({ smart: 5, pushed: 1 })
    expect(w.notifications).toHaveLength(5)
  })
  it('the summary is one person’s own, and reminders are never folded into it', async () => {
    const some = (user_id) => ({ tasks: [task({ user_id })], learning_topics: [topic({ user_id })], recurring_rules: [bill({ user_id })], goals: [goal({ user_id })] })
    const [a, b] = [some(ME), some('user-2')]
    const w = world({ rows: Object.fromEntries(Object.keys(a).map((t) => [t, [...a[t], ...b[t]]])), phones: [ME, 'user-2'] })
    w.db.listActiveReminders = async () => [{ id: 'r1', user_id: ME, kind: 'custom', title: 'Take the pill', remind_date: D, remind_time: '08:00', repeat: 'none', active: true, last_fired_on: null }]
    expect((await w.run(at('08:00'))).sent.map((m) => [m.to, m.title])).toEqual([['phone-of-user-1', 'Take the pill'], ['phone-of-user-1', '4 new notifications'], ['phone-of-user-2', '4 new notifications']])
  })
})

describe('what a run costs', () => {
  it('a minute in which nothing falls due adds one read, however full the tables are', async () => {
    const w = world({ rows: fullDay(), settings: { [ME]: FULL_DAY } })
    await w.run(at('12:29'))
    expect(w.reads).toEqual(['interview_events'])
  })
  it('each table is read once in the minute its time comes, and not again in the next', async () => {
    const w = world({ rows: fullDay(), settings: { [ME]: FULL_DAY } })
    await w.run(at('07:59'))
    await w.run(at('08:00'))
    expect(w.reads.sort()).toEqual([
      'budgets', 'goals', 'health_logs', 'interview_events', 'job_applications', 'job_runs', 'learning_topics', 'milestones', 'recurring_rules', 'routines', 'tasks', 'transactions', 'water_logs', 'workouts',
    ])
    await w.run(at('08:01'))
    expect(w.reads).toEqual(['interview_events', 'job_runs'])
    await w.run(at('20:00'))
    expect(w.reads.sort()).toEqual(['budgets', 'habit_logs', 'habit_pauses', 'habits', 'interview_events', 'job_runs', 'recurring_rules', 'transactions'])
  })
  it('the number of reads does not grow with the number of people', async () => {
    const phones = Array.from({ length: 150 }, (_, i) => `person-${i}`)
    const w = world({ rows: { tasks: phones.map((user_id) => task({ user_id })) }, phones })
    const { stats } = await w.run(at('08:00'))
    expect(stats.smart).toBe(150)
    expect(w.reads.length).toBeLessThan(12)
  })
  it('reads only what someone needs: no workouts on a rest day, no spending without a budget, no health log without its reminders', async () => {
    const w = world({ rows: fullDay(), settings: { [ME]: { workout_plan: { 3: 'rest' } } } })
    w.tables.budgets = []
    await w.run(at('08:00'))
    for (const table of ['workouts', 'routines', 'transactions', 'health_logs', 'water_logs']) expect(w.reads).not.toContain(table)
  })
})

describe('when something goes wrong', () => {
  it('a table that cannot be read silences its own category only, which is told a minute later', async () => {
    const w = world({ rows: { tasks: [task()], recurring_rules: [bill()], learning_topics: [topic()] } })
    const { readRows } = w.db
    w.db.readRows = async (q) => (q.table === 'tasks' ? Promise.reject(new Error('timeout')) : readRows(q))
    const { titles, stats } = await w.run(at('08:00'))
    expect(titles).toEqual(['Rent is due today', 'Revise Graphs'])
    expect(stats).toMatchObject({ smart: 2, failed: 1 })
    expect(stats.smartAt).toBeUndefined() // so the next run looks at this time again
    w.db.readRows = readRows
    expect((await w.run(at('08:01'))).titles).toEqual(['Due today: A task'])
  })
  it('habits whose logs cannot be read are not "still to do"', async () => {
    const w = world({ rows: { habits: [habit({ id: 'h' })], habit_logs: [habitLog({ habit_id: 'h' })] } })
    const { readRows } = w.db
    w.db.readRows = async (q) => (q.table === 'habit_logs' ? Promise.reject(new Error('timeout')) : readRows(q))
    expect((await w.run(at('20:00'))).sent).toEqual([])
    expect(w.notifications).toEqual([])
  })
  it('one that could not be saved is tried again; a failed push is not, so it can never arrive twice', async () => {
    const w = world({ rows: { tasks: [task()] } })
    const { insertNotification } = w.db
    w.db.insertNotification = async () => { throw new Error('db down') }
    expect((await w.run(at('08:00'))).stats).toMatchObject({ smart: 0, failed: 1 })
    w.db.insertNotification = insertNotification
    expect((await w.run(at('08:01'))).titles).toEqual(['Due today: A task'])

    const p = world({ rows: { tasks: [task()] } })
    const down = await runReminders({ db: p.db, push: { send: async () => { throw new Error('Expo down') } }, core, nowMs: at('08:00') })
    expect(down).toMatchObject({ smart: 1, pushErrors: 1 })
    expect(await p.runs(at('08:01'), at('08:20'))).toEqual([])
    expect(p.notifications).toHaveLength(1)
  })
  it('after an outage it is still told up to 15 minutes late, and then left to the apps', async () => {
    const late = async (time) => { const w = world({ rows: { tasks: [task()] } }); w.lastSmartAt = at('07:30'); return (await w.run(at(time))).titles }
    expect(await late('08:14')).toEqual(['Due today: A task'])
    expect(await late('08:15')).toEqual([])
  })
  it('settings that cannot be read are that person’s problem only: the next runs still start from where this one stopped', async () => {
    const w = world({ rows: { tasks: [task({ user_id: 'user-2' })] }, phones: [ME, 'user-2'], settings: { [ME]: { notification_settings: { get smart() { throw new Error('unreadable') } } } } })
    expect((await w.run(at('08:00'))).stats).toMatchObject({ smart: 1, failed: 1, smartAt: iso(at('08:00')) })
    expect((await w.run(at('08:01'))).stats).toMatchObject({ smart: 0, duplicates: 0, failed: 1 })
    expect(w.reads).toEqual(['interview_events', 'job_runs']) // the tasks are not read again
  })
  it('a failure here never loses the reminders, and people whose settings make no sense do not stop the others', async () => {
    const w = world({ rows: { tasks: [task({ user_id: 'user-2' })] }, phones: [ME, 'user-2'], settings: { [ME]: { habit_prefs: { health_reminders: 'yes please' }, workout_plan: null, notification_settings: [], notification_prefs: null } } })
    expect((await w.run(at('08:00'))).stats).toMatchObject({ smart: 1, failed: 0 })
    w.db.listActiveReminders = async () => [{ id: 'r1', user_id: ME, kind: 'custom', title: 'Take the pill', remind_date: D, remind_time: '09:00', repeat: 'none', active: true, last_fired_on: null }]
    w.db.readRows = async () => { throw new Error('down') }
    const { stats, titles } = await w.run(at('09:00'))
    expect(titles).toEqual(['Take the pill'])
    expect(stats).toMatchObject({ fired: 1, smart: 0, failed: 1 })
  })
})

describe('interviews', () => {
  const START = at('15:30')
  it('one entered or moved inside the lead time is told at once', async () => {
    const w = world({ rows: { job_applications: [ACME] } })
    expect(await w.runs(at('14:00'), at('15:00'), 5)).toEqual([])
    w.tables.interview_events.push(interview({ scheduled_at: iso(START), updated_at: iso(at('15:03')) }))
    expect(await w.runs(at('15:04'), at('15:29'))).toEqual([['15:04', 'Interview: Acme · Round 2']])
  })
  it('one that moves away before its heads-up is told at the new time only', async () => {
    const w = world({ rows: { job_applications: [ACME], interview_events: [interview()] } })
    expect(await w.runs(at('14:00'), at('14:25'), 5)).toEqual([])
    Object.assign(w.tables.interview_events[0], { scheduled_at: iso(at('18:00')), updated_at: iso(at('14:26')) })
    expect(await w.runs(at('14:27'), at('18:30'))).toEqual([['17:00', 'Interview: Acme · Round 2']])
  })
  it('changing its notes does not tell it again', async () => {
    const w = world({ rows: { job_applications: [ACME], interview_events: [interview()] } })
    expect(await w.runs(at('14:29'), at('14:40'))).toHaveLength(1)
    w.tables.interview_events[0].updated_at = iso(at('14:45'))
    expect(await w.runs(at('14:41'), at('15:29'))).toEqual([])
  })
  it('its application is counted once when it also has a follow-up today', async () => {
    const w = world({ rows: { job_applications: [application({ id: 'acme', followup_date: D })], interview_events: [interview({ scheduled_at: iso(at('09:00')) })] } })
    expect((await w.run(at('08:00'))).titles).toEqual(['Interview: Acme · Round 2', 'Follow up with Acme'])
  })
  it('a longest lead of two days is honoured, and someone else’s short one is not stretched by it', async () => {
    const rows = { job_applications: [ACME, application({ id: 'globex', user_id: 'user-2', company: 'Globex' })], interview_events: [interview(), interview({ user_id: 'user-2', application_id: 'globex' })] }
    const w = world({ rows, phones: [ME, 'user-2'], settings: { [ME]: { notification_settings: { lead_minutes: 2880 } } } })
    expect((await w.run(START - 2880 * MIN)).sent.map((m) => m.to)).toEqual(['phone-of-user-1'])
    expect(w.notifications[0].body).toBe('Starts 2026-11-11 at 3:30 PM')
    expect((await w.run(START - 60 * MIN)).sent.map((m) => m.to)).toEqual(['phone-of-user-2'])
  })
})

describe('the times the server looks at', () => {
  it('sourceTimes lists every time at which something can fall due, so no source is ever missed', () => {
    const w = fullDay()
    const names = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, w[table] ?? []]))
    const ctx = { nowMs: at('06:00'), tz: IST, settings: notificationSettings({}), prefs: {}, user: FULL_DAY }
    const times = sources.sourceTimes(ctx)
    const all = sourceCandidates({ ...names, healthLogs: healthLogsWithDrinks(w.health_logs, w.water_logs) }, ctx)
    expect(new Set(all.map((c) => c.kind))).toEqual(new Set(sources.SOURCE_KINDS.filter((k) => k !== 'log')))
    for (const c of all) if (c.dueMs > 0 && !c.key.startsWith('src:interview:')) expect(times[c.kind], c.key).toContain(c.dueMs)
  })
  it('nothing is listed for a category that is off, or when smart notifications are off', () => {
    const ctx = { nowMs: at('06:00'), tz: IST, settings: notificationSettings({}), prefs: { health: false, task: false }, user: FULL_DAY }
    expect(Object.keys(sources.sourceTimes(ctx))).toEqual(['habit', 'workout', 'job', 'bill', 'study', 'goal'])
    expect(sources.sourceTimes({ ...ctx, settings: notificationSettings({ smart: false }) })).toEqual({})
  })
})

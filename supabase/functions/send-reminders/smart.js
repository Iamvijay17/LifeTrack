// Smart notifications for people whose apps are closed: tasks due, habits left, bills, interviews, goals and the rest. What to say, when and under which key
// are the apps' own rules (packages/core/src/notificationSources.js); this file decides whom to look at, what to read and what a lock hides. Pure like
// logic.js: everything is injected.
//  - Who: people with a phone registered, and only the categories they have on.
//  - When: a category's rows are read in the one run in which its time comes, not every minute. An interview has a time of its own, so one narrow query a
//    run finds those about to start.
//  - Once: the saved notification is the claim (its key is unique per person). Whoever saves it first tells the person: this run, another run, or an app.

/** After an outage something is still told this long after its time. What is older is left to the apps. */
export const SMART_WINDOW_MS = 15 * 60_000

const APPLICATION = 'company,status,followup_date,created_at'
const between = (column, from, to) => [['gte', column, from], ['lte', column, to]]
const read = (kind, name, table, ids, columns, filters) => ({ kind, name, table, ids, columns: `id,user_id,${columns}`, filters })
/** The days it is today for these people, earliest first: up to three at one moment, over all time zones. */
const daysOf = (people) => [...new Set(people.map((p) => p.today))].sort()

/** The interviews that could need their heads-up now. */
export const interviewRead = (ids, nowMs, leadMinutes) =>
  read('job', 'interviews', 'interview_events', ids, 'application_id,round_name,scheduled_at,status,updated_at', [
    ['eq', 'status', 'scheduled'],
    ['gt', 'scheduled_at', new Date(nowMs).toISOString()],
    ['lte', 'scheduled_at', new Date(nowMs + leadMinutes * 60_000).toISOString()],
  ])

/**
 * What to read for the people something is due for. Each read has PostgREST's operators in its filters ([operator, column, value]). They only narrow: the
 * shared rules decide, so a row too many changes nothing. A read nobody needs is left out.
 */
export function smartReads(due, { addDays, monthStart, weekday, BILL_NOTICE_DAYS }) {
  const days = daysOf(due)
  const [first, last] = [days[0], days[days.length - 1]]
  const ids = (kind, wanted = () => true) => due.filter((p) => p.kinds.has(kind) && wanted(p)).map((p) => p.id)
  const planned = ids('workout', ({ user, today }) => (user.workout_plan?.[weekday(today)] ?? 'rest') !== 'rest')
  const interviews = due.flatMap((p) => p.interviews)
  return [
    read('task', 'tasks', 'tasks', ids('task'), 'title,status,priority,due_date,start_time,created_at', [['in', 'status', '(pending,in_progress)'], ['lte', 'due_date', last]]),
    read('habit', 'habits', 'habits', ids('habit'), 'name,frequency,days_of_week,weekly_target,start_date,archived_at,rest_days,created_at', [['is', 'archived_at', null]]),
    // An "X times a week" habit is due until the logs of the week reach its target. Whatever day a week starts on, six days either way hold all of it.
    read('habit', 'habitLogs', 'habit_logs', ids('habit'), 'habit_id,log_date,status', between('log_date', addDays(first, -6), addDays(last, 6))),
    read('habit', 'habitPauses', 'habit_pauses', ids('habit'), 'habit_id,start_date,end_date', [['lte', 'start_date', last]]),
    read('workout', 'workouts', 'workouts', planned, 'name,workout_date,status', between('workout_date', first, last)),
    read('workout', 'routines', 'routines', planned, 'name', []),
    read('job', 'applications', 'job_applications', ids('job'), APPLICATION, between('followup_date', first, last)),
    read('job', 'companies', 'job_applications', [...new Set(interviews.map((e) => e.user_id))], APPLICATION, [['in', 'id', `(${interviews.map((e) => e.application_id)})`]]),
    read('bill', 'recurringRules', 'recurring_rules', ids('bill'), 'type,amount_paise,category,note,frequency,next_date,end_date,active,created_at', [
      ['eq', 'type', 'expense'], ['eq', 'active', true], ...between('next_date', first, addDays(last, BILL_NOTICE_DAYS)),
    ]),
    read('bill', 'budgets', 'budgets', ids('bill'), 'month,category,amount_paise', between('month', monthStart(first), monthStart(last))),
    read('study', 'topics', 'learning_topics', ids('study'), 'name,revision_dates,archived,created_at', [['eq', 'archived', false], ['ov', 'revision_dates', `{${days}}`]]),
    // Every active goal, whatever its date: a milestone counts only while its goal is active.
    read('goal', 'goals', 'goals', ids('goal'), 'title,status,due_date,created_at', [['eq', 'status', 'active']]),
    read('goal', 'milestones', 'milestones', ids('goal'), 'goal_id,title,due_date,done,created_at', [['eq', 'done', false], ...between('due_date', first, addDays(last, 1))]),
    // Seven days for the weekly recap; everything else about health asks only about today.
    read('health', 'healthLogs', 'health_logs', ids('health', (p) => !p.closed.includes('health')), 'log_date,sleep_minutes,weight_kg,water_ml', between('log_date', addDays(first, -6), last)),
    read('health', 'waterLogs', 'water_logs', ids('health', (p) => !p.closed.includes('health') && !p.closed.includes('nutrition')), 'log_date,amount_ml', between('log_date', first, last)),
  ].filter((r) => r.ids.length)
}

/** What was spent this month, for the people (`ids`) who have a budget to hold it against. */
export function spendingRead(due, ids, { monthStart, monthEnd }) {
  const days = daysOf(due)
  const month = between('txn_date', monthStart(days[0]), monthEnd(days[days.length - 1]))
  return read('bill', 'transactions', 'transactions', ids, 'type,txn_date,amount_paise,category', [['eq', 'type', 'expense'], ...month])
}

/** When an interview's heads-up falls due: the lead time before it starts, or when it was entered or moved if that was later. */
const headsUpMs = (e, leadMinutes) => Math.max(Date.parse(e.scheduled_at) - leadMinutes * 60_000, Date.parse(e.updated_at))

/**
 * Raises what has fallen due since the last run that got through this (`db.lastSmartAt`, at most SMART_WINDOW_MS back), and adds it to `created` with the
 * words its push may use.
 *
 * Locks: a module locked by name says nothing (only Health still says bedtime and winding down, which go by the clock alone). With the whole-app lock
 * everything is told, but no push shows what a lockable module holds, and Finance, which a locked session cannot read, is not spelled out in the inbox either.
 *
 * @returns true when all of it was dealt with, so the next run can start from here.
 */
export async function smartNotifications({ db, core, settings, phones, zoneOf, nowMs, stats, created }) {
  const people = []
  for (const id of await phones()) {
    try {
      const user = settings.get(id) ?? {}
      const ctx = { nowMs, tz: zoneOf(user), settings: core.notificationSettings(user.notification_settings), prefs: user.notification_prefs ?? {}, user }
      if (ctx.settings.smart) people.push({ id, user, ctx, today: core.todayStr(ctx.tz, new Date(nowMs)), times: core.sourceTimes(ctx) })
    } catch {
      stats.failed++ // one person's unreadable settings never stop the others, and looking again would not help
    }
  }
  const withJobs = people.filter((p) => core.categoryEnabled(p.ctx.prefs, 'job'))
  const longest = Math.max(0, ...withJobs.map((p) => p.ctx.settings.lead_minutes))
  const upcoming = withJobs.length ? await db.readRows(interviewRead(withJobs.map((p) => p.id), nowMs, longest)) : []

  /** Whoever has something that fell due after `since`. */
  const look = (since) => {
    const fresh = (ms) => ms > since && ms <= nowMs
    return people
      .map((p) => ({
        ...p,
        kinds: new Set(Object.keys(p.times).filter((kind) => p.times[kind].some(fresh))),
        interviews: upcoming.filter((e) => e.user_id === p.id && fresh(headsUpMs(e, p.ctx.settings.lead_minutes))),
      }))
      .filter((p) => p.kinds.size || p.interviews.length)
  }
  let since = nowMs - SMART_WINDOW_MS
  if (!look(since).length) return true // most runs end here
  since = Math.max(since, (await db.lastSmartAt()) ?? 0)
  let due = look(since)
  if (!due.length) return true

  const security = await db.listSecurity(due.map((p) => p.id)) // when this cannot be read nobody is told anything; the next run tries again
  due = due
    .map((p) => {
      const lock = security.get(p.id)
      const on = Boolean(lock?.app_lock_enabled)
      const closed = on && lock.lock_scope === 'modules' ? (lock.locked_modules ?? []) : []
      const open = (kind) => kind === 'health' || !closed.includes(core.SOURCE_MODULES[kind])
      return { ...p, closed, wholeApp: on && lock.lock_scope !== 'modules', kinds: new Set([...p.kinds].filter(open)), interviews: open('job') ? p.interviews : [] }
    })
    .filter((p) => p.kinds.size || p.interviews.length)
  if (!due.length) return true

  const rows = {} // name → person → rows
  const unread = new Set() // categories whose rows could not be read: that is not "nothing there", so they wait for the next run
  const load = async ({ kind, name, ...query }) => {
    try {
      const byPerson = new Map()
      for (const r of await db.readRows(query)) {
        if (!byPerson.has(r.user_id)) byPerson.set(r.user_id, [])
        byPerson.get(r.user_id).push(r)
      }
      rows[name] = byPerson
    } catch {
      unread.add(kind)
      stats.failed++
    }
  }
  const of = (name, p) => rows[name]?.get(p.id) ?? []
  // The key of a category's budget names the category, so behind the app lock only the month's own budget is looked at.
  const budgetsOf = (p) => of('budgets', p).filter((b) => !p.wholeApp || !b.category)
  await Promise.all(smartReads(due, core).map(load))
  const budgeting = due.filter((p) => p.kinds.has('bill') && (p.user.monthly_budget_paise > 0 || budgetsOf(p).length))
  if (budgeting.length) await load(spendingRead(due, budgeting.map((p) => p.id), core))

  let done = !unread.size
  for (const p of due) {
    try {
      const looked = (kind) => !unread.has(kind) && (p.kinds.has(kind) || (kind === 'job' && p.interviews.length > 0))
      const prefs = { ...p.ctx.prefs }
      for (const kind of core.SOURCE_KINDS) if (!looked(kind)) prefs[kind] = false
      const applications = new Map([...of('applications', p), ...of('companies', p)].map((a) => [a.id, a])) // both reads can hold the same one
      const data = {
        tasks: of('tasks', p),
        habits: of('habits', p),
        habitLogs: of('habitLogs', p),
        habitPauses: of('habitPauses', p),
        workouts: of('workouts', p),
        routines: of('routines', p),
        interviews: p.interviews,
        applications: [...applications.values()],
        recurringRules: of('recurringRules', p),
        budgets: budgetsOf(p),
        transactions: of('transactions', p),
        topics: of('topics', p),
        goals: of('goals', p),
        milestones: of('milestones', p),
        healthLogs: p.closed.includes('health') ? null : core.healthLogsWithDrinks(of('healthLogs', p), of('waterLogs', p)),
      }
      for (const c of core.dueCandidates(core.sourceCandidates(data, { ...p.ctx, prefs }), nowMs)) {
        // It fell due before `since`, so an earlier run has told it. A budget has no time of its own, and the interviews were picked above.
        if (c.dueMs > 0 && c.dueMs <= since && !c.key.startsWith('src:interview:')) continue
        const { title, body } = p.wholeApp ? core.lockedText(c) : c
        const row = await db.insertNotification({ user_id: p.id, kind: c.kind, title: title.slice(0, 200), body, link: c.link, priority: c.priority, dedupe_key: c.key })
        if (!row) {
          stats.duplicates++
          continue
        }
        stats.smart++
        created.push(p.wholeApp && core.SOURCE_MODULES[c.kind] ? { ...row, ...core.lockedPush(c) } : row)
      }
    } catch {
      stats.failed++ // the others go on; the next run looks at this person again
      done = false
    }
  }
  return done
}

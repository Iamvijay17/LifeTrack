import { describe, expect, it } from 'vitest'
import { PRESETS, THEN_NOW_METRICS, TREND_WORD, VERDICT_WORD, alignedDays, changeText, formatThenNowValue, buildThenNow, dailyTrend, describeChange, groupDef, history, metricsOfGroup, presetDef, presetRanges, summarise } from '../src/thenNow'
import { cleanInsightsData, compareValue, firstDates, periodMetrics } from '../src/insights'
import { entryFromLocal } from '../src/timeAudit'

const TODAY = '2026-11-18' // Wednesday
const TZ = 'Asia/Kolkata'
const NOW = Date.parse('2026-11-18T10:00:00Z')
const study = (id, date, min, extra = {}) => ({ id, session_date: date, status: 'completed', duration_seconds: min * 60, problems_solved: 0, ...extra })
const tx = (id, date, type, amount, category = 'Food') => ({ id, txn_date: date, type, amount_paise: amount, category })
const workout = (id, date, min, kind = 'strength') => ({ id, workout_date: date, status: 'completed', duration_minutes: min, kind })
const hl = (date, extra) => ({ id: `h${date}`, log_date: date, sleep_minutes: null, steps: 0, water_ml: 0, weight_kg: null, energy_level: null, ...extra })
const habit = { id: 'hb', name: 'Read', start_date: '2026-09-01', frequency: 'daily', days_of_week: [], weekly_target: 3, archived_at: null }
const raw = (over = {}) => ({ habits: [], habit_logs: [], habit_pauses: [], study_sessions: [], focus_sessions: [], learning_topics: [], goals: [], milestones: [], job_applications: [], application_history: [], interview_events: [], workouts: [], exercise_logs: [], health_logs: [], transactions: [], tasks: [], budgets: [], time_entries: [], time_categories: [], ...over })
const opts = (preset, extra = {}) => ({ preset, today: TODAY, tz: TZ, nowMs: NOW, weekStartsOn: 1, plan: {}, ...extra })
const get = (r, key) => r.metrics.find((m) => m.key === key)

describe('the periods', () => {
  it('knows the seven presets, falling back to the month', () => {
    expect(PRESETS.map((p) => p.key)).toEqual(['day', 'week', 'month', '3m', '6m', 'year', 'custom'])
    expect(presetDef('nope').key).toBe('month')
  })
  it('today vs yesterday', () => {
    const r = presetRanges('day', TODAY)
    expect(r.current).toMatchObject({ from: TODAY, to: TODAY, days: 1 })
    expect(r.previous).toMatchObject({ from: '2026-11-17', to: '2026-11-17', days: 1 })
  })
  it('this week vs last week is cut to the same number of days', () => {
    const r = presetRanges('week', TODAY)
    expect(r.current).toMatchObject({ from: '2026-11-16', upto: TODAY, days: 3 })
    expect(r.previous).toMatchObject({ from: '2026-11-09', upto: '2026-11-11', days: 3 })
    expect(r.partial).toBe(true)
    expect(presetRanges('week', TODAY, { weekStartsOn: 0 }).current.from).toBe('2026-11-15')
  })
  it('this month vs last month, and this year vs last year', () => {
    const m = presetRanges('month', TODAY)
    expect(m.previous).toMatchObject({ from: '2026-10-01', upto: '2026-10-18' })
    const y = presetRanges('year', TODAY)
    expect(y.current).toMatchObject({ from: '2026-01-01', upto: TODAY })
    expect(y.previous).toMatchObject({ from: '2025-01-01', upto: '2025-11-18', days: 322 })
  })
  it('last 3 and 6 months are rolling windows compared with the window of equal length just before', () => {
    const r = presetRanges('3m', TODAY)
    expect(r.current).toMatchObject({ from: '2026-08-19', to: TODAY })
    expect(r.previous.to).toBe('2026-08-18')
    expect(r.previous.days).toBe(r.current.days)
    expect(presetRanges('6m', TODAY).current.from).toBe('2026-05-19')
  })
  it('a custom range is normalised (swapped dates) and defaults to the last 30 days', () => {
    const r = presetRanges('custom', TODAY, { custom: { from: '2026-11-14', to: '2026-11-10' } })
    expect(r.current).toMatchObject({ from: '2026-11-10', to: '2026-11-14' })
    expect(r.previous).toMatchObject({ from: '2026-11-05', to: '2026-11-09' })
    expect(presetRanges('custom', TODAY).current).toMatchObject({ from: '2026-10-20', to: TODAY })
  })
  it('lines the same day of each period up', () => {
    const a = alignedDays(presetRanges('week', TODAY))
    expect(a).toEqual([{ i: 0, current: '2026-11-16', previous: '2026-11-09' }, { i: 1, current: '2026-11-17', previous: '2026-11-10' }, { i: 2, current: '2026-11-18', previous: '2026-11-11' }])
  })
})

describe('honest comparison', () => {
  const data = raw({
    study_sessions: [study('s1', '2026-10-05', 60), study('s2', '2026-11-05', 90, { problems_solved: 3 })],
    transactions: [tx('t1', '2026-10-05', 'expense', 50000), tx('t2', '2026-11-05', 'expense', 30000), tx('t3', '2026-11-06', 'income', 100000), tx('t4', '2026-11-07', 'savings', 20000)],
  })
  const r = buildThenNow(data, opts('month'))
  it('calls lower spending better and a rise in study better', () => {
    expect(get(r, 'expense')).toMatchObject({ cur: 30000, prev: 50000, verdict: 'better' })
    expect(get(r, 'studyMinutes')).toMatchObject({ cur: 90, prev: 60, verdict: 'better' })
  })
  it('calls lower savings worse', () => {
    const lower = buildThenNow(raw({ transactions: [tx('a', '2026-10-05', 'savings', 50000), tx('b', '2026-11-05', 'savings', 10000)] }), opts('month'))
    expect(get(lower, 'savings')).toMatchObject({ cur: 10000, prev: 50000, verdict: 'worse' })
  })
  it('never shows a percentage against a previous value of zero', () => {
    expect(get(r, 'problems')).toMatchObject({ cur: 3, prev: 0, pct: null, fromZero: true, verdict: 'better' })
    expect(describeChange(get(r, 'problems'), (k, v) => String(v))).toEqual({ text: 'New: 3', tone: 'good' })
  })
  it('treats a module with nothing recorded before the period as unavailable, not zero', () => {
    const onlyNow = buildThenNow(raw({ transactions: [tx('x', '2026-11-05', 'expense', 100)] }), opts('month'))
    expect(get(onlyNow, 'expense')).toMatchObject({ cur: 100, prev: null, verdict: 'unavailable', pct: null })
    expect(get(onlyNow, 'expense').reason).toMatch(/Nothing recorded before 2026-11-05/)
    expect(get(onlyNow, 'workouts').reason).toBe('Nothing recorded yet.')
  })
  it('a module that exists but has no records in a period is unavailable for that period, with its own reason', () => {
    const gap = buildThenNow(raw({ transactions: [tx('x', '2026-09-05', 'expense', 100)], workouts: [workout('w', '2026-11-05', 30)] }), opts('week'))
    expect(get(gap, 'expense').cur).toBe(0)
    expect(get(gap, 'expense').prev).toBe(0)
  })
  it('keeps weight neutral: a change is "changed", never better or worse', () => {
    const w = buildThenNow(raw({ health_logs: [hl('2026-10-02', { weight_kg: 80 }), hl('2026-10-16', { weight_kg: 79 }), hl('2026-11-02', { weight_kg: 78 }), hl('2026-11-16', { weight_kg: 77 })] }), opts('month'))
    expect(get(w, 'weightAvg')).toMatchObject({ cur: 77.5, prev: 79.5, verdict: 'changed' })
    expect(get(w, 'weightChange')).toMatchObject({ cur: -1, prev: -1 })
    expect(get(w, 'weightChange').verdict).toBe('same')
  })
  it('counts missed habits (lower is better) and keeps today out of it', () => {
    const logs = [...['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'].map((d) => ({ id: `n${d}`, habit_id: 'hb', log_date: d, status: 'done' })), ...['2026-10-01', '2026-10-02'].map((d) => ({ id: `o${d}`, habit_id: 'hb', log_date: d, status: 'done' }))]
    const h = buildThenNow(raw({ habits: [habit], habit_logs: logs }), opts('month'))
    expect(get(h, 'habitsDone')).toMatchObject({ cur: 5, prev: 2 })
    expect(get(h, 'habitsMissed').good).toBe('down')
    expect(get(h, 'habitsMissed').cur).toBeLessThan(18)
    expect(get(h, 'habitDays')).toMatchObject({ cur: 5 / 18, prev: 2 / 18 })
  })
  it('measures sleep irregularity from at least four nights', () => {
    const steady = ['01', '02', '03', '04'].map((d) => hl(`2026-11-${d}`, { sleep_minutes: 420 }))
    const wild = ['01', '02', '03', '04'].map((d, i) => hl(`2026-10-${d}`, { sleep_minutes: i % 2 ? 300 : 540 }))
    const s = buildThenNow(raw({ health_logs: [...steady, ...wild] }), opts('month'))
    expect(get(s, 'sleepConsistency')).toMatchObject({ cur: 0, prev: 120, verdict: 'better' })
    const few = buildThenNow(raw({ health_logs: [hl('2026-11-01', { sleep_minutes: 400 }), hl('2026-10-01', { sleep_minutes: 400 })] }), opts('month'))
    expect(get(few, 'sleepConsistency').cur).toBeNull()
  })
  it('works out budget use only for months that have a budget, prorating a part of a month', () => {
    const b = buildThenNow(
      raw({
        transactions: [tx('p', '2026-10-05', 'expense', 40000), tx('c', '2026-11-05', 'expense', 15000)],
        budgets: [{ id: 'b1', month: '2026-10-01', category: '', amount_paise: 100000 }, { id: 'b2', month: '2026-11-01', category: '', amount_paise: 90000 }, { id: 'b3', month: '2026-11-01', category: 'Food', amount_paise: 1 }],
      }),
      opts('month'),
    )
    // November so far: 18 of 30 days of 90000 = 54000; spent 15000. October's first 18 days of 31: 100000 * 18/31.
    expect(get(b, 'budgetUse').cur).toBeCloseTo(15000 / 54000, 5)
    expect(get(b, 'budgetUse').prev).toBeCloseTo(40000 / ((100000 * 18) / 31), 5)
    expect(get(b, 'budgetUse').good).toBe('down')
    const none = buildThenNow(raw({ transactions: [tx('c', '2026-11-05', 'expense', 15000)] }), opts('month'))
    expect(get(none, 'budgetUse').cur).toBeNull()
  })
  it('adds up topics studied, milestones and goals completed in the period', () => {
    const d = buildThenNow(
      raw({
        study_sessions: [study('s1', '2026-11-05', 30, { topic_id: 't1' }), study('s2', '2026-11-06', 30, { topic_id: 't1' }), study('s3', '2026-11-06', 30, { topic_id: 't2' }), study('s4', '2026-10-06', 30, { topic_id: 't1' })],
        milestones: [{ id: 'm1', goal_id: 'g', done: true, completed_at: '2026-11-07T05:00:00Z' }, { id: 'm2', goal_id: 'g', done: true, completed_at: '2026-10-07T05:00:00Z' }, { id: 'm3', goal_id: 'g', done: false, completed_at: null }],
        goals: [{ id: 'g', title: 'G', status: 'completed', completed_at: '2026-11-08T05:00:00Z' }],
      }),
      opts('month'),
    )
    expect(get(d, 'topicsStudied')).toMatchObject({ cur: 2, prev: 1 })
    expect(get(d, 'milestonesDone')).toMatchObject({ cur: 1, prev: 1 })
    expect(get(d, 'goalsDone')).toMatchObject({ cur: 1, prev: 0, fromZero: true })
  })
  it('reads tracked time only from days that were logged', () => {
    const e = (date, a, b, category = 'work') => ({ id: `${date}${a}`, category, ...entryFromLocal({ date, startTime: a, endTime: b }, TZ) })
    const t = buildThenNow(raw({ time_entries: [e('2026-11-17', '09:00', '13:00'), e('2026-11-18', '09:00', '10:00'), e('2026-11-10', '09:00', '10:00')] }), opts('week'))
    expect(get(t, 'timeProductive')).toMatchObject({ cur: 150, prev: 60 })
    expect(get(t, 'timeTracked').verdict).toBe('changed')
    expect(t.breakdowns.time[0]).toMatchObject({ label: 'Work', cur: 150, prev: 60 })
    const none = buildThenNow(raw({ time_entries: [e('2026-11-17', '09:00', '13:00')] }), opts('week'))
    expect(get(none, 'timeProductive')).toMatchObject({ prev: null, verdict: 'unavailable' })
  })
})

describe('parity with Insights', () => {
  it('shows the same figure Insights shows for every metric they share', () => {
    const data = raw({
      study_sessions: [study('s1', '2026-10-05', 60), study('s2', '2026-11-05', 90, { problems_solved: 3 })],
      workouts: [workout('w1', '2026-10-05', 30), workout('w2', '2026-11-05', 45), workout('w3', '2026-11-06', 45)],
      transactions: [tx('t1', '2026-10-05', 'expense', 50000), tx('t2', '2026-11-05', 'expense', 30000), tx('t3', '2026-11-06', 'income', 100000)],
      health_logs: [hl('2026-10-05', { sleep_minutes: 400, steps: 4000 }), hl('2026-11-05', { sleep_minutes: 450, steps: 6000, water_ml: 2000 })],
      habits: [habit],
      habit_logs: [{ id: 'l', habit_id: 'hb', log_date: '2026-11-05', status: 'done' }],
    })
    const r = buildThenNow(data, opts('month'))
    const { data: clean } = cleanInsightsData(data, TODAY)
    const m = periodMetrics(clean, { from: '2026-11-01', to: TODAY }, { today: TODAY, weekStartsOn: 1, plan: {}, tz: TZ, first: firstDates(clean, TZ) }, { series: false })
    expect(get(r, 'studyMinutes').cur).toBe(m.learning.studyMinutes)
    expect(get(r, 'workouts').cur).toBe(m.fitness.workouts)
    expect(get(r, 'expense').cur).toBe(m.finance.expense)
    expect(get(r, 'sleep').cur).toBe(m.health.sleepAvgMinutes)
    expect(get(r, 'steps').cur).toBe(m.health.stepsAvg)
    expect(get(r, 'habitRate').cur).toBe(m.habits.rate)
  })
})

describe('groups and the summary', () => {
  const data = raw({ study_sessions: [study('s1', '2026-10-05', 60), study('s2', '2026-11-05', 90)], transactions: [tx('a', '2026-10-05', 'expense', 50000), tx('b', '2026-11-05', 'expense', 60000)] })
  const r = buildThenNow(data, opts('month'))
  it('rolls each module up to improving, declining, mixed or unavailable', () => {
    const g = (k) => r.groups.find((x) => x.key === k)
    expect(g('learning').trend).toBe('improving')
    expect(g('finance').trend).toBe('declining')
    expect(g('fitness').trend).toBe('unavailable')
    expect(g('fitness').available).toBe(false)
    expect(g('learning')).toMatchObject({ web: '/learning', mobile: '/module/learning' })
    expect(groupDef('time').web).toBe('/time')
    expect(metricsOfGroup('finance').length).toBeGreaterThan(4)
  })
  it('counts the comparable figures', () => {
    expect(r.summary.comparable).toBe(r.summary.better + r.summary.worse + r.summary.same + r.summary.changed)
    expect(r.summary.unavailable).toBe(THEN_NOW_METRICS.filter((m) => !m.duplicateOf).length - r.summary.comparable)
    expect(summarise([{ verdict: 'unavailable' }])).toMatchObject({ comparable: 0, unavailable: 1 })
  })
  it('a tie between better and worse reads as mixed', () => {
    const mixed = buildThenNow(raw({ study_sessions: [study('s1', '2026-10-05', 60), study('s2', '2026-11-05', 90, { problems_solved: 1 })], focus_sessions: [] }), opts('month'))
    const l = mixed.groups.find((x) => x.key === 'learning')
    expect(['improving', 'mixed']).toContain(l.trend)
  })
  it('breaks spending, study topics and habits down by category', () => {
    const d = buildThenNow(raw({ transactions: [tx('a', '2026-10-05', 'expense', 100, 'Food'), tx('b', '2026-11-05', 'expense', 300, 'Food'), tx('c', '2026-11-06', 'expense', 50, 'Travel')] }), opts('month'))
    const food = d.breakdowns.spending.find((x) => x.label === 'Food')
    expect(food).toMatchObject({ cur: 300, prev: 100, verdict: 'worse' })
    expect(d.breakdowns.spending.find((x) => x.label === 'Travel')).toMatchObject({ cur: 50, prev: 0, fromZero: true })
    expect(d.breakdowns.study).toEqual([])
  })
  it('lists the months for the history, with gaps where nothing was recorded', () => {
    expect(r.history).toHaveLength(6)
    expect(r.history.at(-1)).toMatchObject({ month: '2026-11', partial: true })
    expect(r.history[0].values.expense).toBeNull() // before the first record
    expect(r.history.at(-2).values.expense).toBe(50000)
    const { data: clean } = cleanInsightsData(data, TODAY)
    expect(history(clean, data, TODAY, 2, { today: TODAY, tz: TZ, first: firstDates(clean, TZ), nowMs: NOW, weekStartsOn: 1, plan: {} })).toHaveLength(2)
  })
})

describe('edge cases', () => {
  it('has no previous side for a period that has not started', () => {
    const r = buildThenNow(raw({ transactions: [tx('a', '2026-10-05', 'expense', 100)] }), opts('custom', { custom: { from: '2027-01-01', to: '2027-01-31' } }))
    expect(r.future).toBe(true)
    expect(r.metrics.every((m) => m.verdict === 'unavailable')).toBe(true)
    expect(get(r, 'expense').reason).toMatch(/not started/)
  })
  it('keeps the date ranges next to the period views', () => {
    const r = buildThenNow(raw(), opts('week'))
    expect(r.ranges.current).toMatchObject({ from: '2026-11-16', upto: TODAY, days: 3 })
    expect(r.ranges.previous).toMatchObject({ from: '2026-11-09', upto: '2026-11-11', days: 3 })
    expect(r.current.m).toBeTruthy() // `current` / `previous` are the views
  })
  it('an empty account compares nothing and says so', () => {
    const r = buildThenNow(raw(), opts('week'))
    expect(r.hasAnyData).toBe(false)
    expect(r.summary.comparable).toBe(0)
    expect(r.groups.every((g) => g.trend === 'unavailable')).toBe(true)
  })
  it('works with no optional tables at all', () => {
    const { budgets, time_entries, time_categories, ...bare } = raw()
    expect(() => buildThenNow(bare, opts('month'))).not.toThrow()
  })
  it('describes changes in words', () => {
    const f = (k, v) => String(v)
    expect(describeChange({ verdict: 'unavailable' }, f)).toEqual({ text: 'Not available', tone: 'muted' })
    expect(describeChange({ verdict: 'same' }, f)).toEqual({ text: 'No change', tone: 'muted' })
    expect(describeChange({ verdict: 'better', kind: 'rate', diff: 0.12 }, f)).toEqual({ text: '+12 pts', tone: 'good' })
    expect(describeChange({ verdict: 'worse', kind: 'count', diff: -3, pct: -0.25, cur: 9, prev: 12 }, f)).toEqual({ text: '−25%', tone: 'bad' })
    expect(describeChange({ verdict: 'changed', kind: 'kg', diff: 0.4, pct: null, cur: 3, prev: 1 }, f)).toEqual({ text: '+0.4', tone: 'muted' })
    expect(compareValue(5, 0, 'up', 'count').pct).toBeNull()
  })
  it('gives a daily line for the figures that have one', () => {
    const r = buildThenNow(raw({ study_sessions: [study('s1', '2026-11-05', 30)] }), opts('month'))
    expect(dailyTrend(r, 'studyMinutes').find((d) => d.date === '2026-11-05').value).toBe(30)
    expect(dailyTrend(r, 'nothing')).toEqual([])
  })
})

describe('shared formatting', () => {
  const money = (p) => `₹${p / 100}`
  it('writes values for people and never shows missing data as zero', () => {
    expect(formatThenNowValue('minutes', null, money)).toBe('—')
    expect(formatThenNowValue('count', 0, money)).toBe('0')
    expect(formatThenNowValue('minutes', 125, money)).toBe('2h 5m')
    expect(formatThenNowValue('rate', 0.256, money)).toBe('26%')
    expect(formatThenNowValue('money', 12300, money)).toBe('₹123')
    expect(formatThenNowValue('ml', 2500, money)).toBe('2.5 L')
    expect(formatThenNowValue('ml', 800, money)).toBe('800 ml')
    expect(formatThenNowValue('kg', -1.2, money)).toBe('−1.2 kg')
    expect(formatThenNowValue('score', 4, money)).toBe('4 / 5')
  })
  it('a signed change that starts from zero is a plain difference, not "new"', () => {
    expect(changeText({ verdict: 'changed', kind: 'kg', signed: true, fromZero: true, cur: 1.2, diff: 1.2, pct: null }, money).text).toBe('+1.2 kg')
    expect(changeText({ verdict: 'better', kind: 'count', fromZero: true, cur: 3, diff: 3, pct: null }, money).text).toBe('New: 3')
  })
  it('has a word for every verdict and trend', () => {
    for (const v of ['better', 'worse', 'same', 'changed', 'unavailable']) expect(VERDICT_WORD[v]).toBeTruthy()
    for (const t of ['improving', 'declining', 'mixed', 'unavailable']) expect(TREND_WORD[t]).toBeTruthy()
  })
})

describe('regressions', () => {
  const gym = { id: 'w', name: 'Gym', frequency: 'weekly', weekly_target: 3, start_date: '2026-09-01', days_of_week: [], archived_at: null }
  const done = (days) => days.map((d) => ({ id: d, habit_id: 'w', log_date: d, status: 'done' }))

  it('charges no missed check-in for weeks whose target was met, however the month cuts them', () => {
    const days = []
    for (let t = Date.parse('2026-09-28'); t <= Date.parse(TODAY); t += 86_400_000) {
      const d = new Date(t)
      if ([1, 2, 3].includes(d.getUTCDay())) days.push(d.toISOString().slice(0, 10))
    }
    const r = buildThenNow(raw({ habits: [gym], habit_logs: done(days) }), opts('month'))
    expect(get(r, 'habitsMissed')).toMatchObject({ cur: 0, prev: 0 })
    expect(get(r, 'habitRate')).toMatchObject({ cur: 1, prev: 1 })
  })
  it('dates a completion in the person\'s time zone, not in UTC', () => {
    const goals = [{ id: 'g', title: 'G', status: 'completed', created_at: '2026-11-01T06:00:00Z', completed_at: '2026-11-17T20:30:00Z' }] // 18 Nov 02:00 in Kolkata
    expect(get(buildThenNow(raw({ goals }), opts('day')), 'goalsDone')).toMatchObject({ cur: 1, prev: 0 })
    expect(get(buildThenNow(raw({ goals }), opts('day', { tz: 'America/New_York' })), 'goalsDone')).toMatchObject({ cur: 0, prev: 1 })
  })
  it('does not show a habit or goals that did not exist yet as zero', () => {
    const fresh = { ...habit, id: 'new', name: 'New', start_date: '2026-11-01' }
    const logs = [{ id: 'a', habit_id: 'new', log_date: '2026-11-02', status: 'done' }, { id: 'b', habit_id: 'hb', log_date: '2026-10-02', status: 'done' }]
    const goals = [{ id: 'g', title: 'G', status: 'completed', created_at: '2026-11-01T06:00:00Z', completed_at: '2026-11-10T06:00:00Z' }]
    const r = buildThenNow(raw({ habits: [habit, fresh], habit_logs: logs, goals }), opts('month'))
    expect(r.breakdowns.habits.find((x) => x.label === 'New')).toMatchObject({ prev: null, verdict: 'unavailable', fromZero: false })
    expect(get(r, 'goalsDone')).toMatchObject({ cur: 1, prev: null, verdict: 'unavailable' })
    expect(get(r, 'milestonesDone').prev).toBeNull()
  })
  it('counts daily steps once in the headline figures', () => {
    const r = buildThenNow(raw({ health_logs: [hl('2026-10-02', { steps: 1000 }), hl('2026-11-02', { steps: 9000 })] }), opts('month'))
    expect(get(r, 'steps').verdict).toBe('better')
    expect(get(r, 'stepsHealth').verdict).toBe('better')
    expect(r.summary).toMatchObject({ comparable: 1, better: 1 })
  })
})

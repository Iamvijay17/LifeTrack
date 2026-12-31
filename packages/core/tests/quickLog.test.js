import { describe, expect, it } from 'vitest'
import { dateStrInTz, zonedToMs } from '@lifetrack/utils'
import {
  ALL_DAYS, MAX_ITEMS, MAX_SCHEDULED, QUICK_TYPES, actionId, addTime, addValue, buttonValues, categoryIdFor, changeType, dayTimes, defaultQuickLog, doneToday, loggedText, logOp,
  moveValue, newQuickLogId, normalizeQuickLog, normalizeQuickLogs, notificationContent, parseQuickAction, planAll, planItemSlots, quickActions, quickLogsOf, removeItem,
  removeTime, removeValue, setSkip, suggestAmounts, summary, toggleDay, upsertItem, validateQuickLog, valueLabel, valueOk, valueSlots,
} from '../src/quickLog'

const tz = 'Asia/Kolkata'
const TODAY = '2026-12-10' // Thursday
const at = (day, time) => zonedToMs(day, time, tz)
const hhmm = (ms) => new Date(ms + 5.5 * 3600_000).toISOString().slice(11, 16)
const water = (over = {}) => ({ ...defaultQuickLog('water', 'wtr001'), on: true, ...over })
const every = (e, over = {}) => water({ schedule: { mode: 'every', every: e, from: '09:00', to: '21:00', times: ['12:00'] }, ...over })
const log = (log_date, amount_ml, created_at = '') => ({ log_date, amount_ml, created_at })

describe('types and values', () => {
  it('has water, mood and sleep, each with usable defaults', () => {
    expect(QUICK_TYPES.map((t) => t.value)).toEqual(['water', 'mood', 'sleep'])
    for (const t of QUICK_TYPES) {
      expect(validateQuickLog(defaultQuickLog(t.value, 'abcd12'))).toEqual({})
      for (const v of t.values) expect(valueOk(t.value, v)).toBe(true)
    }
  })
  it('checks each value against its type', () => {
    expect(valueOk('water', 250)).toBe(true)
    expect(valueOk('water', 0)).toBe(false)
    expect(valueOk('water', 5001)).toBe(false)
    expect(valueOk('water', 2.5)).toBe(false)
    expect(valueOk('mood', 5)).toBe(true)
    expect(valueOk('mood', 6)).toBe(false)
    expect(valueOk('sleep', 7.5)).toBe(true)
    expect(valueOk('sleep', 7.25)).toBe(false)
    expect(valueOk('sleep', 17)).toBe(false)
    expect(valueOk('weight', 70)).toBe(false)
    expect(valueOk('water', 'abc')).toBe(false)
    expect(valueOk('water', '')).toBe(false)
  })
  it('labels the buttons', () => {
    expect(valueLabel('water', 250)).toBe('+250 ml')
    expect(valueLabel('mood', 4)).toBe('Good (4)')
    expect(valueLabel('sleep', 6.5)).toBe('6.5 h')
  })
  it('gives two buttons with Skip and three without', () => {
    expect(valueSlots({ skip: true })).toBe(2)
    expect(valueSlots({ skip: false })).toBe(3)
  })
})

describe('reading what is saved', () => {
  it('fills everything that is missing, and drops what cannot be an item', () => {
    expect(normalizeQuickLog({ id: 'abcd12', type: 'water' })).toMatchObject({ on: false, question: 'How much water did you drink?', values: [250, 500], skip: true, auto: false, days: ALL_DAYS, schedule: { mode: 'every', every: 60 } })
    for (const bad of [null, 'x', {}, { id: 'abcd12' }, { id: 'abcd12', type: 'weight' }, { id: 'A!', type: 'water' }, { id: 'ab', type: 'water' }]) expect(normalizeQuickLog(bad)).toBeNull()
  })
  it('keeps a good item as it is, and repairs the bad fields of a half-good one', () => {
    const good = water({ question: 'Water?', values: [100, 200], days: [1, 2, 3], skip: false, auto: true })
    expect(normalizeQuickLog(good)).toEqual(good)
    const messy = normalizeQuickLog({ id: 'abcd12', type: 'water', on: 'yes', question: '   ', values: [0, 250, 250, 'x', 9999, 300, 400], days: [9, -1, 'a'], schedule: { mode: 'weird', every: 17, from: '25:00', times: ['bad'] } })
    expect(messy).toMatchObject({ on: false, question: 'How much water did you drink?', values: [250, 300], days: ALL_DAYS, schedule: { mode: 'every', every: 60, from: '09:00', times: ['12:00'] } })
  })
  it('limits the number of values to the room on the notification', () => {
    expect(normalizeQuickLog({ id: 'abcd12', type: 'water', values: [100, 200, 300] }).values).toEqual([100, 200])
    expect(normalizeQuickLog({ id: 'abcd12', type: 'water', skip: false, values: [100, 200, 300, 400] }).values).toEqual([100, 200, 300])
  })
  it('turns "usual amounts" on for water only', () => {
    expect(normalizeQuickLog({ id: 'abcd12', type: 'water', auto: true }).auto).toBe(true)
    expect(normalizeQuickLog({ id: 'abcd12', type: 'mood', auto: true }).auto).toBe(false)
  })
  it('reads the list from the account, with unique ids and a cap', () => {
    expect(quickLogsOf({})).toEqual([])
    expect(quickLogsOf({ habit_prefs: { quick_logs: 'nope' } })).toEqual([])
    const list = quickLogsOf({ habit_prefs: { quick_logs: [{ id: 'abcd12', type: 'water' }, { id: 'abcd12', type: 'mood' }, { id: 'efgh34', type: 'mood' }] } })
    expect(list.map((i) => i.id)).toEqual(['abcd12', 'efgh34'])
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `item${String(i).padStart(2, '0')}`, type: 'water' }))
    expect(normalizeQuickLogs(many)).toHaveLength(MAX_ITEMS)
  })
  it('makes ids that are new and well formed', () => {
    const items = [{ id: 'aaaaaa' }]
    let n = 0
    const id = newQuickLogId(items, () => (n++ < 6 ? 0 : 0.5)) // first try collides with 'aaaaaa'
    expect(id).toMatch(/^[a-z0-9]{6}$/)
    expect(id).not.toBe('aaaaaa')
  })
})

describe('validation', () => {
  it('explains each problem', () => {
    expect(validateQuickLog(water({ question: '' }))).toHaveProperty('question')
    expect(validateQuickLog(water({ question: 'x'.repeat(81) }))).toHaveProperty('question')
    expect(validateQuickLog(water({ values: [] }))).toHaveProperty('values')
    expect(validateQuickLog(water({ values: [100, 200, 300] }))).toHaveProperty('values') // with Skip, only two fit
    expect(validateQuickLog(water({ values: [100, 200, 300], skip: false }))).toEqual({})
    expect(validateQuickLog(water({ values: [100, 100] }))).toHaveProperty('values')
    expect(validateQuickLog(water({ values: [0] }))).toHaveProperty('values')
    expect(validateQuickLog(water({ days: [] }))).toHaveProperty('days')
    expect(validateQuickLog(every(60, { schedule: { mode: 'every', every: 17, from: '09:00', to: '21:00', times: [] } }))).toHaveProperty('every')
    expect(validateQuickLog(every(60, { schedule: { mode: 'every', every: 60, from: '21:00', to: '09:00', times: [] } }))).toHaveProperty('to')
    expect(validateQuickLog(water({ schedule: { mode: 'times', times: [] } }))).toHaveProperty('times')
    expect(validateQuickLog(water({ schedule: { mode: 'times', times: ['9am'] } }))).toHaveProperty('times')
    expect(validateQuickLog({ type: 'weight' })).toHaveProperty('type')
  })
  it('lets water use "usual amounts" without a fixed list', () => {
    expect(validateQuickLog(water({ values: [], auto: true }))).toEqual({})
  })
})

describe('editing the buttons', () => {
  it('adds, removes and reorders values, and refuses what does not fit', () => {
    let i = water({ values: [250] })
    i = addValue(i, 500)
    expect(i.values).toEqual([250, 500])
    expect(addValue(i, 750)).toBe(i) // Skip is on: only two fit
    expect(addValue(i, 500)).toBe(i) // already there
    expect(addValue(i, 0)).toBe(i)
    expect(addValue(water({ values: [250] }), '300').values).toEqual([250, 300]) // typed text is fine
    expect(moveValue(i, 1, -1).values).toEqual([500, 250])
    expect(moveValue(i, 0, -1)).toBe(i)
    expect(moveValue(i, 1, 1)).toBe(i)
    expect(removeValue(i, 0).values).toEqual([500])
    expect(removeValue(i, 5)).toBe(i)
  })
  it('turning Skip off makes room for a third value, and on again drops it', () => {
    const three = addValue(setSkip(water(), false), 100)
    expect(three.values).toEqual([250, 500, 100])
    expect(setSkip(three, true).values).toEqual([250, 500])
  })
  it('keeps at least one day and one time', () => {
    const i = water({ days: [1] })
    expect(toggleDay(i, 1)).toBe(i)
    expect(toggleDay(i, 3).days).toEqual([1, 3])
    const t = water({ schedule: { mode: 'times', every: 60, from: '09:00', to: '21:00', times: ['08:00'] } })
    expect(removeTime(t, '08:00')).toBe(t)
    const two = addTime(t, '07:30')
    expect(two.schedule.times).toEqual(['07:30', '08:00'])
    expect(addTime(two, '07:30')).toBe(two)
    expect(addTime(two, 'nope')).toBe(two)
    expect(removeTime(two, '08:00').schedule.times).toEqual(['07:30'])
  })
  it('switching the type starts from that type, keeping the id, switch and days', () => {
    const m = changeType(water({ days: [1, 2] }), 'mood')
    expect(m).toMatchObject({ id: 'wtr001', type: 'mood', on: true, days: [1, 2], values: [3, 5], question: 'How are you feeling?' })
  })
  it('replaces, adds and removes items in order', () => {
    const a = water()
    const b = { ...water(), id: 'bbbb22', type: 'mood' }
    const list = upsertItem(upsertItem([], a), b)
    expect(list.map((i) => i.id)).toEqual(['wtr001', 'bbbb22'])
    expect(upsertItem(list, { ...a, question: 'Hi' })[0].question).toBe('Hi')
    expect(removeItem(list, 'wtr001').map((i) => i.id)).toEqual(['bbbb22'])
  })
  it('describes an item in one line', () => {
    expect(summary(water())).toBe('Every 60 min, 9:00 AM to 9:00 PM · +250 ml, +500 ml')
    expect(summary(water({ days: [1, 2], auto: true }))).toBe('Every 60 min, 9:00 AM to 9:00 PM · Mon Tue · your usual amounts')
    expect(summary({ ...defaultQuickLog('sleep', 'slp001') })).toBe('8:00 AM · 6.5 h, 7.5 h')
  })
})

describe('water amounts from history', () => {
  it('uses defaults with no history, then the most used sizes (smallest first)', () => {
    expect(suggestAmounts([], { today: TODAY })).toEqual([250, 500])
    const logs = [log('2026-12-09', 200), log('2026-12-08', 190), log('2026-12-07', 200), log('2026-12-06', 350), log('2026-12-05', 350), log('2026-12-04', 350), log('2026-12-03', 100)]
    expect(suggestAmounts(logs, { today: TODAY })).toEqual([200, 350])
  })
  it('breaks ties by recency, ignores old and silly entries, fills from defaults', () => {
    expect(suggestAmounts([log('2026-12-01', 300, 'a'), log('2026-12-09', 400, 'b')], { today: TODAY, count: 1 })).toEqual([400])
    expect(suggestAmounts([log('2026-10-01', 150), log('2026-12-11', 150), log('2026-12-09', 20), log('2026-12-09', 5000), null], { today: TODAY })).toEqual([250, 500])
    expect(suggestAmounts([log('2026-12-09', 250)], { today: TODAY })).toEqual([250, 500])
  })
  it('offers what is left when the goal is close', () => {
    expect(suggestAmounts([], { today: TODAY, goalMl: 3000, totalMl: 2850 })).toEqual([100, 150])
    expect(suggestAmounts([], { today: TODAY, goalMl: 3000, totalMl: 2980 })).toEqual([50])
    expect(suggestAmounts([], { today: TODAY, goalMl: 3000, totalMl: 500 })).toEqual([250, 500])
    expect(suggestAmounts([], { today: TODAY, goalMl: 0, totalMl: 500 })).toEqual([250, 500])
  })
  it('buttonValues takes the person’s list unless "usual amounts" is on', () => {
    expect(buttonValues(water({ values: [100, 300] }), { today: TODAY })).toEqual([100, 300])
    expect(buttonValues(water({ auto: true }), { today: TODAY, waterLogs: [log('2026-12-09', 150)] })).toEqual([150, 250])
    expect(buttonValues(defaultQuickLog('mood', 'abcd12'), { today: TODAY })).toEqual([3, 5])
  })
})

describe('when it fires', () => {
  const now = at(TODAY, '10:10')
  const user = (extra = {}) => ({ water_goal_ml: 3000, timezone: tz, ...extra })
  const slots = (item, o = {}) => planItemSlots({ nowMs: now, tz, item, user: user(), horizonDays: 1, ...o }).map(hhmm)

  it('every N minutes between from and to, never in the past', () => {
    expect(slots(every(60))).toEqual(['11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00'])
    expect(slots(every(30), { nowMs: at(TODAY, '08:00') })).toHaveLength(25)
  })
  it('at fixed times', () => {
    const it = water({ schedule: { mode: 'times', every: 60, from: '09:00', to: '21:00', times: ['08:00', '13:30', '22:15'] } })
    expect(slots(it)).toEqual(['13:30', '22:15'])
    expect(dayTimes(it)).toEqual(['08:00', '13:30', '22:15'])
  })
  it('carries on into the next days within the horizon', () => {
    const s = planItemSlots({ nowMs: now, tz, item: every(120), user: user(), horizonDays: 2 })
    expect(s.map(hhmm)).toEqual(['11:00', '13:00', '15:00', '17:00', '19:00', '21:00', '09:00', '11:00', '13:00', '15:00', '17:00', '19:00', '21:00'])
    expect(s.at(-1)).toBe(at('2026-12-11', '21:00'))
  })
  it('only on the chosen days (Sunday is 0)', () => {
    const fri = planItemSlots({ nowMs: now, tz, item: every(240, { days: [5] }), user: user(), horizonDays: 3 })
    expect(fri.every((ms) => ms >= at('2026-12-11', '00:00') && ms < at('2026-12-12', '00:00'))).toBe(true)
    expect(fri.length).toBeGreaterThan(0)
    expect(planItemSlots({ nowMs: now, tz, item: every(240, { days: [0] }), user: user(), horizonDays: 3 })).toEqual([]) // Sun 13th is beyond 3 days
  })
  it('is empty when it is off, and when the Health category is off', () => {
    expect(slots(every(60, { on: false }))).toEqual([])
    expect(planItemSlots({ nowMs: now, tz, item: every(60), user: user({ notification_prefs: { health: false } }) })).toEqual([])
    expect(planItemSlots({ nowMs: now, tz, item: every(60), user: user({ notification_prefs: { health: true } }) }).length).toBeGreaterThan(0)
    expect(planItemSlots({ nowMs: now, tz, item: { id: 'abcd12', type: 'weight', on: true }, user: user() })).toEqual([])
  })
  it('plans a week, so the reminders go on when the app is not opened', () => {
    expect(planItemSlots({ nowMs: now, tz, item: every(240), user: user() }).map((ms) => dateStrInTz(ms, tz)).at(-1)).toBe('2026-12-16')
  })
  it('stops for today once the answer is in, but still plans tomorrow', () => {
    const s = planItemSlots({ nowMs: now, tz, item: every(120), user: user(), done: true, horizonDays: 2 })
    expect(s.every((ms) => ms >= at('2026-12-11', '00:00'))).toBe(true)
    expect(s.length).toBeGreaterThan(0)
  })
  it('keeps out of quiet hours, including a window past midnight and one that is off', () => {
    const q = (quiet) => ({ notification_settings: { quiet } })
    const s = planItemSlots({ nowMs: at(TODAY, '08:00'), tz, item: every(60), user: user(q({ enabled: true, from: '13:00', to: '15:00' })), horizonDays: 1 }).map(hhmm)
    expect(s).not.toContain('13:00')
    expect(s).not.toContain('14:00')
    expect(s).toContain('12:00')
    expect(s).toContain('15:00')
    const night = planItemSlots({ nowMs: at(TODAY, '08:00'), tz, item: every(60), user: user(q({ enabled: true, from: '20:00', to: '07:00' })), horizonDays: 1 }).map(hhmm)
    expect(night.at(-1)).toBe('19:00')
    expect(planItemSlots({ nowMs: at(TODAY, '08:00'), tz, item: every(60), user: user(q({ enabled: false, from: '09:00', to: '22:00' })), horizonDays: 1 })).toHaveLength(13)
  })
  it('follows the person’s timezone, not the phone’s', () => {
    const ny = 'America/New_York'
    const item = every(120, { schedule: { mode: 'every', every: 120, from: '09:00', to: '11:00', times: ['12:00'] } })
    const s = planItemSlots({ nowMs: zonedToMs(TODAY, '08:00', ny), tz: ny, item, user: { timezone: ny }, horizonDays: 1 })
    expect(s).toEqual([zonedToMs(TODAY, '09:00', ny), zonedToMs(TODAY, '11:00', ny)])
  })
  it('respects a cap', () => {
    expect(planItemSlots({ nowMs: at(TODAY, '00:00'), tz, item: every(30), user: user(), horizonDays: 3, max: 10 })).toHaveLength(10)
  })
  it('plans every item together, soonest first, and caps the total', () => {
    const mood = { ...defaultQuickLog('mood', 'mood01'), on: true }
    const all = planAll({ nowMs: now, tz, user: user(), items: [every(120), mood] })
    expect(all.map((s) => s.atMs)).toEqual([...all.map((s) => s.atMs)].sort((a, b) => a - b))
    expect(all.filter((s) => s.type === 'mood').map((s) => hhmm(s.atMs))).toEqual(Array(7).fill('20:00'))
    expect(planAll({ nowMs: at(TODAY, '00:00'), tz, user: user(), items: Array.from({ length: 4 }, (_, i) => every(30, { id: `wtr00${i}` })) })).toHaveLength(MAX_SCHEDULED)
  })
  it('reads items from the account when none are given', () => {
    const u = user({ habit_prefs: { quick_logs: [{ id: 'abcd12', type: 'water', on: true }] } })
    expect(planAll({ nowMs: now, tz, user: u }).length).toBeGreaterThan(0)
    expect(planAll({ nowMs: now, tz, user: user() })).toEqual([])
  })
  it('skips today for the items whose answer is already in', () => {
    const mood = { ...defaultQuickLog('mood', 'mood01'), on: true }
    const u = user()
    const todayOnly = (ctx) => planAll({ nowMs: now, tz, user: u, items: [mood, every(120)], context: ctx }).filter((s) => s.atMs < at('2026-12-11', '00:00')).map((s) => s.type)
    expect(new Set(todayOnly({}))).toEqual(new Set(['mood', 'water']))
    expect(new Set(todayOnly({ healthLog: { mood: 4 } }))).toEqual(new Set(['water']))
    expect(new Set(todayOnly({ waterMl: 3000 }))).toEqual(new Set(['mood']))
  })
  it('knows when the day’s answer is in', () => {
    expect(doneToday('water', { goalMl: 3000, waterMl: 3000 })).toBe(true)
    expect(doneToday('water', { goalMl: 3000, waterMl: 2999 })).toBe(false)
    expect(doneToday('water', { goalMl: 0, waterMl: 9999 })).toBe(false) // no goal: never "done"
    expect(doneToday('mood', { healthLog: { mood: 1 } })).toBe(true)
    expect(doneToday('mood', { healthLog: { mood: null } })).toBe(false)
    expect(doneToday('sleep', { healthLog: { sleep_minutes: 0 } })).toBe(true)
    expect(doneToday('sleep', {})).toBe(false)
    expect(doneToday('weight', {})).toBe(false)
  })
})

describe('the notification and the tap', () => {
  it('builds the buttons: values then Skip, none opening the app', () => {
    const a = quickActions('water', [250, 500])
    expect(a.map((x) => [x.identifier, x.buttonTitle])).toEqual([['ql:water:250', '+250 ml'], ['ql:water:500', '+500 ml'], ['ql:skip', 'Skip']])
    expect(a.every((x) => x.options.opensAppToForeground === false)).toBe(true)
    expect(quickActions('water', [100, 200, 300], false)).toHaveLength(3)
    expect(quickActions('water', [100, 200, 300]).length).toBeLessThanOrEqual(3 + 1) // callers never pass more than valueSlots values
    expect(actionId('sleep', 7.5)).toBe('ql:sleep:7.5')
  })
  it('names a category by what is in it', () => {
    expect(categoryIdFor('water', [250, 500], true)).toBe('ql-water-250_500-s')
    expect(categoryIdFor('water', [250, 500], false)).toBe('ql-water-250_500-n')
  })
  it('asks the person’s own question', () => {
    const c = notificationContent(water({ question: 'Drink up?' }), { values: [250, 500], goalMl: 3000 })
    expect(c).toMatchObject({ title: 'Drink up?', categoryIdentifier: 'ql-water-250_500-s', data: { kind: 'quicklog', quickType: 'water', itemId: 'wtr001', link: '/nutrition' } })
    expect(c.body).toContain('3,000 ml')
    expect(notificationContent(defaultQuickLog('mood', 'abcd12'), { values: [3, 5] }).data.link).toBe('/health')
    expect(notificationContent(water(), { values: [250], goalMl: 0 }).body).not.toContain('Goal')
  })
  it('reads only our own buttons, and only values the type can log', () => {
    expect(parseQuickAction('ql:water:250')).toEqual({ kind: 'log', type: 'water', value: 250 })
    expect(parseQuickAction('ql:sleep:7.5')).toEqual({ kind: 'log', type: 'sleep', value: 7.5 })
    expect(parseQuickAction('ql:mood:4')).toEqual({ kind: 'log', type: 'mood', value: 4 })
    expect(parseQuickAction('ql:skip')).toEqual({ kind: 'skip' })
    for (const bad of ['ql:mood:9', 'ql:water:0', 'ql:water:99999', 'ql:water:-5', 'ql:water:', 'ql:weight:70', 'ql:sleep:7.25', 'water:add:250', 'expo.modules.notifications.actions.DEFAULT', '', null, undefined]) expect(parseQuickAction(bad)).toBeNull()
  })
  it('says what each log writes', () => {
    const w = logOp('water', 250, { date: TODAY, time: '10:10' })
    expect(w).toMatchObject({ kind: 'rpc', fn: 'log_water', args: { p_date: TODAY, p_ml: 250, p_time: '10:10' }, fallback: { fn: 'add_water' } })
    expect(logOp('mood', 4, { date: TODAY, time: '20:00' })).toEqual({ kind: 'upsert', table: 'health_logs', row: { log_date: TODAY, mood: 4 }, onConflict: 'user_id,log_date' })
    expect(logOp('sleep', 7.5, { date: TODAY, time: '08:00' }).row).toEqual({ log_date: TODAY, sleep_minutes: 450 })
    expect(() => logOp('weight', 70, { date: TODAY, time: '' })).toThrow()
  })
  it('confirms what was logged', () => {
    expect(loggedText('water', 250, { totalMl: 1750, goalMl: 3000 })).toEqual({ title: 'Logged 250 ml', body: '1,750 ml of 3,000 ml today.' })
    expect(loggedText('water', 250, { totalMl: 250, goalMl: 0 }).body).toBe('250 ml today.')
    expect(loggedText('water', 500, { totalMl: 3100, goalMl: 3000 }).body).toMatch(/reached/)
    expect(loggedText('water', 500, { totalMl: null, goalMl: 3000 })).toEqual({ title: 'Logged 500 ml', body: '' })
    expect(loggedText('mood', 4).title).toBe('Mood logged: Good')
    expect(loggedText('sleep', 7.5).title).toBe('Sleep logged: 7.5 h')
  })
})

import { describe, expect, it } from 'vitest'
import { WIDGET_TABLES, applyAction, buildSnapshot, parseAction, type WidgetRows } from '../src/features/widget/snapshot'
import { MOBILE_TABLES } from '../src/data/realtimeTables'
import { rowOf } from './rows'

const NOW = Date.parse('2026-12-23T06:00:00Z') // 11:30 in Kolkata
const D = '2026-12-23'
const rows = (over: Partial<WidgetRows> = {}): WidgetRows => ({ ...Object.fromEntries(WIDGET_TABLES.map((t) => [t, []])), ...over } as WidgetRows)
const task = (id: string, o = {}) => rowOf('tasks', { id, title: id, status: 'pending', due_date: D, start_time: null, priority: 'medium', category: 'Personal', ...o })
const habit = (id: string, o = {}) => rowOf('habits', { id, name: id, frequency: 'daily', start_date: '2026-12-01', archived_at: null, ...o })

describe('buildSnapshot', () => {
  it('a new account: nothing planned, no invented score', () => {
    expect(buildSnapshot(rows(), NOW)).toMatchObject({ today: D, items: [], done: 0, total: 0, waterMl: 0, score: null, streak: 0, theme: 'dark' })
  })
  it("lists today's tasks and habits, finished ones last, and nothing else", () => {
    const s = buildSnapshot(rows({
      tasks: [task('later', { start_time: '18:00:00' }), task('done', { status: 'done', completed_at: `${D}T05:00:00Z` }), task('tomorrow', { due_date: '2026-12-24' }), task('early', { start_time: '08:00:00' })],
      habits: [habit('read'), habit('gone', { archived_at: '2026-12-10T00:00:00Z' })],
    }), NOW)
    expect(s.items.map((i) => [i.kind, i.id, i.time, i.done])).toEqual([
      ['task', 'early', '8:00 AM', false], ['task', 'later', '6:00 PM', false], ['habit', 'read', null, false], ['task', 'done', null, true],
    ])
    expect([s.done, s.total]).toEqual([1, 4])
  })
  it('writes times on the clock the account chose, without the app being open', () => {
    const time = (appearance_prefs?: Record<string, unknown>) => buildSnapshot(rows({ tasks: [task('a', { start_time: '18:05:00' })], user_settings: [rowOf('user_settings', { appearance_prefs })] }), NOW).items[0]!.time
    expect([time({ time_format: '12h' }), time({ time_format: '24h' }), time({ time_format: 'auto' }), time()]).toEqual(['6:05 PM', '18:05', '6:05 PM', '6:05 PM'])
  })
  it("water is never less than the day's drinks, whatever health_logs says", () => {
    const water = [rowOf('water_logs', { log_date: D, amount_ml: 250 }), rowOf('water_logs', { log_date: D, amount_ml: 500 }), rowOf('water_logs', { log_date: '2026-12-22', amount_ml: 900 })]
    expect(buildSnapshot(rows({ water_logs: water, health_logs: [rowOf('health_logs', { log_date: D, water_ml: 100 })] }), NOW).waterMl).toBe(750)
    expect(buildSnapshot(rows({ water_logs: water }), NOW).waterMl).toBe(750)
    expect(buildSnapshot(rows({ water_logs: water, health_logs: [rowOf('health_logs', { log_date: D, water_ml: 2000 })] }), NOW).waterMl).toBe(2000)
  })
  it('the day follows the timezone of the account, not of the phone', () => {
    const at = Date.parse('2026-12-23T20:00:00Z') // already the 24th in Kolkata
    expect(buildSnapshot(rows({ user_settings: [rowOf('user_settings', { timezone: 'Asia/Kolkata' })] }), at).today).toBe('2026-12-24')
    expect(buildSnapshot(rows({ user_settings: [rowOf('user_settings', { timezone: 'America/New_York' })] }), at).today).toBe(D)
  })
  it('score covers 7 days, streak counts active days', () => {
    const s = buildSnapshot(rows({
      habits: [habit('read', { start_date: '2026-12-22' })],
      habit_logs: [rowOf('habit_logs', { habit_id: 'read', log_date: '2026-12-22', status: 'done' }), rowOf('habit_logs', { habit_id: 'read', log_date: D, status: 'done' })],
    }), NOW)
    expect(s).toMatchObject({ score: 100, streak: 2 })
    // One perfect and one missed finished day average 50. Today is still open, so it is not a miss (the progress rule in core/lifeScore).
    expect(buildSnapshot(rows({ habits: [habit('read', { start_date: '2026-12-21' })], habit_logs: [rowOf('habit_logs', { habit_id: 'read', log_date: '2026-12-21', status: 'done' })] }), NOW).score).toBe(50)
  })
  it('a paused habit is not asked for, and its paused days are not missed', () => {
    const habits = [habit('read', { start_date: '2026-12-19' })]
    const habit_logs = ['2026-12-19', '2026-12-20'].map((log_date) => rowOf('habit_logs', { habit_id: 'read', log_date, status: 'done' }))
    expect(buildSnapshot(rows({ habits, habit_logs }), NOW)).toMatchObject({ total: 1, score: 50 })
    const habit_pauses = [rowOf('habit_pauses', { habit_id: 'read', start_date: '2026-12-21', end_date: null })]
    expect(buildSnapshot(rows({ habits, habit_logs, habit_pauses }), NOW)).toMatchObject({ total: 0, score: 100 })
  })
  it('follows the theme chosen in settings', () => {
    expect((['light', 'dark', 'system'] as const).map((theme) => buildSnapshot(rows({ user_settings: [rowOf('user_settings', { theme })] }), NOW).theme)).toEqual(['light', 'dark', 'system'])
  })
  it('reads only tables the app watches for changes', () => { for (const t of WIDGET_TABLES) expect(MOBILE_TABLES).toContain(t) })
})

describe('applyAction', () => {
  const s = buildSnapshot(rows({ tasks: [task('a')], habits: [habit('h')] }), NOW)
  it('ticks and un-ticks one item and keeps the count right', () => {
    const on = applyAction(s, { type: 'toggle', kind: 'task', id: 'a', done: true, date: D })
    expect([on.items.find((i) => i.id === 'a')!.done, on.done]).toEqual([true, 1])
    expect(applyAction(on, { type: 'toggle', kind: 'task', id: 'a', done: false, date: D }).done).toBe(0)
    expect(applyAction(on, { type: 'toggle', kind: 'task', id: 'a', done: true, date: D })).toBe(on)
    expect(applyAction(s, { type: 'toggle', kind: 'habit', id: 'a', done: true, date: D })).toBe(s)
  })
  it('adds a drink', () => { expect(applyAction(s, { type: 'water', claim: 'c' }).waterMl).toBe(250) })
})

describe('parseAction', () => {
  it('accepts exactly our two actions', () => {
    expect(parseAction('ADD_WATER', { claim: 'x' })).toEqual({ type: 'water', claim: 'x' })
    expect(parseAction('TOGGLE', { kind: 'habit', id: 'h', done: true, date: D })).toEqual({ type: 'toggle', kind: 'habit', id: 'h', done: true, date: D })
  })
  it.each([
    [undefined, {}], ['ADD_WATER', {}], ['DELETE', { id: 'x' }], ['TOGGLE', undefined], ['TOGGLE', { kind: 'note', id: 'h', done: true, date: D }],
    ['TOGGLE', { kind: 'task', id: 5, done: true, date: D }], ['TOGGLE', { kind: 'task', id: 'h', done: 'yes', date: D }], ['TOGGLE', { kind: 'task', id: 'h', done: true }],
  ])('refuses %s %j', (name, data) => { expect(parseAction(name as any, data as any)).toBeNull() })
})

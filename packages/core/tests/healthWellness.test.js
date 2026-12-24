import { describe, expect, it } from 'vitest'
import { deleteLogNote, energyConsistency, healthCalendar, healthCandidates, healthReminders, healthRemindersProblem, keepTouched, moodBySleep, sleepDebt, sleepTotals, validateMainSleep, validateSession, waterByHour, waterHistory, wellnessPayload, wellnessSeries, wellnessToForm } from '../src/healthWellness'
import { dueCandidates, sourceCandidates, sourceTables } from '../src/notificationSources'
import { notificationSettings } from '../src/notifications'
import { zonedToMs } from '@lifetrack/utils'

const TODAY = '2026-11-30' // Monday
const night = (log_date, sleep_minutes, o = {}) => ({ log_date, sleep_minutes, bedtime: null, wake_time: null, water_ml: 0, ...o })
const nap = (o = {}) => ({ log_date: TODAY, kind: 'nap', start_time: '14:00', end_time: '14:30', duration_minutes: 30, notes: '', ...o })

describe('sleep sessions', () => {
  const logs = [night(TODAY, 480, { bedtime: '23:00:00', wake_time: '07:00:00' })]
  it('computes the duration, including overnight', () => {
    expect(validateSession(nap(), { logs }).duration_minutes).toBe(30)
    expect(validateSession(nap({ kind: 'custom', start_time: '23:30', end_time: '00:15' }), { logs: [] }).duration_minutes).toBe(45)
  })
  it('refuses overlaps with the night, other sessions and the next night, but allows touching ones', () => {
    expect(() => validateSession(nap({ start_time: '06:30', end_time: '08:00' }), { logs })).toThrow(/night/)
    expect(validateSession(nap({ start_time: '07:00', end_time: '08:00' }), { logs })).toBeTruthy()
    // 23:30 the evening before belongs to the night of the 30th
    expect(() => validateSession(nap({ log_date: '2026-11-29', start_time: '23:10', end_time: '23:40' }), { logs })).toThrow(/night/)
    const sessions = [{ id: 'a', ...nap() }]
    expect(() => validateSession(nap({ start_time: '14:15', end_time: '15:00' }), { sessions })).toThrow(/another sleep/)
    expect(validateSession(nap({ start_time: '14:15', end_time: '15:00' }), { sessions, id: 'a' })).toBeTruthy()
  })
  it('refuses missing or identical times', () => {
    expect(() => validateSession(nap({ end_time: '' }))).toThrow(/both/)
    expect(() => validateSession(nap({ end_time: '14:00' }))).toThrow(/identical/)
  })
  it('totals the night and the naps', () => {
    expect(sleepTotals(logs, [nap()]).get(TODAY)).toEqual({ main: 480, extra: 30, total: 510 })
  })
})

describe('sleep debt', () => {
  const run = (logs, sessions = []) => sleepDebt(logs, sessions, { goalMinutes: 480, today: TODAY })
  it('adds shortfalls, repays surplus only partly and with a daily cap, and skips unlogged days', () => {
    const r = run([night('2026-11-27', 360), night('2026-11-28', 360), night('2026-11-30', 720)])
    expect(r.week).toBe(240)
    expect(r.balance).toBe(180) // 120 + 120 - min(60, 240 / 2)
    expect(r.nights).toBe(3)
    expect(r.metGoal).toBe(1)
    expect(r.rows.at(-2).deficit).toBeNull()
  })
  it('counts naps toward a logged night but ignores a nap on a day with no night', () => {
    expect(run([night(TODAY, 420)], [nap({ duration_minutes: 60 })]).today).toBe(0)
    expect(run([], [nap()])).toMatchObject({ nights: 0, balance: null, week: null, today: null })
  })
})

describe('wellness', () => {
  it('sends only set ratings, or clears stored ones', () => {
    const blank = wellnessToForm(null)
    expect(wellnessPayload(blank)).toEqual({ notes: '' })
    expect(wellnessPayload({ ...blank, mood: '4', mood_tags: ['Calm'] })).toEqual({ mood: 4, mood_tags: ['Calm'], notes: '' })
    expect(wellnessPayload(blank, { mood: 2, mood_tags: ['Low'] })).toEqual({ mood: null, mood_tags: [], notes: '' })
  })
  it('says what else goes and what stays before a daily log is deleted', () => {
    expect(deleteLogNote({ mood: null, mood_tags: [], energy_level: 3 }, 0)).toBeUndefined()
    expect(deleteLogNote({ mood: null }, 750)).toMatch(/^The 750 ml from logged drinks stays/)
    expect(deleteLogNote({ mood: null, mood_tags: ['Calm'] }, 750)).toMatch(/^The mood check-in of this day is deleted too. The 750 ml/)
  })
  it('averages by week and month with gaps', () => {
    const logs = [night('2026-11-30', null, { mood: 4 }), night('2026-11-23', null, { mood: 2 }), night('2026-11-24', null, { mood: 3 })]
    expect(wellnessSeries(logs, { today: TODAY, periods: 3 }).map((r) => r.mood)).toEqual([null, 2.5, 4])
    expect(wellnessSeries(logs, { today: TODAY, by: 'month', periods: 1 })[0].mood).toBe(3)
  })
  it('needs five days for energy consistency and mood by sleep', () => {
    const logs = [1, 2, 3, 4, 5].map((i) => night(`2026-11-2${i}`, 300 + i * 40, { energy_level: 3, mood: i }))
    expect(energyConsistency(logs.slice(0, 4), { today: TODAY }).label).toBeNull()
    expect(energyConsistency(logs, { today: TODAY })).toMatchObject({ label: 'Steady', spread: 0 })
    expect(moodBySleep(logs.slice(0, 4)).enough).toBe(false)
    expect(moodBySleep(logs).bands.reduce((a, b) => a + b.days, 0)).toBe(5)
  })
})

describe('water and calendar', () => {
  it('distributes entries by hour and lists logged days', () => {
    const hours = waterByHour([{ log_date: TODAY, log_time: '09:15:00', amount_ml: 250 }, { log_date: TODAY, log_time: null, amount_ml: 500 }], { from: TODAY, to: TODAY })
    expect(hours[9].ml).toBe(250)
    expect(hours.reduce((a, h) => a + h.ml, 0)).toBe(250)
    expect(waterHistory([night(TODAY, null, { water_ml: 3000 }), night('2026-11-29', null, { water_ml: 1000 }), night('2026-11-28', null)], { goalMl: 3000, today: TODAY })).toMatchObject({ average: 2000, met: 1 })
  })
  it('levels only logged days', () => {
    const { levels } = healthCalendar([night(TODAY, 240, { mood: 1 })], [], 'sleep', {})
    expect(levels.get(TODAY)).toBe(3)
    expect(healthCalendar([night(TODAY, 240, { mood: 1 })], [], 'mood', {}).levels.get(TODAY)).toBe(1)
    expect(levels.size).toBe(1)
  })
})

describe('health reminders', () => {
  const tz = 'Asia/Kolkata'
  const user = (reminders, extra = {}) => ({ water_goal_ml: 3000, habit_prefs: { health_reminders: reminders }, ...extra })
  const at = (time) => zonedToMs(TODAY, time, tz)
  it('is off by default', () => {
    expect(healthCandidates({ healthLogs: [] }, { nowMs: at('12:00'), tz, user: {} })).toEqual([])
    expect(healthReminders({}).water.on).toBe(false)
  })
  it('raises only the current water slot, inside the active hours, until the goal is met', () => {
    const u = user({ water: { on: true, every: 120, from: '09:00', to: '13:00' } })
    const due = (time, logs = []) => dueCandidates(healthCandidates({ healthLogs: logs }, { nowMs: at(time), tz, user: u }), at(time)).map((c) => c.key)
    expect(due('08:59')).toEqual([])
    expect(due('11:30')).toEqual([`src:health:water:${TODAY}:11:00`])
    expect(due('16:00')).toEqual([])
    expect(due('11:30', [night(TODAY, null, { water_ml: 3000 })])).toEqual([])
  })
  it('skips the morning and weigh-in nudges once logged, and follows the category switch', () => {
    const u = user({ morning: { on: true }, weighin: { on: true, weekday: 1 }, bedtime: { on: true } })
    const keys = (logs) => healthCandidates({ healthLogs: logs }, { nowMs: at('12:00'), tz, user: u }).map((c) => c.key.split(':')[2])
    expect(keys([])).toEqual(['bedtime', 'morning', 'weighin'])
    expect(keys([night(TODAY, 400, { weight_kg: 70 })])).toEqual(['bedtime'])
    const settings = notificationSettings({})
    const all = (prefs) => sourceCandidates({ healthLogs: [] }, { nowMs: at('12:00'), tz, settings, prefs, user: u }).filter((c) => c.kind === 'health')
    expect(all({})).toHaveLength(3)
    expect(all({ health: false })).toEqual([])
    expect(sourceTables({}, settings)).toContain('health_logs')
  })
})

describe('regressions', () => {
  it('a night cannot be saved over a sleep already logged, so it is not counted twice', () => {
    const sessions = [{ id: 'a', ...nap({ kind: 'custom', start_time: '23:00:00', end_time: '06:00:00' }) }]
    const night_ = { log_date: TODAY, bedtime: '23:00', wake_time: '06:00' }
    expect(() => validateMainSleep(night_, sessions)).toThrow(/overlaps another sleep/)
    expect(() => validateMainSleep({ ...night_, bedtime: '06:00', wake_time: '09:00' }, sessions)).not.toThrow() // touching is fine
    expect(() => validateMainSleep({ ...night_, bedtime: '', wake_time: '' }, sessions)).not.toThrow()
    // a day that already overlaps can still have its other fields saved
    expect(() => validateMainSleep(night_, sessions, { bedtime: '23:00:00', wake_time: '06:00:00' })).not.toThrow()
  })
  it('a refreshed form keeps what was typed and updates the rest', () => {
    const before = { bedtime: '', water_ml: '0', tags: [] }
    expect(keepTouched({ bedtime: '23:00', water_ml: '0', tags: ['Calm'] }, before, { bedtime: '', water_ml: '250', tags: [] })).toEqual({ bedtime: '23:00', water_ml: '250', tags: ['Calm'] })
  })
  it('water hours that end before they start are refused', () => {
    const r = (water) => healthReminders({ habit_prefs: { health_reminders: { water } } })
    expect(healthRemindersProblem(r({ on: true, from: '14:00', to: '02:00' }))).toMatch(/Until/)
    expect(healthRemindersProblem(r({ on: true, from: '14:00', to: '14:00' }))).toMatch(/Until/)
    expect(healthRemindersProblem(r({ on: false, from: '14:00', to: '02:00' }))).toBeNull()
    expect(healthRemindersProblem(r({ on: true, from: '09:00', to: '21:00' }))).toBeNull()
  })
})

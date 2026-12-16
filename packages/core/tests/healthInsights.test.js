import { describe, expect, it } from 'vitest'
import { addDays, zonedToMs } from '@lifetrack/utils'
import {
  clockDiff,
  formatRecapChange,
  formatRecapValue,
  healthComparisons,
  healthNotices,
  healthRecap,
  healthRecapCandidates,
  healthRecapPrefs,
  insightGoals,
} from '../src/healthInsights'
import { sourceCandidates } from '../src/notificationSources'
import { notificationSettings } from '../src/notifications'

const TODAY = '2026-12-16' // Wednesday
const day = (ago) => addDays(TODAY, -ago)
const log = (ago, o = {}) => ({ log_date: day(ago), sleep_minutes: null, bedtime: null, wake_time: null, water_ml: 0, steps: 0, energy_level: null, weight_kg: null, ...o })
const range = (from, to, make) => Array.from({ length: to - from + 1 }, (_, i) => log(from + i, make(from + i)))
const rowOf = (recap, key) => recap.rows.find((r) => r.key === key)
const ids = (list) => list.map((x) => x.id)

describe('health recap', () => {
  const recap = (logs, o = {}) => healthRecap({ logs, ...o }, { today: TODAY, days: 7, sleepGoal: 450 })

  it('reports a value that was never logged as not available, not zero', () => {
    const r = recap([])
    expect(r.any).toBe(false)
    for (const row of r.rows) {
      expect(row.value).toBeNull()
      expect(row.diff).toBeNull()
      expect(formatRecapValue(row.kind, row.value, row.days)).toBe('Not available')
    }
  })

  it('compares with the period before only when both have three days', () => {
    const logs = [...range(0, 3, () => ({ sleep_minutes: 480 })), ...range(7, 9, () => ({ sleep_minutes: 420, energy_level: 3 }))]
    const r = recap([...logs, log(20, { sleep_minutes: 1 })])
    expect(rowOf(r, 'sleep')).toMatchObject({ value: 480, days: 4, previous: 420, previousDays: 3, diff: 60 })
    expect(formatRecapChange(rowOf(r, 'sleep'))).toBe('1h more than before')
    expect(rowOf(r, 'goal')).toMatchObject({ value: 4, days: 4, previous: 0, diff: null })
    expect(formatRecapValue('share', 4, 4)).toBe('4 of 4')
    expect(rowOf(r, 'energy')).toMatchObject({ value: null, previous: 3, diff: null })
    expect(formatRecapChange(rowOf(r, 'energy'))).toBeNull()
  })

  it('leaves today out of water and steps, and ignores zeros', () => {
    const logs = [log(0, { water_ml: 100, steps: 50 }), log(1, { water_ml: 2000, steps: 8000 }), log(2, { water_ml: 0, steps: 0 }), log(3, { water_ml: 3000 })]
    const r = recap(logs)
    expect(rowOf(r, 'water')).toMatchObject({ value: 2500, days: 2 })
    expect(rowOf(r, 'steps')).toMatchObject({ value: 8000, days: 1 })
  })

  it('averages bedtimes across midnight', () => {
    const logs = [log(0, { bedtime: '23:30:00' }), log(1, { bedtime: '00:30:00' }), log(2, { bedtime: '00:00:00' }), ...range(7, 9, () => ({ bedtime: '23:00' }))]
    const row = rowOf(recap(logs), 'bedtime')
    expect(row).toMatchObject({ value: '00:00', previous: '23:00', diff: 60 })
    expect(formatRecapChange(row)).toBe('1h later than before')
    expect(clockDiff('00:10', '23:50')).toBe(-20)
  })
})

describe('health notices', () => {
  const run = (logs, o = {}) => healthNotices({ logs }, { today: TODAY, sleepGoal: 450, waterGoal: 3000, ...o })
  const keys = (list) => list.map((n) => n.key)

  it('says nothing about an empty or unremarkable history', () => {
    expect(run([])).toEqual([])
    expect(run(range(0, 2, () => ({ sleep_minutes: 450 })))).toEqual([])
  })

  it('mentions short nights, or the goal being met', () => {
    const short = run(range(0, 4, () => ({ sleep_minutes: 400 })))
    expect(short).toMatchObject([{ key: 'short', tone: 'info' }])
    expect(short[0].text).toContain('5 of 5 logged nights')
    expect(run(range(0, 4, () => ({ sleep_minutes: 480 })))).toMatchObject([{ key: 'met', tone: 'good' }])
  })

  it('mentions a gap only for someone who has logged before', () => {
    expect(keys(run([log(5, { sleep_minutes: 480 })]))).toEqual(['gap'])
    expect(keys(run([log(2, { sleep_minutes: 480 })]))).toEqual([])
    expect(keys(run([log(5, { water_ml: 500 })]))).toEqual([])
  })

  it('notices a later bedtime, water below goal and higher stress against the weeks before', () => {
    const logs = [
      ...range(0, 6, (ago) => ({ bedtime: '00:30', stress: 4, water_ml: ago === 0 ? 5000 : 1000 })),
      log(7, { water_ml: 1000 }),
      ...range(8, 14, () => ({ bedtime: '23:00', stress: 2 })),
    ]
    const out = run(logs)
    expect(keys(out)).toEqual(['bedtime', 'water', 'stress'])
    expect(out[0].text).toContain('1h 30m later')
    expect(out[1].text).toContain('7 of the last 7')
  })

  it('has no water notice without a goal', () => {
    expect(run(range(1, 7, () => ({ water_ml: 100 })), { waterGoal: 0 })).toEqual([])
  })
})

describe('health comparisons', () => {
  const run = (logs, o = {}, ctx = {}) => healthComparisons({ logs, ...o }, { today: TODAY, days: 90, sleepGoal: 450, waterGoal: 3000, stepsGoal: 8000, ...ctx })

  it('needs five days on both sides', () => {
    const logs = [...range(1, 5, () => ({ sleep_minutes: 480, energy_level: 4 })), ...range(6, 9, () => ({ sleep_minutes: 300, energy_level: 2 }))]
    expect(run(logs)).toMatchObject({ items: [], checked: 0, nights: 9, ratedDays: 9 })
    const enough = run([...logs, log(10, { sleep_minutes: 300, energy_level: 2 })])
    expect(enough.checked).toBe(1)
    expect(enough.items[0]).toMatchObject({ id: 'sleep-goal:energy', diff: 2, a: { value: 4, days: 5 }, b: { value: 2, days: 5 } })
    expect(enough.items[0].text).toBe('Energy averaged 2 higher on days after a night at or above your sleep goal than on days after a shorter night.')
  })

  it('counts a small difference as checked but does not report it', () => {
    const logs = [...range(1, 5, () => ({ sleep_minutes: 480, energy_level: 3 })), ...range(6, 10, () => ({ sleep_minutes: 300, energy_level: 3 }))]
    expect(run(logs)).toMatchObject({ items: [], checked: 1, noticeable: 0 })
  })

  it('reads the effect of a workout day from the next morning', () => {
    // Workouts on every other day; the night after one (logged the following date) is an hour longer.
    const logs = range(0, 13, (ago) => ({ sleep_minutes: ago % 2 === 1 ? 480 : 420 }))
    const workouts = [2, 4, 6, 8, 10, 12].map((ago) => ({ workout_date: day(ago), status: 'completed' }))
    const item = run(logs, { workouts }).items.find((x) => x.id === 'workout:sleep')
    expect(item).toMatchObject({ diff: 60, a: { value: 480, days: 6 } })
    expect(item.title).toBe('Workouts and sleep that night')
    expect(item.text).toContain('on the night after days with a workout logged')
  })

  it('ignores skipped workouts and says nothing about workouts when none are readable', () => {
    const logs = range(0, 20, (ago) => ({ sleep_minutes: ago % 2 === 1 ? 480 : 420 }))
    const skipped = [2, 4, 6, 8, 10, 12].map((ago) => ({ workout_date: day(ago), status: 'skipped' }))
    expect(ids(run(logs, { workouts: skipped }).items)).not.toContain('workout:sleep')
    expect(ids(run(logs).items)).not.toContain('workout:sleep')
  })

  it('compares disturbances only across nights whose details were filled in', () => {
    const logs = [
      ...range(1, 5, () => ({ sleep_quality: 2, sleep_disturbances: ['Caffeine'] })),
      ...range(6, 10, () => ({ sleep_quality: 4, sleep_disturbances: [] })),
      ...range(11, 30, () => ({ sleep_disturbances: [] })),
    ]
    const item = run(logs).items.find((x) => x.id === 'disturbance:Caffeine:quality')
    expect(item).toMatchObject({ diff: -2, b: { days: 5 } })
    expect(item.text).toContain('lower')
  })

  it('leaves out records outside the window', () => {
    const logs = [...range(31, 35, () => ({ sleep_minutes: 480, energy_level: 4 })), ...range(36, 40, () => ({ sleep_minutes: 300, energy_level: 2 }))]
    expect(run(logs).checked).toBe(1)
    expect(run(logs, {}, { days: 30 })).toMatchObject({ checked: 0, nights: 0 })
  })

  it('reads goals from the settings', () => {
    expect(insightGoals({ habit_prefs: { sleep_goal_minutes: 480 }, water_goal_ml: 2500 })).toEqual({ sleepGoal: 480, waterGoal: 2500, stepsGoal: 0 })
  })
})

describe('weekly recap reminder', () => {
  const tz = 'Asia/Kolkata'
  const on = (o = {}) => ({ week_starts_on: 1, habit_prefs: { health_recap: { on: true, weekday: 3, ...o } } })
  const nights = range(0, 3, () => ({ sleep_minutes: 420 }))
  const run = (healthLogs, user, time = '10:00') => healthRecapCandidates({ healthLogs }, { nowMs: zonedToMs(TODAY, time, tz), tz, user })

  it('is off until switched on and defaults to the first day of the week', () => {
    expect(healthRecapPrefs({})).toEqual({ on: false, weekday: 1, time: '09:00' })
    expect(healthRecapPrefs({ week_starts_on: 0 }).weekday).toBe(0)
    expect(run(nights, {})).toEqual([])
  })

  it('is raised on the chosen day, with no health figures in it', () => {
    const [c] = run(nights, on())
    expect(c).toMatchObject({ key: `src:health:recap:${TODAY}`, kind: 'health', body: '', link: '/health?tab=insights', dueMs: zonedToMs(TODAY, '09:00', tz) })
    expect(run(nights, on({ weekday: 1 }))).toEqual([])
  })

  it('stays quiet without enough nights or without the logs (locked)', () => {
    expect(run(nights.slice(0, 2), on())).toEqual([])
    expect(run(null, on())).toEqual([])
    expect(run(undefined, on())).toEqual([])
  })

  it('comes through the notification sources only while the health category is on', () => {
    const user = on()
    const args = { nowMs: zonedToMs(TODAY, '10:00', tz), tz, user }
    const keys = (prefs) => sourceCandidates({ health_logs: nights, healthLogs: nights }, { ...args, settings: notificationSettings(prefs), prefs }).map((c) => c.key)
    expect(keys({})).toContain(`src:health:recap:${TODAY}`)
    expect(keys({ health: false })).not.toContain(`src:health:recap:${TODAY}`)
  })
})

import { describe, expect, it } from 'vitest'
import { zonedToMs } from '@lifetrack/utils'
import { notificationSettings } from '../src/notifications'
import { loggingCandidates, missingLogs } from '../src/logNudge'
import { dueCandidates, sourceCandidates, sourceTables } from '../src/notificationSources'

const TZ = 'Asia/Kolkata'
const D = '2026-11-11'
const at = (day, time) => zonedToMs(day, time, TZ)
const settings = notificationSettings({})
const txn = (day, o = {}) => ({ id: `t${day}`, type: 'expense', amount_paise: 100, txn_date: day, recurring_rule_id: null, ...o })
const food = (day) => ({ id: `f${day}`, log_date: day, name: 'Idli' })
const health = (day, o = {}) => ({ id: `h${day}`, log_date: day, water_ml: 0, steps: 0, sleep_minutes: null, ...o })
const run = (data, { nowMs = at(D, '20:30'), s = settings, prefs = {} } = {}) => loggingCandidates(data, { nowMs, tz: TZ, settings: s, prefs })

describe('missingLogs', () => {
  it('names only the modules you logged in during the last 7 days and have not logged today', () => {
    const data = { transactions: [txn('2026-11-09')], food: [food('2026-11-10'), food(D)], health: [] }
    expect(missingLogs(data, D).map((m) => m.id)).toEqual(['expenses']) // food is done today, health was never kept up
  })

  it('does not nag about a module you have not used for more than a week', () => {
    expect(missingLogs({ transactions: [txn('2026-11-01')], food: [], health: [] }, D)).toEqual([])
    expect(missingLogs({ transactions: [txn('2026-11-03')], food: [], health: [] }, D)).toEqual([]) // 8 days back is too old
    expect(missingLogs({ transactions: [txn('2026-11-04')], food: [], health: [] }, D).map((m) => m.id)).toEqual(['expenses']) // 7 days back is the oldest that counts
  })

  it('treats unknown rows (null: locked or not loaded) as unknown, never as nothing logged', () => {
    expect(missingLogs({ transactions: null, food: null, health: null }, D)).toEqual([])
    expect(missingLogs({ transactions: [txn('2026-11-10')], food: null, health: undefined }, D).map((m) => m.id)).toEqual(['expenses'])
    expect(missingLogs(undefined, D)).toEqual([])
  })

  it('does not count a charge posted from a recurring bill as logging an expense', () => {
    const auto = txn('2026-11-10', { recurring_rule_id: 'r1' })
    expect(missingLogs({ transactions: [auto] }, D)).toEqual([]) // not habitual: the only history is automatic
    const real = txn('2026-11-10')
    expect(missingLogs({ transactions: [real, txn(D, { id: 'auto', recurring_rule_id: 'r1' })] }, D).map((m) => m.id)).toEqual(['expenses']) // today has only the automatic one
  })

  it('counts a health row only when something was really recorded', () => {
    const past = health('2026-11-10', { water_ml: 500 })
    expect(missingLogs({ health: [past, health(D)] }, D).map((m) => m.id)).toEqual(['health']) // today's row has only defaults
    expect(missingLogs({ health: [past, health(D, { sleep_minutes: 420 })] }, D)).toEqual([])
    expect(missingLogs({ health: [health('2026-11-10')] }, D)).toEqual([]) // an all-default row in the past is not a habit
  })
})

describe('loggingCandidates', () => {
  const data = { transactions: [txn('2026-11-10')], food: [food('2026-11-10')], health: [health('2026-11-10', { steps: 3000 })] }

  it('is one digest at the evening time that expires at midnight', () => {
    const [c] = run(data)
    expect(c).toMatchObject({
      key: `src:log:${D}`,
      kind: 'habit',
      title: 'Still to log today',
      body: 'Expenses · Food · Health',
      link: '/finance',
      dueMs: at(D, '20:00'),
      expiresMs: at('2026-11-12', '00:00'),
    })
  })

  it('names the one thing that is missing and links straight to it', () => {
    const [c] = run({ ...data, transactions: [txn('2026-11-10'), txn(D)], health: [health('2026-11-10', { steps: 1 }), health(D, { steps: 10 })] })
    expect(c).toMatchObject({ title: 'Log today’s food', link: '/nutrition', body: 'You usually log it every day' })
  })

  it('says nothing once everything is logged', () => {
    expect(run({ transactions: [txn('2026-11-10'), txn(D)], food: [food('2026-11-10'), food(D)], health: [health(D, { mood: 4 }), health('2026-11-10', { mood: 3 })] })).toEqual([])
  })

  it('uses a new key each day, so tomorrow can raise it again', () => {
    const next = '2026-11-12'
    const [c] = run({ transactions: [txn(D)] }, { nowMs: at(next, '21:00') })
    expect(c.key).toBe(`src:log:${next}`)
  })

  it('is off with its own switch, with Smart notifications, and with the Habits category', () => {
    expect(run(data, { s: notificationSettings({ log_nudge: false }) })).toEqual([])
    expect(run(data, { s: notificationSettings({ smart: false }) })).toEqual([])
    expect(run(data, { prefs: { habit: false } })).toEqual([])
  })

  it('is on by default and stays on for old saved settings that never had the switch', () => {
    expect(notificationSettings({}).log_nudge).toBe(true)
    expect(notificationSettings({ morning: '07:00' }).log_nudge).toBe(true)
    expect(notificationSettings({ log_nudge: false }).log_nudge).toBe(false)
  })
})

describe('inside sourceCandidates', () => {
  const logData = { transactions: [txn('2026-11-10')], food: null, health: null }
  const candidates = (extra = {}, o = {}) => sourceCandidates({ logData, ...extra }, { nowMs: at(D, '20:30'), tz: TZ, settings, prefs: {}, ...o })

  it('is raised in the evening and not before', () => {
    expect(dueCandidates(candidates(), at(D, '20:30')).map((c) => c.key)).toContain(`src:log:${D}`)
    expect(dueCandidates(candidates(), at(D, '19:59')).map((c) => c.key)).not.toContain(`src:log:${D}`)
  })

  it('does not load its tables when it is switched off', () => {
    expect(sourceTables({}, settings)).toEqual(expect.arrayContaining(['food_logs', 'health_logs', 'transactions']))
    expect(sourceTables({}, notificationSettings({ log_nudge: false }))).not.toContain('food_logs')
    expect(sourceTables({ habit: false }, settings)).not.toContain('food_logs')
  })
})

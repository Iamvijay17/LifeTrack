import { describe, expect, it } from 'vitest'
import { zonedToMs } from '@lifetrack/utils'
import { chain, privateTablesFor, tablesFor, triggerSummary, validateWorkflow } from '../src/automation'
import { findOccurrences, planRun, sampleOccurrence } from '../src/automationEngine'

const TZ = 'Asia/Kolkata'
const TODAY = '2026-12-16'
const at = (time, date = TODAY) => zonedToMs(date, time, TZ)
const ctx = (time = '19:00') => ({ today: TODAY, tz: TZ, nowMs: at(time), weekStartsOn: 1 })
const wf = (trigger, actions = [{ kind: 'notify', config: { title: 'Hi' } }], activated = at('00:00', '2026-12-01')) => ({ id: 'w', name: 'R', activated_at: new Date(activated).toISOString(), graph: chain({ trigger, actions }) })
const log = (patch) => ({ id: 'h', log_date: TODAY, sleep_minutes: null, water_ml: 0, ...patch })
const short = { kind: 'sleep_short', config: { hours: 6 } }
const water = { kind: 'water_below', config: { time: '18:00' } }
const found = (w, healthLogs, c = ctx(), waterGoal = 3000) => findOccurrences(w, { healthLogs, waterGoal }, c)

describe('health triggers', () => {
  it('is valid, reads the health log and counts as private health data', () => {
    for (const trigger of [short, water]) {
      expect(validateWorkflow(wf(trigger)).errors).toEqual([])
      expect(tablesFor(wf(trigger))).toContain('health_logs')
      expect(privateTablesFor(wf(trigger))).toEqual(['health_logs'])
    }
    expect(validateWorkflow(wf({ kind: 'sleep_short', config: { hours: '' } })).ok).toBe(false)
    expect(triggerSummary('water_below', { time: '18:00' })).toBe('Water is under your goal at 6:00 PM')
  })

  it('starts once a day for a short night, including a logged zero', () => {
    expect(found(wf(short), [log({ sleep_minutes: 330 })]).map((o) => o.key)).toEqual([`sleep_short:${TODAY}`])
    expect(found(wf(short), [log({ sleep_minutes: 0 })])).toHaveLength(1)
    expect(found(wf(short), [log({ sleep_minutes: 360 })])).toHaveLength(0)
  })

  it('never treats a missing night as zero sleep, and ignores other days', () => {
    expect(found(wf(short), [])).toHaveLength(0)
    expect(found(wf(short), [log({ sleep_minutes: null })])).toHaveLength(0)
    expect(found(wf(short), [log({ sleep_minutes: 200, log_date: '2026-12-15' })])).toHaveLength(0)
  })

  it('checks water from the chosen time, against the goal or its own target', () => {
    const logs = [log({ water_ml: 900 })]
    expect(found(wf(water), logs, ctx('17:59'))).toHaveLength(0)
    expect(found(wf(water), logs).map((o) => o.key)).toEqual([`water_below:${TODAY}@18:00`])
    expect(found(wf(water), [log({ water_ml: 3000 })])).toHaveLength(0)
    expect(found(wf({ kind: 'water_below', config: { time: '18:00', target_ml: 800 } }), logs)).toHaveLength(0)
  })

  it('does not treat unlogged water or no goal as zero, and does not replay a time before it was switched on', () => {
    expect(found(wf(water), [])).toHaveLength(0)
    expect(found(wf(water), [log({ water_ml: 0 })])).toHaveLength(0)
    expect(found(wf(water), [log({ water_ml: 900 })], ctx(), 0)).toHaveLength(0)
    expect(found(wf(water, undefined, at('18:30')), [log({ water_ml: 900 })])).toHaveLength(0)
  })

  it('hands the figures to the actions', () => {
    const w = wf(water, [{ kind: 'create_task', config: { title: '{{water.left}} ml left of {{water.target}}' } }])
    const src = { healthLogs: [log({ water_ml: 900 })], waterGoal: 3000 }
    expect(planRun(w, findOccurrences(w, src, ctx())[0], src, ctx()).steps[1].effect.row.title).toBe('2,100 ml left of 3,000')
    const s = wf(short, [{ kind: 'create_reminder', config: { title: 'Slept {{sleep.hours}} h', due: 'today', time: '21:00' } }])
    const night = { healthLogs: [log({ sleep_minutes: 330 })] }
    expect(planRun(s, findOccurrences(s, night, ctx())[0], night, ctx()).steps[1].effect.row.title).toBe('Slept 5.5 h')
  })

  it('can be tried with no log, and says the sample is invented', () => {
    for (const trigger of [short, water]) expect(sampleOccurrence(wf(trigger), {}, ctx()).synthetic).toBe(true)
    expect(sampleOccurrence(wf(short), { healthLogs: [log({ sleep_minutes: 300 })] }, ctx())).toMatchObject({ synthetic: false, label: 'Slept 5h' })
  })
})

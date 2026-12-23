import { describe, expect, it } from 'vitest'
import { zonedToMs } from '@lifetrack/utils'
import { importFrom, importSummary, importedNote, isImported, isImportedSession, planImport, rememberImported, sleepBlocks, sleepByDay, valueOrigin, weightByDay } from '../src/healthImport'
import { addedCardioSteps, stepsForDay } from '../src/fitness'

const TZ = 'Asia/Kolkata'
const TODAY = '2026-12-20'
const at = (day, time, tz = TZ) => zonedToMs(day, time, tz)
const rec = (id, from, to, o = {}) => ({ id, start: at(...from), end: at(...to), source: 'watch', stages: 0, ...o })
const NIGHT = rec('n1', ['2026-12-19', '23:10'], [TODAY, '06:50'])
const FROM = { steps: '2026-11-21', sleep: '2026-11-21', weight: '2026-11-21' }
const plan = (read, o = {}) => planImport({ today: TODAY, tz: TZ, from: FROM, read, ...o })
const SLEEP = { bedtime: '23:10', wake_time: '06:50', sleep_minutes: 460 }
const napRow = (id, start_time, end_time, o = {}) => ({ id: `s-${id}`, log_date: TODAY, kind: 'nap', start_time: `${start_time}:00`, end_time: `${end_time}:00`, imported: { id, log_date: TODAY, start_time, end_time }, ...o })

describe('importFrom', () => {
  it('reads 30 days the first time, then goes back a week for late data', () => {
    expect(importFrom(TODAY)).toBe('2026-11-21')
    expect(importFrom(TODAY, '2026-12-19')).toBe('2026-12-13')
    expect(importFrom(TODAY, '2026-10-01')).toBe('2026-11-21')
    expect(importFrom(TODAY, '2027-01-05')).toBe('2026-12-14') // a phone clock that was ahead
  })
})

describe('where a value came from', () => {
  it.each([
    [null, 'empty'],
    [{ steps: 0 }, 'empty'],
    [{ steps: 5000 }, 'manual'],
    [{ steps: 5000, imported: { steps: 5000 } }, 'imported'],
    [{ steps: 6000, imported: { steps: 5000 } }, 'manual'],
    [{ steps: 0, imported: { steps: 5000 } }, 'cleared'],
  ])('steps %j is %s', (log, origin) => expect(valueOrigin(log, 'steps')).toBe(origin))
  it('compares what the database returns with what was sent', () => {
    expect(isImported({ weight_kg: '71.40', imported: { weight_kg: 71.4 } }, 'weight')).toBe(true)
    expect(isImported({ bedtime: '23:10:00', wake_time: '06:50:00', sleep_minutes: 460, imported: { sleep: SLEEP } }, 'sleep')).toBe(true)
    expect(valueOrigin({ sleep_minutes: 420 }, 'sleep')).toBe('manual') // a quick log stores only the length
  })
  it('names the imported values of a day', () => {
    expect(importedNote({ steps: 5, imported: { steps: 5 } })).toBe('Steps from Health Connect')
    expect(importedNote({ steps: 5, weight_kg: 70, ...SLEEP, imported: { steps: 5, weight_kg: 70, sleep: SLEEP } })).toBe('Steps, sleep and weight from Health Connect')
    expect(importedNote({ steps: 6, imported: { steps: 5 } })).toBeNull()
    expect(importedNote(undefined)).toBeNull()
  })
})

describe('sleep records', () => {
  it('files a night that crosses midnight under the day of waking up', () => {
    const days = sleepByDay([NIGHT], TZ)
    expect([...days.keys()]).toEqual([TODAY])
    expect(days.get(TODAY).main).toMatchObject({ start_time: '23:10', end_time: '06:50', minutes: 460 })
  })
  it('uses the account time zone for the day, whatever the instant is in UTC', () => {
    const r = [{ id: 'x', source: 'a', start: Date.parse('2026-12-19T17:40:00Z'), end: Date.parse('2026-12-20T01:20:00Z') }]
    expect(sleepByDay(r, 'Asia/Kolkata').get('2026-12-20').main).toMatchObject({ start_time: '23:10', end_time: '06:50' })
    expect(sleepByDay(r, 'America/Los_Angeles').get('2026-12-19').main).toMatchObject({ start_time: '09:40', end_time: '17:20' })
  })
  it('counts real time on the night the clocks change', () => {
    const NY = 'America/New_York'
    const r = [{ id: 'x', source: 'a', start: at('2026-10-31', '23:00', NY), end: at('2026-11-01', '07:00', NY) }]
    expect(sleepByDay(r, NY).get('2026-11-01').main.minutes).toBe(540)
  })
  it('believes one app per night: stages first, then the longest', () => {
    const phone = rec('p', ['2026-12-19', '22:00'], [TODAY, '08:00'], { source: 'phone' })
    expect(sleepBlocks([phone, NIGHT])).toEqual([{ id: 'p', start: phone.start, end: phone.end }])
    expect(sleepBlocks([phone, { ...NIGHT, stages: 12 }])).toEqual([{ id: 'n1', start: NIGHT.start, end: NIGHT.end }])
    expect(sleepBlocks([NIGHT, { ...NIGHT, id: 'copy', source: 'zzz' }])).toHaveLength(1)
  })
  it('joins a night with a short break, and keeps a long break as two sleeps', () => {
    const a = rec('a', ['2026-12-19', '22:00'], [TODAY, '02:00'])
    expect(sleepBlocks([a, rec('b', [TODAY, '02:40'], [TODAY, '06:00'])])).toHaveLength(1)
    const d = sleepByDay([a, rec('b', [TODAY, '04:00'], [TODAY, '06:30'])], TZ).get(TODAY)
    expect(d.main.id).toBe('a')
    expect(d.naps.map((n) => n.id)).toEqual(['b'])
  })
  it('a nap alone is not the night, but a short night is, and so is a day-time sleep after a night shift', () => {
    expect(sleepByDay([rec('nap', [TODAY, '14:00'], [TODAY, '15:30'])], TZ).get(TODAY)).toMatchObject({ main: null, naps: [{ id: 'nap' }] })
    expect(sleepByDay([rec('short', [TODAY, '03:00'], [TODAY, '05:00'])], TZ).get(TODAY).main.id).toBe('short')
    expect(sleepByDay([rec('shift', [TODAY, '09:00'], [TODAY, '16:00'])], TZ).get(TODAY).main.id).toBe('shift')
  })
  it('drops records that cannot be a sleep', () => {
    expect(sleepByDay([rec('tiny', [TODAY, '14:00'], [TODAY, '14:05']), rec('back', [TODAY, '05:00'], [TODAY, '04:00']), rec('days', ['2026-12-17', '05:00'], [TODAY, '05:00'])], TZ).size).toBe(0)
  })
})

describe('weight', () => {
  it('keeps the last weigh-in of each local day, to two decimals, and ignores impossible ones', () => {
    const w = weightByDay([{ time: at(TODAY, '21:00'), kg: 71.849999 }, { time: at(TODAY, '07:00'), kg: 71.2 }, { time: at('2026-12-19', '23:59'), kg: 72 }, { time: at(TODAY, '22:00'), kg: 0 }], TZ)
    expect(Object.fromEntries(w)).toEqual({ '2026-12-19': 72, [TODAY]: 71.85 })
  })
})

describe('planImport', () => {
  const steps = [{ date: TODAY, count: 8123.4 }, { date: '2026-12-19', count: 0 }]
  it('fills empty days, one entry per day', () => {
    const p = plan({ steps, sleep: [NIGHT], weight: [{ time: at(TODAY, '07:00'), kg: 71.4 }] })
    expect(p.days).toEqual([{ date: TODAY, steps: 8123, weight_kg: 71.4, sleep: SLEEP }])
    expect(p.counts).toEqual({ steps: 1, sleep: 1, weight: 1, naps: 0 })
    expect(p.kept).toEqual([])
  })
  it('a second sync of the same data writes nothing', () => {
    const logs = [{ log_date: TODAY, steps: 8123, bedtime: '23:10:00', wake_time: '06:50:00', sleep_minutes: 460, weight_kg: 71.4, imported: { steps: 8123, sleep: SLEEP, weight_kg: 71.4 } }]
    const nap = rec('nap', [TODAY, '14:00'], [TODAY, '14:40'])
    const p = plan({ steps, sleep: [NIGHT, nap], weight: [{ time: at(TODAY, '07:00'), kg: 71.4 }] }, { logs, sessions: [napRow('nap', '14:00', '14:40')], seen: { days: { [TODAY]: ['steps', 'sleep', 'weight'] }, naps: { nap: TODAY } } })
    expect(p).toMatchObject({ days: [], sessions: { save: [], remove: [] }, kept: [] })
  })
  it('leaves typed values alone and says which', () => {
    const p = plan({ steps, sleep: [NIGHT], weight: [{ time: at(TODAY, '07:00'), kg: 71.4 }] }, { logs: [{ log_date: TODAY, steps: 100, sleep_minutes: 400, weight_kg: 70 }] })
    expect(p.days).toEqual([])
    expect(p.kept.map((k) => k.field).sort()).toEqual(['sleep', 'steps', 'weight'])
  })
  it('leaves a cleared value and a deleted day cleared', () => {
    expect(plan({ steps }, { logs: [{ log_date: TODAY, steps: 0, imported: { steps: 5000 } }] })).toMatchObject({ days: [], kept: [] })
    expect(plan({ steps }, { seen: { days: { [TODAY]: ['steps'] } } }).days).toEqual([])
    expect(plan({ steps }, { seen: { days: { [TODAY]: ['weight'] } } }).days).toHaveLength(1)
  })
  it('refreshes imported steps upwards only', () => {
    const logs = (n) => [{ log_date: TODAY, steps: n, imported: { steps: n } }]
    expect(plan({ steps }, { logs: logs(5000) }).days).toEqual([{ date: TODAY, steps: 8123 }])
    expect(plan({ steps }, { logs: logs(9000) })).toMatchObject({ days: [], kept: [] })
  })
  it('a type that was not read, or a day outside the window, is not touched', () => {
    expect(plan({ steps: null, sleep: null, weight: null }).days).toEqual([])
    expect(plan({ steps: [{ date: '2026-11-20', count: 5 }, { date: '2026-12-21', count: 5 }] }).days).toEqual([])
  })
  it('adds naps with a fitting type, and skips one that overlaps a sleep the person logged', () => {
    const p = plan({ sleep: [NIGHT, rec('a', [TODAY, '14:00'], [TODAY, '14:20']), rec('b', [TODAY, '16:00'], [TODAY, '17:00']), rec('c', [TODAY, '20:00'], [TODAY, '20:45'])] },
      { sessions: [{ id: 'mine', log_date: TODAY, kind: 'nap', start_time: '16:30:00', end_time: '17:00:00', imported: null }] })
    expect(p.sessions.save.map((s) => [s.id, s.kind, s.duration_minutes])).toEqual([['a', 'short_nap', 20], ['c', 'custom', 45]])
  })
  it('keeps the person’s nap when the imported night would cover it', () => {
    const p = plan({ sleep: [NIGHT] }, { sessions: [{ id: 'mine', log_date: TODAY, kind: 'custom', start_time: '05:00:00', end_time: '06:00:00', imported: null }] })
    expect(p.days).toEqual([])
    expect(p.kept).toEqual([{ date: TODAY, field: 'sleep' }])
  })
  it('an imported nap gives way when its record becomes part of the night', () => {
    const p = plan({ sleep: [NIGHT] }, { sessions: [napRow('early', '05:00', '06:00')] })
    expect(p.days).toEqual([{ date: TODAY, sleep: SLEEP }])
    expect(p.sessions.remove).toEqual(['early'])
  })
  it('follows a nap whose record changed, but not one the person changed or deleted', () => {
    const longer = rec('nap', [TODAY, '14:00'], [TODAY, '15:00'])
    const sessions = [napRow('nap', '14:00', '14:40', { kind: 'custom' })]
    expect(plan({ sleep: [longer] }, { sessions }).sessions.save).toEqual([{ id: 'nap', log_date: TODAY, kind: 'custom', start_time: '14:00', end_time: '15:00', duration_minutes: 60 }])
    expect(plan({ sleep: [longer] }, { sessions: [{ ...sessions[0], end_time: '14:30:00' }] }).sessions.save).toEqual([])
    expect(plan({ sleep: [longer] }, { seen: { naps: { nap: TODAY } } }).sessions.save).toEqual([])
  })
  it('a nap missing from the source is not removed', () => {
    expect(plan({ sleep: [] }, { sessions: [napRow('nap', '14:00', '14:40')] }).sessions.remove).toEqual([])
  })
})

describe('after an import', () => {
  it('remembers what was imported, forgets what is too old to come back', () => {
    const logs = [{ log_date: TODAY, imported: { steps: 5, sleep: SLEEP } }, { log_date: '2026-12-18', imported: {} }]
    expect(rememberImported({ days: { '2026-10-01': ['steps'], '2026-12-10': ['steps'] }, naps: { old: '2026-10-01', gone: '2026-12-12' } }, { logs, sessions: [napRow('nap', '14:00', '14:40')], today: TODAY }))
      .toEqual({ days: { '2026-12-10': ['steps'], [TODAY]: ['steps', 'sleep'] }, naps: { gone: '2026-12-12', nap: TODAY } })
    expect(isImportedSession({ imported: null })).toBe(false)
  })
  it('says what was imported', () => {
    expect(importSummary()).toBe('Nothing new')
    expect(importSummary({ steps: 1 })).toBe('1 day of steps')
    expect(importSummary({ steps: 3, sleep: 2, weight: 1, naps: 1 })).toBe('3 days of steps, 2 nights, 1 weigh-in and 1 nap')
  })
})

describe('imported steps and cardio', () => {
  const run = [{ workout_date: TODAY, status: 'completed', kind: 'cardio', cardio_distance_km: 5 }]
  it('the cardio estimate is added to typed steps only: the phone already counted the run', () => {
    expect(stepsForDay({ steps: 9000 }, run, TODAY)).toBe(15500)
    const measured = { steps: 9000, imported: { steps: 9000 } }
    expect(stepsForDay(measured, run, TODAY)).toBe(9000)
    expect(addedCardioSteps(measured, run, TODAY)).toBe(0)
  })
})

import { MODULE_KEYS } from '@lifetrack/core/moduleLocks'
import { describe, expect, it, vi } from 'vitest'
import { createSnoozeAlerts, isSnoozeAlert, planSnoozeAlerts, type SnoozeAlert, type SnoozeInput } from '../src/features/notifications/snoozeAlerts'

const TZ = 'Asia/Kolkata'
const at = (time: string, day = '2026-12-24') => Date.parse(`${day}T${time}:00+05:30`)
const NOW = at('18:00')
const iso = (ms: number) => new Date(ms).toISOString()
const note = (id: string, o = {}) => ({ id, title: `Title ${id}`, body: 'Text', kind: 'task', link: '/planner', priority: 'normal', read_at: null, dismissed_at: null, snoozed_until: iso(at('19:00')), ...o })
const input = (rows: any[], o: Partial<SnoozeInput> = {}): SnoozeInput => ({ rows, tz: TZ, prefs: {}, notificationSettings: {}, covered: [], ...o })
const quiet = { quiet: { enabled: true, from: '22:00', to: '07:00', allow_urgent: true } }

describe('planSnoozeAlerts', () => {
  const ids = (rows: any[], o = {}, now = NOW) => planSnoozeAlerts(input(rows, o), now).map((a) => a.data.notificationId)

  it('one alert at the end of the snooze, with the notification’s own words and link', () => {
    expect(planSnoozeAlerts(input([note('a')]), NOW)).toEqual([{
      id: `snooze-a-${at('19:00')}`, atMs: at('19:00'), title: 'Title a', body: 'Text',
      data: { notificationId: 'a', kind: 'task', link: '/planner', priority: 'normal', snoozeEnded: true },
    }])
  })
  it('without a text, a usable link or a known priority it still works', () => {
    const [a] = planSnoozeAlerts(input([note('a', { body: null, link: 'https://example.com', priority: '?' })]), NOW)
    expect(a).toMatchObject({ body: '', data: { link: '/notifications', priority: 'normal' } })
  })
  it('none for what is not snoozed, has ended, was read or dismissed, or has an unreadable time', () => {
    expect(ids([
      note('never', { snoozed_until: null }), note('ended', { snoozed_until: iso(NOW - 1) }), note('now', { snoozed_until: iso(NOW) }),
      note('read', { read_at: iso(NOW) }), note('dismissed', { dismissed_at: iso(NOW) }), note('odd', { snoozed_until: 'soon' }), note('yes'),
    ])).toEqual(['yes'])
  })
  it('none for a category that is switched off', () => {
    expect(ids([note('a'), note('b', { kind: 'bill' })], { prefs: { task: false } })).toEqual(['b'])
  })
  it('in quiet hours it waits for their end, across midnight; an urgent one does not, unless that is off', () => {
    const night = { snoozed_until: iso(at('23:30')) }
    const plan = (n: any, settings: unknown, now = NOW) => planSnoozeAlerts(input([n], { notificationSettings: settings }), now).map((a) => a.atMs)
    const morning = at('07:00', '2026-12-25')
    expect(plan(note('a', night), quiet)).toEqual([morning])
    expect(plan(note('a', { ...night, priority: 'urgent' }), quiet)).toEqual([at('23:30')])
    expect(plan(note('a', { ...night, priority: 'urgent' }), { quiet: { ...quiet.quiet, allow_urgent: false } })).toEqual([morning])
    expect(plan(note('a', night), {})).toEqual([at('23:30')])
    expect(plan(note('a', night), quiet, at('23:45'))).toEqual([morning]) // looking at the app at night does not lose it
    expect(plan(note('a', night), quiet, morning)).toEqual([])
  })
  it('with a lock on its module it says no more than the push did; what the person wrote, and what no lock covers, keeps its words', () => {
    const say = (kind: string, covered: string[], dedupe_key: string | null = `src:${kind}:2026-12-24`) => {
      const [a] = planSnoozeAlerts(input([note('a', { kind, title: 'Rent is due tomorrow', body: '₹12,000', dedupe_key })], { covered }), NOW)
      return `${a.title}|${a.body}`
    }
    const full = 'Rent is due tomorrow|₹12,000'
    expect(say('bill', ['finance'])).toBe('Finance reminder|Open LifeTrack to see it')
    expect(say('job', ['jobs'])).toBe('Jobs reminder|Open LifeTrack to see it')
    expect(say('workout', ['fitness'])).toBe('Fitness reminder|Open LifeTrack to see it')
    expect(say('health', ['health'])).toBe('Rent is due tomorrow|') // the title is the person's own reminder, the figures are in the text
    expect(say('bill', ['health', 'jobs'])).toBe(full) // another module's lock
    expect(say('bill', [])).toBe(full)
    expect(say('task', MODULE_KEYS)).toBe(full)
    expect(say('bill', MODULE_KEYS, 'reminder:r1:2026-12-24')).toBe(full)
    expect(say('bill', MODULE_KEYS, null)).toBe(full)
  })
  it('keeps the first 40, soonest first', () => {
    const rows = Array.from({ length: 45 }, (_, i) => note(`n${i}`, { snoozed_until: iso(at('19:00') - i * 60_000) }))
    const plan = ids(rows)
    expect(plan).toHaveLength(40)
    expect(plan[0]).toBe('n44')
  })
})

function phone(allowed = true) {
  const os = new Map<string, SnoozeAlert>([['focus-end', { id: 'focus-end' } as SnoozeAlert]]) // another feature's
  const state = { allowed, now: NOW }
  const schedule = vi.fn(async (a: SnoozeAlert) => { os.set(a.id, a) })
  const make = () => createSnoozeAlerts({
    schedule, scheduled: async () => [...os.values()].map(({ id, data }) => ({ id, data })), cancel: async (id) => { os.delete(id) },
    canNotify: async () => state.allowed, now: () => state.now,
  })
  const planned = () => [...os.keys()].filter((id) => id !== 'focus-end')
  return { os, state, schedule, make, planned }
}
const idOf = (n: string, time = '19:00') => `snooze-${n}-${at(time)}`

describe('createSnoozeAlerts', () => {
  it('schedules once, moves with a new time, and is taken back when the notification no longer waits', async () => {
    const p = phone()
    const s = p.make()
    await s.start('ann')
    await s.sync(input([note('a')]))
    await s.sync(input([note('a')]))
    expect(p.schedule).toHaveBeenCalledTimes(1)
    expect(p.os.get(idOf('a'))!.data.owner).toBe('ann')
    await s.sync(input([note('a', { snoozed_until: iso(at('20:00')) })]))
    expect(p.planned()).toEqual([idOf('a', '20:00')])
    await s.sync(input([note('a', { snoozed_until: null })]))
    expect(p.planned()).toEqual([])
    expect(p.os.has('focus-end')).toBe(true)
    await s.sync(input([note('a')])) // snoozed again to a time it had before
    expect(p.planned()).toEqual([idOf('a')])
  })
  it('follows a text that changed meanwhile', async () => {
    const p = phone()
    const s = p.make()
    await s.start('ann')
    await s.sync(input([note('a', { title: '3 overdue tasks' })]))
    await s.sync(input([note('a', { title: '1 overdue task' })]))
    expect(p.planned()).toHaveLength(1)
    expect(p.os.get(idOf('a'))!.title).toBe('1 overdue task')
  })
  it('a lock that is switched on later also takes the words out of what is already planned', async () => {
    const p = phone()
    const s = p.make()
    const rows = [note('a', { kind: 'bill', title: 'Rent is due tomorrow', dedupe_key: 'src:bills-tomorrow:2026-12-25' })]
    await s.start('ann')
    await s.sync(input(rows))
    expect(p.os.get(idOf('a'))!.title).toBe('Rent is due tomorrow')
    await s.sync(input(rows, { covered: ['finance'] }))
    expect(p.planned()).toEqual([idOf('a')])
    expect(p.os.get(idOf('a'))!.title).toBe('Finance reminder')
  })
  it('quick changes end with the last one', async () => {
    const p = phone()
    const s = p.make()
    await Promise.all([s.start('ann'), s.sync(input([note('a')])), s.sync(input([])), s.sync(input([note('b')]))])
    expect(p.planned()).toEqual([idOf('b')])
  })
  it('after a restart it schedules again under the same id: Android may have dropped the alarm', async () => {
    const p = phone()
    const first = p.make()
    await first.start('ann')
    await first.sync(input([note('a')]))
    const second = p.make()
    await second.start('ann')
    expect(p.planned()).toEqual([idOf('a')]) // kept until the rows are here
    await second.sync(input([note('a')]))
    expect(p.schedule).toHaveBeenCalledTimes(2)
    expect(p.planned()).toEqual([idOf('a')])
  })
  it('not allowed: takes back what is there; allowed again: resync brings it back', async () => {
    const p = phone()
    const s = p.make()
    await s.resync() // nothing known yet
    await s.start('ann')
    await s.sync(input([note('a')]))
    p.state.allowed = false
    await s.resync()
    expect(p.planned()).toEqual([])
    p.state.allowed = true
    await s.resync()
    expect(p.planned()).toEqual([idOf('a')])
  })
  it('sign-out cancels all of them, and a late sync does not bring them back', async () => {
    const p = phone()
    const s = p.make()
    await s.start('ann')
    await s.sync(input([note('a')]))
    await s.signOut()
    await s.sync(input([note('a')]))
    await s.resync()
    expect([...p.os.keys()]).toEqual(['focus-end'])
  })
  it('the next person’s sign-in removes what someone else left, before anything has loaded', async () => {
    const p = phone()
    const s = p.make()
    await s.start('ann')
    await s.sync(input([note('a')]))
    p.os.set('snooze-x-1', { id: 'snooze-x-1', data: null } as unknown as SnoozeAlert)
    await s.start('ben')
    await s.resync() // must not use Ann's rows
    expect(p.planned()).toEqual([])
  })
  it('a failure of the phone does not block the next change', async () => {
    const p = phone()
    const s = p.make()
    await s.start('ann')
    p.schedule.mockRejectedValueOnce(new Error('no'))
    await expect(s.sync(input([note('a')]))).rejects.toThrow('no')
    await s.sync(input([note('a')]))
    expect(p.planned()).toEqual([idOf('a')])
  })
})

it('isSnoozeAlert reads untrusted data', () => {
  expect([{ snoozeEnded: true }, { snoozeEnded: 'yes' }, {}, null, 'x'].map(isSnoozeAlert)).toEqual([true, false, false, false, false])
})

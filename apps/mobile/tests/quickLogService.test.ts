import { describe, expect, it, vi } from 'vitest'
import { addDays, zonedToMs } from '@lifetrack/utils'
import { defaultQuickLog } from '@lifetrack/core/quickLog'
import { createQuickLogs, slotId, type DbResult, type DrinkRow, type QuickLogDeps, type SyncInput, type WaterAnswer } from '../src/features/quicklog/quickLogService'
import type { QuickItem } from '../src/features/quicklog/types'

const tz = 'Asia/Kolkata'
const NOW = zonedToMs('2026-12-10', '10:10', tz)
const water = (over: object = {}) => ({ ...defaultQuickLog('water', 'wtr001'), on: true, schedule: { mode: 'every', every: 60, from: '09:00', to: '21:00', times: ['12:00'] }, ...over })
const mood = (over: object = {}) => ({ ...defaultQuickLog('mood', 'mood01'), on: true, ...over })
const sleep = (over: object = {}) => ({ ...defaultQuickLog('sleep', 'slp001'), on: true, ...over }) as QuickItem
const user = (items: object[], extra: object = {}) => ({ timezone: tz, water_goal_ml: 3000, habit_prefs: { quick_logs: items }, ...extra })
const input = (items: object[], over: Partial<SyncInput> = {}, extra: object = {}): SyncInput => ({ user: user(items, extra), context: { waterMl: 0, healthLog: null }, waterLogs: [], ...over })
const ok = (health: WaterAnswer['health'] = { water_ml: 1750 }): DbResult<WaterAnswer> => ({ data: { entry: {}, health }, error: null })
const fine: DbResult<never> = { data: null, error: null }

function make(opts: { rpc?: QuickLogDeps['rpc']; upsert?: (t: string, r: any, c: string) => Promise<DbResult>; drinks?: QuickLogDeps['drinks']; user?: () => string | null; notify?: boolean; now?: () => number; sleep?: () => Promise<void> } = {}) {
  const m = new Map<string, string>()
  const scheduled = new Map<string, { atMs: number; content: any }>()
  const presented: { id: string; title: string; body: string }[] = []
  const dismissed: string[] = []
  const cancelled: string[] = []
  const categories = new Map<string, any[]>()
  const rpcCalls: { fn: string; args: any }[] = []
  const upserts: { table: string; row: any; onConflict: string }[] = []
  const storage = { getItem: async (k: string) => m.get(k) ?? null, setItem: async (k: string, v: string) => { m.set(k, v) }, removeItem: async (k: string) => { m.delete(k) } }
  const deps: QuickLogDeps = {
    schedule: async (content, atMs, id) => { scheduled.set(id, { atMs, content }) },
    cancel: async (ids) => { for (const id of ids) { cancelled.push(id); scheduled.delete(id) } },
    scheduled: async () => [`snooze-a-${NOW - 86_400_000}`, 'rest-timer', ...scheduled.keys()], // of other features too
    present: async (c, id) => { presented.push({ id, title: c.title, body: c.body }) },
    dismiss: async (id) => { dismissed.push(id) },
    defineCategory: async (id, actions) => { categories.set(id, actions) },
    storage,
    userId: async () => (opts.user ? opts.user() : 'me'),
    rpc: async (fn, args) => { rpcCalls.push({ fn, args }); return (opts.rpc ?? (async () => ok()))(fn, args) },
    upsert: async (table, row, onConflict) => { upserts.push({ table, row, onConflict }); return (opts.upsert ?? (async () => fine))(table, row, onConflict) },
    drinks: opts.drinks ?? (async () => ({ data: [], error: null })),
    canNotify: async () => opts.notify ?? true,
    now: opts.now ?? (() => NOW),
    sleep: opts.sleep ?? (async () => {}),
  }
  return { svc: createQuickLogs(deps), deps, storage, scheduled, presented, dismissed, cancelled, categories, rpcCalls, upserts, m }
}
const tap = (action: string, id = 'ql-1') => ({ actionIdentifier: action, notification: { request: { identifier: id } } })
const startOf = (day: string) => zonedToMs(day, '00:00', tz)

describe('scheduling', () => {
  it('schedules each item’s slots with the item’s own question and a category for its buttons', async () => {
    const { svc, scheduled, categories } = make()
    const n = await svc.sync(input([water({ question: 'Drink some?' }), mood()]))
    expect(n).toBe(scheduled.size)
    const w = scheduled.get(slotId('wtr001', zonedToMs('2026-12-10', '11:00', tz)))!
    expect(w.content).toMatchObject({ title: 'Drink some?', categoryIdentifier: 'ql-water-250_500-s', data: { kind: 'quicklog', quickType: 'water' } })
    const mo = scheduled.get(slotId('mood01', zonedToMs('2026-12-10', '20:00', tz)))!
    expect(mo.content).toMatchObject({ title: 'How are you feeling?', categoryIdentifier: 'ql-mood-3_5-s' })
    expect(categories.get('ql-water-250_500-s')?.map((a) => a.buttonTitle)).toEqual(['+250 ml', '+500 ml', 'Skip'])
    expect(categories.get('ql-mood-3_5-s')?.map((a) => a.identifier)).toEqual(['ql:mood:3', 'ql:mood:5', 'ql:skip'])
  })
  it('uses the person’s own values and the usual amounts when asked', async () => {
    const a = make()
    await a.svc.sync(input([water({ values: [100, 300] })]))
    expect([...a.categories.keys()]).toEqual(['ql-water-100_300-s'])
    const b = make()
    const logs = ['2026-12-09', '2026-12-08', '2026-12-07'].map((log_date) => ({ log_date, amount_ml: 200 })).concat([{ log_date: '2026-12-09', amount_ml: 350 }])
    await b.svc.sync(input([water({ auto: true })], { waterLogs: logs }))
    expect([...b.categories.keys()]).toEqual(['ql-water-200_350-s'])
  })
  it('a third button when Skip is off', async () => {
    const { svc, categories } = make()
    await svc.sync(input([water({ skip: false, values: [100, 250, 500] })]))
    expect(categories.get('ql-water-100_250_500-n')?.map((a) => a.buttonTitle)).toEqual(['+100 ml', '+250 ml', '+500 ml'])
  })
  it('asking again with the same input changes nothing', async () => {
    const { svc, scheduled } = make()
    await svc.sync(input([water()]))
    const spy = vi.spyOn(scheduled, 'set')
    await svc.sync(input([water()]))
    expect(spy).not.toHaveBeenCalled()
  })
  it('schedules again after the app was started again, because a force-stop takes the alarms away', async () => {
    const { svc, deps, scheduled } = make()
    const n = await svc.sync(input([water()]))
    scheduled.clear() // Android
    const next = createQuickLogs(deps)
    expect(await next.sync(input([water()]))).toBe(n)
    await vi.waitFor(() => expect(scheduled.size).toBe(n))
    const spy = vi.spyOn(scheduled, 'set')
    await next.sync(input([water()]))
    expect(spy).not.toHaveBeenCalled()
  })
  it('after a start the next ones are scheduled at once and the others a few at a time, and a tap does not wait for them', async () => {
    const goOn: (() => void)[] = []
    const { svc, deps, scheduled } = make({ sleep: () => new Promise((r) => { goOn.push(r) }) })
    await svc.sync(input([water()]))
    const all = [...scheduled.keys()]
    scheduled.clear()
    const next = createQuickLogs(deps)
    await next.sync(input([water()]))
    expect([...scheduled.keys()]).toEqual(all.slice(0, 30))
    await next.sync(input([water()], { context: { waterMl: 250, healthLog: null } })) // does not start a second round
    expect([scheduled.size, goOn.length]).toEqual([30, 1])
    const answer = next.handleResponse(tap('ql:water:250'))
    await vi.waitFor(() => expect(goOn).toHaveLength(2)) // the message after the answer is taken away after a pause too
    goOn[1]!()
    expect(await answer).toBe('logged')
    goOn[0]!()
    await vi.waitFor(() => expect(scheduled.size).toBe(40))
  })
  it('the buttons of the days after do not leave out what is too much for today', async () => {
    const { svc, scheduled } = make()
    await svc.sync(input([water({ auto: true })], { context: { waterMl: 2900, healthLog: null } }))
    const buttons = (day: string) => new Set([...scheduled.values()].filter((s) => s.atMs >= startOf(day) && s.atMs < startOf(addDays(day, 1))).map((s) => s.content.categoryIdentifier))
    expect([buttons('2026-12-10'), buttons('2026-12-11'), buttons('2026-12-16')]).toEqual([new Set(['ql-water-100-s']), new Set(['ql-water-250_500-s']), new Set(['ql-water-250_500-s'])])
  })
  it('editing the list replaces what changed and drops what is gone', async () => {
    const { svc, scheduled, cancelled } = make()
    await svc.sync(input([water(), mood()]))
    const before = scheduled.size
    await svc.sync(input([water()])) // the mood reminder was deleted
    expect([...scheduled.keys()].some((k) => k.includes('mood01'))).toBe(false)
    expect(scheduled.size).toBeLessThan(before)
    expect(cancelled.some((k) => k.includes('mood01'))).toBe(true)
    const hourly = scheduled.size
    await svc.sync(input([water({ schedule: { mode: 'every', every: 120, from: '09:00', to: '21:00', times: [] } })]))
    expect(scheduled.size).toBeLessThan(hourly)
    expect([...scheduled.values()].every((s) => new Date(s.atMs + 5.5 * 3_600_000).getUTCHours() % 2 === 1)).toBe(true) // 9, 11, 13…
  })
  it('schedules only what changed', async () => {
    let now = NOW
    const { svc, scheduled, cancelled } = make({ now: () => now })
    await svc.sync(input([water(), mood()]))
    const spy = vi.spyOn(scheduled, 'set')
    now += 3_600_000 // one of today's has come meanwhile
    await svc.sync(input([water(), mood()]))
    expect([spy.mock.calls, cancelled]).toEqual([[], []])
    await svc.sync(input([water(), mood({ question: 'And now?' })]))
    expect(spy).toHaveBeenCalledTimes(7) // the mood question of each day
    expect(spy.mock.calls.every(([id, s]) => id.includes('mood01') && s.content.title === 'And now?')).toBe(true)
  })
  it('does not take away the one that is due this very moment', async () => {
    let now = NOW
    const { svc, scheduled } = make({ now: () => now })
    await svc.sync(input([water()]))
    now = zonedToMs('2026-12-10', '11:00', tz) - 2_000
    await svc.sync(input([water()], { context: { waterMl: 250, healthLog: null } }))
    await svc.sync(input([water({ question: 'Drink some?' })]))
    expect(scheduled.has(slotId('wtr001', zonedToMs('2026-12-10', '11:00', tz)))).toBe(true)
  })
  it('switching everything off, or losing notification permission, removes every reminder', async () => {
    const a = make()
    await a.svc.sync(input([water()]))
    await a.svc.sync(input([water({ on: false })]))
    expect(a.scheduled.size).toBe(0)
    expect(a.m.has('lifetrack:quick-log')).toBe(false)
    const b = make({ notify: false })
    expect(await b.svc.sync(input([water()]))).toBe(0)
    expect(b.scheduled.size).toBe(0)
  })
  it('an answer already in today removes today’s reminders', async () => {
    const { svc, scheduled } = make()
    await svc.sync(input([water(), mood()]))
    await svc.sync(input([water(), mood()], { context: { waterMl: 3000, healthLog: { mood: 4, sleep_minutes: null } } }))
    expect([...scheduled.values()].filter((s) => s.atMs < startOf('2026-12-11'))).toHaveLength(0)
    expect(scheduled.size).toBeGreaterThan(0) // tomorrow stays
  })
  it('keeps quiet hours and the Health switch', async () => {
    const q = make()
    await q.svc.sync(input([water()], {}, { notification_settings: { quiet: { enabled: true, from: '12:00', to: '14:00' } } }))
    expect(q.scheduled.has(slotId('wtr001', zonedToMs('2026-12-10', '12:00', tz)))).toBe(false)
    expect(q.scheduled.has(slotId('wtr001', zonedToMs('2026-12-10', '14:00', tz)))).toBe(true)
    const h = make()
    expect(await h.svc.sync(input([water()], {}, { notification_prefs: { health: false } }))).toBe(0)
  })
  it('a test reminder arrives in seconds and is not kept as one of the slots', async () => {
    const { svc, scheduled, m } = make()
    await svc.sendTest(sleep({ question: 'Slept well?' }), input([sleep()]))
    expect([...scheduled.keys()][0]).toMatch(/^ql-test-/)
    expect([...scheduled.values()][0]).toMatchObject({ atMs: NOW + 4000, content: { title: 'Slept well?' } })
    expect(m.has('lifetrack:quick-log')).toBe(false)
  })
})

describe('a button tap', () => {
  it('water: logs the amount for today in the person’s timezone and replaces the reminder with a confirmation', async () => {
    const { svc, rpcCalls, presented, dismissed } = make()
    await svc.sync(input([water()]))
    expect(await svc.handleResponse(tap('ql:water:250'))).toBe('logged')
    expect(rpcCalls).toEqual([{ fn: 'log_water', args: { p_date: '2026-12-10', p_ml: 250, p_time: '10:10' } }])
    expect(presented).toEqual([{ id: 'ql-1', title: 'Logged 250 ml', body: '1,750 ml of 3,000 ml today.' }]) // same id: it replaces the reminder
    expect(dismissed).toEqual(['ql-1']) // and is cleared after a few seconds
  })
  it('with a lock on water it says what was logged, not how much it was all day; the goal still ends the reminders', async () => {
    const { svc, presented, scheduled } = make({ rpc: async () => ok({ water_ml: 3100 }) })
    await svc.sync(input([water()], { hideTotal: true }))
    expect(await svc.handleResponse(tap('ql:water:250'))).toBe('logged')
    expect(presented).toEqual([{ id: 'ql-1', title: 'Logged 250 ml', body: '' }])
    expect([...scheduled.values()].every((s) => s.atMs >= startOf('2026-12-11'))).toBe(true)
  })
  it('nor does it when nothing is known here about a lock', async () => {
    const { svc, presented } = make()
    await svc.handleResponse(tap('ql:water:250'))
    expect(presented).toEqual([{ id: 'ql-1', title: 'Logged 250 ml', body: '' }])
  })
  it('uses the day in the person’s timezone, not the phone’s', async () => {
    const { svc, rpcCalls } = make({ now: () => zonedToMs('2026-12-10', '23:50', tz) })
    await svc.sync(input([water()]))
    await svc.handleResponse(tap('ql:water:100'))
    expect(rpcCalls[0].args).toMatchObject({ p_date: '2026-12-10', p_time: '23:50' })
  })
  it('mood: sets only that column of today’s health log, and stops today’s mood reminders', async () => {
    const { svc, upserts, presented, scheduled } = make()
    await svc.sync(input([mood(), water()]))
    expect(await svc.handleResponse(tap('ql:mood:5'))).toBe('logged')
    expect(upserts).toEqual([{ table: 'health_logs', row: { log_date: '2026-12-10', mood: 5 }, onConflict: 'user_id,log_date' }])
    expect(presented[0].title).toBe('Mood logged: Great')
    expect([...scheduled.keys()].filter((k) => k.includes('mood01')).every((k) => Number(k.split('-').pop()) >= startOf('2026-12-11'))).toBe(true)
    expect([...scheduled.keys()].some((k) => k.includes('wtr001'))).toBe(true) // water is a different question
  })
  it('sleep: stores minutes', async () => {
    const { svc, upserts } = make()
    await svc.handleResponse(tap('ql:sleep:7.5'))
    expect(upserts[0].row).toEqual({ log_date: '2026-12-10', sleep_minutes: 450 })
  })
  it('Skip logs nothing and just clears the notification', async () => {
    const { svc, rpcCalls, upserts, dismissed, presented } = make()
    expect(await svc.handleResponse(tap('ql:skip'))).toBe('skipped')
    expect([rpcCalls, upserts, presented]).toEqual([[], [], []])
    expect(dismissed).toEqual(['ql-1'])
  })
  it('ignores any other button or a tap on the notification itself', async () => {
    const { svc, rpcCalls, upserts } = make()
    for (const a of ['expo.modules.notifications.actions.DEFAULT', 'reply', 'ql:water:99999', 'ql:mood:9', 'ql:weight:70', 'water:add:250']) expect(await svc.handleResponse(tap(a))).toBe('ignored')
    expect([rpcCalls, upserts]).toEqual([[], []])
  })
  it('logs once even when the same tap is delivered twice', async () => {
    const { svc, rpcCalls } = make()
    await svc.sync(input([water()]))
    const [a, b] = await Promise.all([svc.handleResponse(tap('ql:water:250')), svc.handleResponse(tap('ql:water:250'))])
    expect([a, b].sort()).toEqual(['duplicate', 'logged'])
    expect(rpcCalls).toHaveLength(1)
    expect(await svc.handleResponse(tap('ql:water:250'))).toBe('duplicate')
    expect(await svc.handleResponse(tap('ql:water:250', 'ql-2'))).toBe('logged') // another reminder is another drink
  })
  it('a second copy of the service sharing the saved state also sees a duplicate', async () => {
    const a = make()
    await a.svc.handleResponse(tap('ql:water:250'))
    const rpc = vi.fn(async () => ok())
    const b = createQuickLogs({ ...a.deps, rpc })
    expect(await b.handleResponse(tap('ql:water:250'))).toBe('duplicate')
    expect(rpc).not.toHaveBeenCalled()
  })
  it('reaching the water goal stops today’s water reminders', async () => {
    const { svc, scheduled, presented } = make({ rpc: async () => ok({ water_ml: 3100 }) })
    await svc.sync(input([water()], { context: { waterMl: 2600, healthLog: null } }))
    await svc.handleResponse(tap('ql:water:500'))
    expect(presented[0].body).toMatch(/Goal of 3,000 ml reached/)
    expect([...scheduled.values()].every((s) => s.atMs >= startOf('2026-12-11'))).toBe(true)
    expect(scheduled.size).toBeGreaterThan(0)
  })
  it('water on a database without the nutrition migration falls back to the day total', async () => {
    const rpc = vi.fn(async (fn: string): Promise<DbResult<WaterAnswer>> => (fn === 'log_water' ? { data: null, error: { message: 'Could not find the function public.log_water', code: 'PGRST202' } } : { data: { water_ml: 750 }, error: null }))
    const { svc, rpcCalls, presented } = make({ rpc })
    expect(await svc.handleResponse(tap('ql:water:250'))).toBe('logged')
    expect(rpcCalls.map((c) => c.fn)).toEqual(['log_water', 'add_water'])
    expect(presented[0].title).toBe('Logged 250 ml')
  })
  it('tells the person to sign in when nobody is signed in', async () => {
    const { svc, rpcCalls, presented } = make({ user: () => null })
    expect(await svc.handleResponse(tap('ql:water:250'))).toBe('signed-out')
    expect(rpcCalls).toEqual([])
    expect(presented[0].title).toMatch(/Sign in/)
  })
  it('offline: keeps the answer and adds it later, once, with the day it was given', async () => {
    let offline = true
    const rpc = async (): Promise<DbResult<WaterAnswer>> => (offline ? { data: null, error: { message: 'Network request failed' } } : ok())
    const { svc, presented, rpcCalls, m } = make({ rpc })
    expect(await svc.handleResponse(tap('ql:water:250'))).toBe('queued')
    expect(presented[0].title).toBe('Saved for later')
    expect(await svc.flushPending()).toBe(0)
    expect(JSON.parse(m.get('lifetrack:quick-log-pending')!)).toHaveLength(1)
    offline = false
    expect(await svc.flushPending()).toBe(1)
    expect(await svc.flushPending()).toBe(0)
    expect(m.has('lifetrack:quick-log-pending')).toBe(false)
    expect(rpcCalls.at(-1)!.args).toMatchObject({ p_date: '2026-12-10', p_ml: 250 })
  })
  describe('the drink arrived, only the server’s word got lost', () => {
    const lost: DbResult<never> = { data: null, error: { message: 'Network request failed' } }
    /** A server that keeps the drinks it is sent. `silent`: it does, and nobody hears of it. */
    const server = () => {
      const rows: { id: string; log_time: string; amount_ml: number }[] = []
      const s = { rows, silent: true, away: false, rpc: async (_fn: string, a: any): Promise<DbResult<WaterAnswer>> => {
        if (s.away) return lost
        rows.push({ id: `d${rows.length + 1}`, log_time: `${a.p_time}:00`, amount_ml: a.p_ml })
        return s.silent ? lost : ok()
      }, drinks: async (): Promise<DbResult<DrinkRow[]>> => (s.away ? lost : { data: rows, error: null }) }
      return s
    }
    it('it is not added a second time, and the answer no longer waits', async () => {
      const s = server()
      const { svc, m } = make(s)
      expect(await svc.handleResponse(tap('ql:water:250'))).toBe('queued')
      s.silent = false
      expect(await svc.flushPending()).toBe(1)
      expect(s.rows).toHaveLength(1)
      expect(m.has('lifetrack:quick-log-pending')).toBe(false)
    })
    it('two answers of the same minute: the one that arrived counts for one of them', async () => {
      const s = server()
      const { svc } = make(s)
      await svc.handleResponse(tap('ql:water:250', 'ql-1'))
      s.away = true
      await svc.handleResponse(tap('ql:water:250', 'ql-2'))
      s.away = s.silent = false
      expect(await svc.flushPending()).toBe(2)
      expect(s.rows).toHaveLength(2)
    })
    it('another amount, or another time, is not that drink', async () => {
      const s = server()
      s.rows.push({ id: 'a', log_time: '10:10:00', amount_ml: 500 }, { id: 'b', log_time: '09:00:00', amount_ml: 250 })
      s.away = true
      const { svc } = make(s)
      await svc.handleResponse(tap('ql:water:250'))
      s.away = s.silent = false
      expect(await svc.flushPending()).toBe(1)
      expect(s.rows).toHaveLength(3)
    })
    it('while it cannot be looked for, it goes on waiting and nothing is sent', async () => {
      const s = server()
      const { svc, rpcCalls, m } = make({ rpc: s.rpc, drinks: async () => lost })
      await svc.handleResponse(tap('ql:water:250'))
      expect(await svc.flushPending()).toBe(0)
      expect(rpcCalls).toHaveLength(1)
      expect(JSON.parse(m.get('lifetrack:quick-log-pending')!)).toHaveLength(1)
    })
    it('a database without the table of drinks: it is sent, as before', async () => {
      let away = true
      const { svc, rpcCalls } = make({ rpc: async () => (away ? lost : ok()), drinks: async () => ({ data: null, error: { message: 'relation "water_logs" does not exist', code: '42P01' } }) })
      await svc.handleResponse(tap('ql:water:250'))
      away = false
      expect(await svc.flushPending()).toBe(1)
      expect(rpcCalls).toHaveLength(2)
    })
  })
  it('a lock (app lock or module lock) also keeps the answer for later, for any type', async () => {
    const lock: DbResult<never> = { data: null, error: { message: 'new row violates row-level security policy', code: '42501' } }
    expect(await make({ rpc: async () => lock }).svc.handleResponse(tap('ql:water:250'))).toBe('queued')
    expect(await make({ upsert: async () => lock }).svc.handleResponse(tap('ql:mood:4'))).toBe('queued')
  })
  it('a rejected value is reported, not retried forever', async () => {
    const { svc, presented, m } = make({ upsert: async () => ({ data: null, error: { message: 'check constraint violated', code: '23514' } }) })
    expect(await svc.handleResponse(tap('ql:mood:4'))).toBe('failed')
    expect(presented[0].title).toBe('Could not log that')
    expect(m.has('lifetrack:quick-log-pending')).toBe(false)
  })
  it('a request that throws is handled like a failure, never an unhandled error', async () => {
    const { svc } = make({ rpc: async () => { throw new Error('fetch failed') } })
    expect(await svc.handleResponse(tap('ql:water:250'))).toBe('queued')
  })
  it('signing out removes the scheduled reminders', async () => {
    const { svc, scheduled } = make()
    await svc.sync(input([water()]))
    await svc.cancelAll()
    expect(scheduled.size).toBe(0)
  })
})

describe('with the app closed for days', () => {
  const at = (day: number, time: string) => zonedToMs(addDays('2026-12-10', day), time, tz)
  it('the reminders of a week are there', async () => {
    const { svc, scheduled } = make()
    await svc.sync(input([mood()]))
    expect([...scheduled.values()].map((s) => s.atMs)).toEqual([0, 1, 2, 3, 4, 5, 6].map((day) => at(day, '20:00')))
  })
  it('answering one plans on, so they never run out', async () => {
    let now = NOW
    const { svc, deps, scheduled, upserts } = make({ now: () => now })
    await svc.sync(input([mood({ question: 'And today?' })]))
    for (let day = 0; day < 40; day++) {
      const due = slotId('mood01', at(day, '20:00'))
      expect(scheduled.get(due)?.content).toMatchObject({ title: 'And today?', categoryIdentifier: 'ql-mood-3_5-s' })
      now = at(day, '20:05')
      const started = createQuickLogs(deps) // Android starts the app's code for the tap, and ends it again
      await Promise.all([started.handleResponse(tap('ql:mood:5', due)), started.planAhead()])
    }
    expect(upserts).toHaveLength(40)
  })
  it('today stays as it is: reaching the goal is not undone', async () => {
    const { svc, scheduled } = make({ rpc: async () => ok({ water_ml: 3100 }) })
    await svc.sync(input([water()], { context: { waterMl: 2600, healthLog: null } }))
    await svc.handleResponse(tap('ql:water:500'))
    const left = scheduled.size
    expect(await svc.planAhead()).toBe(0)
    expect(scheduled.size).toBe(left)
    expect([...scheduled.values()].some((s) => s.atMs < startOf('2026-12-11'))).toBe(false)
  })
  it('nothing is planned after signing out, without the permission, or from what an earlier version kept', async () => {
    let now = NOW
    const { svc, deps, m, scheduled } = make({ now: () => now })
    await svc.sync(input([mood()]))
    const kept = m.get('lifetrack:quick-log')!
    now = at(3, '12:00')
    expect(await createQuickLogs({ ...deps, canNotify: async () => false }).planAhead()).toBe(0)
    m.set('lifetrack:quick-log', JSON.stringify({ ...JSON.parse(kept), from: undefined }))
    expect(await svc.planAhead()).toBe(0)
    m.set('lifetrack:quick-log', kept)
    expect(await svc.planAhead()).toBe(3)
    await svc.signOut()
    expect(await svc.planAhead()).toBe(0)
    expect([...scheduled.values()].filter((s) => s.atMs > now)).toEqual([])
  })
})

describe('reminders that never came', () => {
  it('are those long due that the phone still has on its list; each is counted once, and taken off', async () => {
    let now = NOW
    const { svc, deps, scheduled, cancelled } = make({ now: () => now })
    await svc.sync(input([water()]))
    // 11:00 came: Android showed it and took it off its list. Then the phone stopped LifeTrack until 14:10.
    scheduled.delete(slotId('wtr001', zonedToMs('2026-12-10', '11:00', tz)))
    now = zonedToMs('2026-12-10', '14:10', tz)
    const next = createQuickLogs(deps)
    expect(await next.takeMissed()).toBe(2) // 12:00 and 13:00; the one of 14:00 may only be late
    expect(cancelled).toEqual(['12:00', '13:00'].map((t) => slotId('wtr001', zonedToMs('2026-12-10', t, tz))))
    expect(await next.takeMissed()).toBe(0)
    await next.sync(input([water()]))
    expect(scheduled.has(slotId('wtr001', zonedToMs('2026-12-10', '15:00', tz)))).toBe(true)
  })
  it('none, when every one of them came', async () => {
    let now = NOW
    const { svc, deps, scheduled } = make({ now: () => now })
    await svc.sync(input([mood()]))
    scheduled.delete(slotId('mood01', zonedToMs('2026-12-10', '20:00', tz)))
    now = zonedToMs('2026-12-11', '08:00', tz)
    expect(await createQuickLogs(deps).takeMissed()).toBe(0)
  })
})

describe('regressions', () => {
  it('mood and sleep answered the next morning belong to the day that was asked, and leave today’s reminders', async () => {
    let now = NOW
    const { svc, upserts, scheduled } = make({ now: () => now })
    await svc.sync(input([mood(), sleep()]))
    const asked = slotId('mood01', zonedToMs('2026-12-10', '20:00', tz))
    const next = slotId('mood01', zonedToMs('2026-12-11', '20:00', tz))
    expect(scheduled.has(next)).toBe(true)
    now = zonedToMs('2026-12-11', '08:30', tz)
    await svc.handleResponse(tap('ql:mood:5', asked))
    await svc.handleResponse(tap('ql:sleep:7.5', slotId('slp001', zonedToMs('2026-12-10', '08:00', tz))))
    expect(upserts.map((u) => u.row.log_date)).toEqual(['2026-12-10', '2026-12-10'])
    expect(scheduled.has(next)).toBe(true)
  })
  it('water counts on the day it is tapped', async () => {
    const { svc, rpcCalls } = make({ now: () => zonedToMs('2026-12-11', '00:10', tz) })
    await svc.handleResponse(tap('ql:water:250', slotId('wtr001', zonedToMs('2026-12-10', '21:00', tz))))
    expect(rpcCalls[0].args.p_date).toBe('2026-12-11')
  })
  it('signing out forgets queued answers; switching reminders off keeps them', async () => {
    let offline = true
    const rpc = async (): Promise<DbResult<WaterAnswer>> => (offline ? { data: null, error: { message: 'Network request failed' } } : ok())
    const { svc, rpcCalls, m, scheduled } = make({ rpc })
    await svc.sync(input([water()]))
    await svc.handleResponse(tap('ql:water:500'))
    await svc.cancelAll()
    expect(m.has('lifetrack:quick-log-pending')).toBe(true)
    await svc.sync(input([water()]))
    await svc.signOut()
    expect(scheduled.size).toBe(0)
    offline = false
    rpcCalls.length = 0
    expect(await svc.flushPending()).toBe(0) // the next account
    expect(rpcCalls).toEqual([])
  })
})

describe('answers that wait belong to the person who gave them', () => {
  const lost: DbResult<never> = { data: null, error: { message: 'Network request failed' } }
  const PENDING = 'lifetrack:quick-log-pending'
  const waiting = (m: Map<string, string>) => JSON.parse(m.get(PENDING) ?? '[]')

  it('after a sign-in that the server ended, they do not go into the next account, and are added when the person is back', async () => {
    let user: string | null = 'me'
    let offline = true
    const { svc, rpcCalls, m } = make({ user: () => user, rpc: async () => (offline ? lost : ok()) })
    await svc.handleResponse(tap('ql:water:250'))
    offline = false
    rpcCalls.length = 0
    user = 'other'
    expect(await svc.flushPending()).toBe(0)
    expect(rpcCalls).toEqual([])
    user = 'me'
    expect(await svc.flushPending()).toBe(1)
    expect(m.has(PENDING)).toBe(false)
  })
  it('another person signing out removes only their own', async () => {
    let user = 'me'
    const { svc, m } = make({ user: () => user, rpc: async () => lost })
    await svc.handleResponse(tap('ql:water:250', 'ql-1'))
    user = 'other'
    await svc.handleResponse(tap('ql:water:500', 'ql-2'))
    await svc.signOut()
    expect(waiting(m)).toMatchObject([{ user: 'me', value: 250 }])
  })
  it('the account changes while they are being sent: the rest waits', async () => {
    let user = 'me'
    let offline = true
    const { svc, rpcCalls, m } = make({ user: () => user, rpc: async () => { if (offline) return lost; user = 'other'; return ok() } })
    await svc.handleResponse(tap('ql:water:250', 'ql-1'))
    await svc.handleResponse(tap('ql:water:500', 'ql-2'))
    offline = false
    rpcCalls.length = 0
    expect(await svc.flushPending()).toBe(1)
    expect(rpcCalls).toHaveLength(1)
    expect(waiting(m)).toMatchObject([{ user: 'me', value: 500 }])
  })
  it('the sign-in was ended, but the reminder is theirs: the answer is kept for them', async () => {
    let user: string | null = 'me'
    const { svc, rpcCalls, presented } = make({ user: () => user })
    await svc.sync(input([water()]))
    user = null
    expect(await svc.handleResponse(tap('ql:water:250'))).toBe('queued')
    expect(presented.at(-1)!.body).toMatch(/sign in/i)
    expect(rpcCalls).toEqual([])
    user = 'other'
    expect(await svc.flushPending()).toBe(0)
    user = 'me'
    expect(await svc.flushPending()).toBe(1)
    expect(rpcCalls).toHaveLength(1)
  })
  it('the same reminders under another account are that account’s', async () => {
    let user: string | null = 'me'
    const { svc, m } = make({ user: () => user })
    await svc.sync(input([water()]))
    user = 'other'
    await svc.sync(input([water()]))
    user = null
    await svc.handleResponse(tap('ql:water:250'))
    expect(waiting(m)).toMatchObject([{ user: 'other' }])
  })
  it('an answer kept by an earlier version, without a name, is still added', async () => {
    const { svc, rpcCalls, m } = make()
    m.set(PENDING, JSON.stringify([{ type: 'water', value: 250, date: '2026-12-09', time: '21:00' }]))
    expect(await svc.flushPending()).toBe(1)
    expect(rpcCalls[0].args).toMatchObject({ p_date: '2026-12-09', p_ml: 250 })
  })
})

describe('no answer gets lost on the way', () => {
  const PENDING = 'lifetrack:quick-log-pending'
  it('it is kept before it is sent: Android can end the app while it waits for the server', async () => {
    const a = make({ rpc: () => new Promise(() => {}) })
    void a.svc.handleResponse(tap('ql:water:250'))
    await vi.waitFor(() => expect(a.rpcCalls).toHaveLength(1))
    const rpc = vi.fn(async () => ok())
    const next = createQuickLogs({ ...a.deps, rpc }) // the app started again
    expect(await next.flushPending()).toBe(1)
    expect(rpc).toHaveBeenCalledTimes(1)
  })
  it('one that was saved does not wait any more', async () => {
    const { svc, m } = make()
    await svc.handleResponse(tap('ql:water:250'))
    expect(m.has(PENDING)).toBe(false)
  })
  it.each([
    ['a sign-in that has run out', { message: 'JWT expired', code: 'PGRST303', status: 401 }],
    ['a server that is busy', { message: 'Bad gateway', status: 502 }],
    ['too many requests', { message: 'Slow down', status: 429 }],
  ])('%s: it goes on waiting', async (_name, error) => {
    let bad = true
    const { svc, m } = make({ rpc: async () => (bad ? { data: null, error } : ok()) })
    expect(await svc.handleResponse(tap('ql:water:250'))).toBe('queued')
    expect(await svc.flushPending()).toBe(0)
    expect(m.has(PENDING)).toBe(true)
    bad = false
    expect(await svc.flushPending()).toBe(1)
  })
})

describe('telling the rest of the app that an answer is saved', () => {
  it('at once, while the confirmation still stands, and only when it was saved', async () => {
    const { deps, dismissed } = make()
    let end = () => {}
    const svc = createQuickLogs({ ...deps, sleep: () => new Promise<void>((r) => { end = r }) })
    const logged = vi.fn(async () => { throw new Error('the widget is gone') })
    const answer = svc.handleResponse(tap('ql:water:250'), logged)
    await vi.waitFor(() => expect(logged).toHaveBeenCalledTimes(1))
    expect(dismissed).toEqual([])
    end()
    expect(await answer).toBe('logged')
    expect(dismissed).toEqual(['ql-1'])
    expect(await svc.handleResponse(tap('ql:water:250'), logged)).toBe('duplicate')
    expect(await svc.handleResponse(tap('ql:skip', 'ql-2'), logged)).toBe('skipped')
    expect(logged).toHaveBeenCalledTimes(1)
  })
})

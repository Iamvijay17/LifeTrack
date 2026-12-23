import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULTS } from '@lifetrack/constants/schema'
import { AppError } from '@lifetrack/data'
import { SNAPSHOT_MAX_AGE_MS, createWidgetService, type WidgetState } from '../src/features/widget/widgetService'
import { fakeDb } from './helpers'

// The widget's rules, with a stand-in for the database, the encrypted storage, the lock and the drawing.
const D = '2026-12-23'
const T0 = Date.parse('2026-12-23T06:00:00Z')
const offline = () => new AppError('no network', { isNetwork: true } as any)

function world() {
  const { tables, raw } = fakeDb()
  const w = {
    tables, now: T0, user: 'u1' as string | null, lock: { appLockEnabled: false, locked: false }, lockError: null as unknown, userError: null as unknown,
    placed: true, drawn: [] as WidgetState[], disk: new Map<string, string>(), changed: [] as string[][], lists: 0, listError: null as unknown,
    onList: null as null | ((t: string) => Promise<void> | void),
  }
  const writes = { insert: vi.fn(raw.insert), update: vi.fn(raw.update), upsert: vi.fn(raw.upsert), remove: vi.fn(raw.remove), rpc: vi.fn(raw.rpc) }
  const make = () => createWidgetService({
    db: { ...raw, ...writes, list: async (t) => { w.lists++; await w.onList?.(t); if (w.listError) throw w.listError; return raw.list(t) } },
    userId: async () => { if (w.userError) throw w.userError; return w.user },
    lockState: async () => { if (w.lockError) throw w.lockError; return w.lock },
    isNotInstalled: (e: any) => e?.code === 'NOT_INSTALLED',
    isSessionEnded: (e: any) => e?.code === '28000',
    storage: { getItem: async (k) => w.disk.get(k) ?? null, setItem: async (k, v) => { w.disk.set(k, v) }, removeItem: async (k) => { w.disk.delete(k) } },
    placed: async () => w.placed,
    draw: async (s) => { w.drawn.push(s) },
    changed: (t) => { w.changed.push(t) },
    now: () => w.now,
    timeouts: { gate: 40, write: 40, load: 40 },
  })
  tables.user_settings = [{ id: 's', ...DEFAULTS.user_settings, timezone: 'Asia/Kolkata' }]
  tables.tasks = [{ ...(DEFAULTS as any).tasks, id: 't1', title: 'Pay rent', created_at: '2026-12-01T00:00:00Z', status: 'pending', due_date: D, recurrence: 'none' }]
  tables.habits = [{ ...(DEFAULTS as any).habits, id: 'h1', name: 'Read', frequency: 'daily', start_date: '2026-12-01', archived_at: null }]
  const last = () => w.drawn.at(-1) as any
  const wrote = () => Object.values(writes).reduce((n, f) => n + f.mock.calls.length, 0)
  return { w, writes, wrote, last, make, svc: make() }
}
const tick = (o = {}) => ({ type: 'toggle', kind: 'task', id: 't1', done: true, date: D, ...o }) as any
let x: ReturnType<typeof world>
beforeEach(() => { x = world() })

describe('privacy: nothing private without an open, unlocked, signed-in account', () => {
  const closed: [string, (w: typeof x.w) => void, string][] = [
    ['app lock on and locked', (w) => { w.lock = { appLockEnabled: true, locked: true } }, 'locked'],
    ['app lock on, session unlocked right now', (w) => { w.lock = { appLockEnabled: true, locked: false } }, 'locked'],
    ['signed out', (w) => { w.user = null }, 'signed-out'],
    ['session ended from another device', (w) => { w.lockError = { code: '28000' } }, 'signed-out'],
  ]
  it.each(closed)('%s: the widget is blank, the kept snapshot is deleted, and taps write nothing', async (_n, close, kind) => {
    await x.svc.refresh()
    expect(x.last().kind).toBe('ready')
    expect(x.w.disk.get('lifetrack-widget')).toContain('Pay rent')
    close(x.w)
    const lists = x.w.lists
    for (const go of [() => x.svc.refresh({ force: true }), () => x.svc.act(tick()), () => x.svc.act({ type: 'water', claim: 'c' })]) {
      x.w.drawn = []
      await go()
      expect(x.w.drawn).toEqual([{ kind }]) // not even one frame with data in it
    }
    expect(x.wrote()).toBe(0)
    expect(x.w.lists).toBe(lists) // nothing was downloaded either
    expect(x.w.disk.has('lifetrack-widget')).toBe(false)
  })
  it('a lock switched on while the data is downloading: the result is thrown away', async () => {
    let let_go = () => {}
    x.w.onList = (t) => (t === 'tasks' ? new Promise<void>((r) => { let_go = r }) : undefined)
    const going = x.svc.refresh({ force: true })
    await new Promise((r) => setTimeout(r, 10))
    await x.svc.hide('locked')
    let_go()
    await going
    expect(x.w.drawn).toEqual([{ kind: 'locked' }])
    expect(x.w.disk.has('lifetrack-widget')).toBe(false)
  })
  it('signing out while a tap waits: it is not written into anybody\'s account', async () => {
    await x.svc.refresh()
    const waiting = x.svc.act({ type: 'water', claim: 'c' })
    await x.svc.hide('signed-out')
    await waiting
    expect(x.wrote()).toBe(0)
    expect(x.last()).toEqual({ kind: 'signed-out' })
  })
  it("another person's snapshot is not shown", async () => {
    await x.svc.refresh()
    x.w.user = 'u2'; x.w.listError = offline(); x.w.drawn = []
    await x.svc.refresh()
    expect(x.w.drawn).toEqual([{ kind: 'unavailable' }])
  })
  it('a write refused because a module was locked a moment ago blanks the widget', async () => {
    await x.svc.refresh()
    x.writes.rpc.mockImplementationOnce(async () => { x.w.lock = { appLockEnabled: true, locked: false }; throw Object.assign(new Error('row-level security'), { code: '42501' }) })
    await x.svc.act({ type: 'water', claim: 'c' })
    expect(x.last()).toEqual({ kind: 'locked' })
  })
  it('a database without the app lock (migration 0012) works as before', async () => {
    x.w.lockError = { code: 'NOT_INSTALLED' }
    await x.svc.refresh()
    expect(x.last().kind).toBe('ready')
  })
})

describe('taps', () => {
  beforeEach(async () => { await x.svc.refresh(); x.w.drawn = [] })
  it('ticks a task: "saving" first, then the saved result, and the app is told', async () => {
    await x.svc.act(tick())
    expect(x.w.tables.tasks[0]).toMatchObject({ status: 'done' })
    expect(x.w.drawn.map((s: any) => [s.note, s.snapshot.items.find((i: any) => i.id === 't1').done])).toEqual([['saving', true], [null, true]])
    expect(x.w.changed).toEqual([['tasks']])
    await x.svc.act(tick({ done: false }))
    expect(x.w.tables.tasks[0]).toMatchObject({ status: 'pending', completed_at: null })
  })
  it('a repeating task gets its next occurrence once, however often the tap arrives', async () => {
    Object.assign(x.w.tables.tasks[0], { recurrence: 'daily', series_id: crypto.randomUUID() })
    await Promise.all([x.svc.act(tick()), x.svc.act(tick()), x.svc.act(tick())])
    expect(x.w.tables.tasks.map((t) => [t.due_date, t.status])).toEqual([[D, 'done'], ['2026-12-24', 'pending']])
  })
  it('a task cancelled or deleted elsewhere is left alone', async () => {
    x.w.tables.tasks[0].status = 'cancelled'
    await x.svc.act(tick())
    x.w.tables.tasks = []
    await x.svc.act(tick())
    expect(x.wrote()).toBe(0)
    expect(x.last().snapshot.items.some((i: any) => i.id === 't1')).toBe(false)
  })
  it('checks a habit in and out', async () => {
    await x.svc.act(tick({ kind: 'habit', id: 'h1' }))
    expect(x.w.tables.habit_logs).toMatchObject([{ habit_id: 'h1', log_date: D, status: 'done' }])
    expect(x.last().snapshot.streak).toBe(1)
    await x.svc.act(tick({ kind: 'habit', id: 'h1', done: false }))
    expect(x.w.tables.habit_logs).toEqual([])
  })
  it('un-ticking never deletes a rest day recorded elsewhere', async () => {
    x.w.tables.habit_logs = [{ id: 'l', habit_id: 'h1', log_date: D, status: 'rest' }]
    await x.svc.act(tick({ kind: 'habit', id: 'h1', done: false }))
    expect(x.w.tables.habit_logs).toHaveLength(1)
  })
  it("a habit tapped on yesterday's widget is not checked in for the wrong day", async () => {
    x.w.now += 24 * 3600_000
    await x.svc.act(tick({ kind: 'habit', id: 'h1' }))
    expect(x.wrote()).toBe(0)
    expect(x.last()).toMatchObject({ note: 'new-day', snapshot: { today: '2026-12-24' } })
  })
  it('adds 250 ml as a drink with its time; two drawings make two drinks', async () => {
    await x.svc.act({ type: 'water', claim: 'a' })
    await x.svc.act({ type: 'water', claim: 'b' })
    expect(x.w.tables.water_logs).toMatchObject([{ log_date: D, amount_ml: 250, log_time: '11:30' }, { amount_ml: 250 }])
    expect(x.last().snapshot.waterMl).toBe(500)
    expect(x.w.changed.at(-1)).toEqual(['water_logs', 'health_logs'])
  })
  it('the same tap delivered twice is one drink, also after Android restarted the app, and the button works again afterwards', async () => {
    await x.svc.act({ type: 'water', claim: 'a' })
    await x.make().act({ type: 'water', claim: 'a' })
    expect(x.w.tables.water_logs).toHaveLength(1)
    await x.svc.act({ type: 'water', claim: x.last().claim })
    expect(x.w.tables.water_logs).toHaveLength(2)
  })
  it('a database without drinks (migration 0009) still counts the water', async () => {
    x.writes.rpc.mockImplementationOnce(async () => { throw Object.assign(new Error('no function'), { code: 'PGRST202' }) })
    await x.svc.act({ type: 'water', claim: 'a' })
    expect(x.w.tables.health_logs).toMatchObject([{ water_ml: 250 }])
    expect(x.last()).toMatchObject({ note: null, snapshot: { waterMl: 250 } })
  })
})

describe('when it does not work', () => {
  beforeEach(async () => { await x.svc.refresh(); x.w.drawn = [] })
  it('offline: the last update stays, says so, and a tap is not pretended to be saved', async () => {
    x.w.lockError = offline()
    await x.svc.refresh({ force: true })
    expect(x.last()).toMatchObject({ kind: 'ready', note: 'offline' })
    await x.svc.act(tick())
    expect(x.last()).toMatchObject({ note: 'offline-not-saved', snapshot: { done: 0 } })
    expect(x.wrote()).toBe(0)
  })
  it('an expired sign-in with no network is offline, not signed out', async () => {
    x.w.userError = offline()
    await x.svc.refresh()
    expect(x.last()).toMatchObject({ kind: 'ready', note: 'offline' })
  })
  it("offline on a new day: yesterday's list is not passed off as today's", async () => {
    x.w.lockError = offline(); x.w.now += 24 * 3600_000
    await x.svc.refresh()
    expect(x.w.drawn).toEqual([{ kind: 'unavailable' }])
  })
  it('the connection drops during the write: the tick is taken back', async () => {
    x.writes.update.mockImplementationOnce(async () => { x.w.listError = offline(); throw offline() })
    await x.svc.act(tick())
    expect(x.last()).toMatchObject({ note: 'offline-not-saved', snapshot: { done: 0 } })
  })
  it('no answer to the write: says it could not confirm', async () => {
    x.writes.update.mockImplementationOnce(() => new Promise(() => {}))
    await x.svc.act(tick())
    expect(x.last()).toMatchObject({ note: 'unconfirmed' })
  })
  it('refused by the server: says it was not saved', async () => {
    x.writes.update.mockImplementationOnce(async () => { throw new Error('nope') })
    await x.svc.act(tick())
    expect(x.last()).toMatchObject({ note: 'failed', snapshot: { done: 0 } })
  })
  it('saved, but the reload fails: the tick stays, now and at the next look', async () => {
    x.writes.update.mockImplementationOnce(async (_t, _id, p) => { Object.assign(x.w.tables.tasks[0], p); x.w.listError = offline(); return { ...x.w.tables.tasks[0] } as any })
    x.w.onList = (t) => { if (t !== 'tasks' && t !== 'user_settings') throw offline() }
    await x.make().act(tick()) // a background start: no rows downloaded yet
    expect(x.last()).toMatchObject({ note: 'offline', snapshot: { done: 1 } })
    await x.svc.refresh()
    expect(x.last()).toMatchObject({ snapshot: { done: 1 } })
  })
  it('a server that never answers does not hang the task', async () => {
    x.w.onList = () => new Promise(() => {})
    await x.svc.refresh({ force: true })
    expect(x.last()).toMatchObject({ note: 'offline' })
  })
  it('a table the database lacks counts as empty', async () => {
    x.w.onList = (t) => { if (t === 'water_logs') throw Object.assign(new Error('missing'), { code: 'PGRST205' }) }
    await x.svc.refresh({ force: true })
    expect(x.last()).toMatchObject({ kind: 'ready', note: null })
  })
})

describe('when it downloads', () => {
  it('no widget on the home screen: nothing at all happens', async () => {
    x.w.placed = false
    await x.svc.refresh({ force: true })
    expect([x.w.lists, x.w.drawn.length]).toEqual([0, 0])
  })
  it('the half-hourly update reuses a recent snapshot, and downloads again when it is old or the day changed', async () => {
    await x.svc.refresh()
    const first = x.w.lists
    x.w.now += 30 * 60_000
    await x.svc.refresh()
    expect(x.w.lists).toBe(first)
    x.w.now += SNAPSHOT_MAX_AGE_MS
    await x.svc.refresh()
    expect(x.w.lists).toBeGreaterThan(first)
    x.w.now = Date.parse('2026-12-23T18:29:00Z'); await x.svc.refresh({ force: true })
    x.w.now += 2 * 60_000 // past midnight in Kolkata
    await x.svc.refresh()
    expect(x.last().snapshot.today).toBe('2026-12-24')
  })
  it('rows the open app already has are used instead of downloaded', async () => {
    const peek = (t: string) => (t === 'tasks' ? [{ ...x.w.tables.tasks[0], title: 'From the app' }] : [])
    await x.svc.refresh({ force: true, peek })
    expect(x.w.lists).toBe(0)
    expect(x.last().snapshot.items[0].title).toBe('From the app')
  })
  it('placing a widget shows "loading" at once; removing the last one forgets the snapshot', async () => {
    await x.svc.added()
    expect(x.w.drawn.map((s) => s.kind)).toEqual(['loading', 'ready'])
    await x.svc.removed()
    expect(x.w.disk.has('lifetrack-widget')).toBe(true) // another one is still there
    x.w.placed = false
    await x.svc.removed()
    expect(x.w.disk.has('lifetrack-widget')).toBe(false)
  })
})

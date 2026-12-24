import { describe, expect, it, vi } from 'vitest'
import { AUTO_SYNC_GAP_MS, createHealthConnect, healthConnectMessage, type Account, type Availability } from '../src/features/healthconnect/service'

const TZ = 'Asia/Kolkata'
const at = (s: string) => Date.parse(`${s}+05:30`)
const NOW = at('2026-12-20T18:00:00')

/** A phone with Health Connect, and an account whose `import_health` writes rows the way the database does (the rule itself is tested in core and SQL). */
function setup(over: { granted?: string[]; allow?: string[]; availability?: Availability } = {}) {
  let now = NOW
  const phone = {
    availability: over.availability ?? ('available' as Availability),
    granted: over.granted ?? [], allow: over.allow ?? ['Steps', 'SleepSession', 'Weight'],
    stepsOn: { '2026-12-20': 4000 } as Record<string, number>, sleep: [] as any[], weight: [] as any[],
  }
  const native = {
    availability: vi.fn(async () => phone.availability),
    initialize: vi.fn(async () => {}),
    granted: vi.fn(async () => phone.granted),
    request: vi.fn(async () => { phone.granted = phone.allow }),
    revoke: vi.fn(async () => { phone.granted = [] }),
    steps: vi.fn(async (start: number, _end: number) => phone.stepsOn[new Date(start + 5.5 * 3600_000).toISOString().slice(0, 10)] ?? 0),
    read: vi.fn(async (type: string, _s: number, _e: number, _token?: string): Promise<{ records: any[]; pageToken?: string }> => ({ records: type === 'Weight' ? phone.weight : phone.sleep })),
    openSettings: vi.fn(), openStore: vi.fn(async () => {}),
  }
  const disk = new Map<string, string>()
  const storage = { getItem: vi.fn(async (k: string) => disk.get(k) ?? null), setItem: vi.fn(async (k: string, v: string) => { disk.set(k, v) }) }
  const tables: Record<string, any[]> = { health_logs: [], sleep_sessions: [] }
  const store = { refetch: vi.fn(async (_t: string) => {}), peek: (t: string) => tables[t] }
  const importHealth = vi.fn(async (days: any[], sessions: { save: any[]; remove: string[] }) => {
    for (const { date, sleep, ...d } of days) {
      let row = tables.health_logs.find((h) => h.log_date === date)
      if (!row) tables.health_logs.push((row = { log_date: date, steps: 0, weight_kg: null, bedtime: null, wake_time: null, sleep_minutes: null, imported: {} }))
      Object.assign(row, d, sleep, { imported: { ...row.imported, ...d, ...(sleep ? { sleep } : {}) } })
    }
    for (const { id, ...s } of sessions.save) tables.sleep_sessions.push({ id: `row-${id}`, ...s, imported: { id, ...s } })
  })
  const hc = createHealthConnect({ native, storage, store, importHealth: importHealth as any, now: () => now })
  const account = (active: Account['active'] = () => 'ok', userId = 'u1'): Account => ({ userId, tz: TZ, active })
  return { hc, phone, native, disk, storage, store, tables, importHealth, account, later: (ms: number) => { now += ms } }
}
const connected = async (over?: Parameters<typeof setup>[0]) => { const s = setup(over); await s.hc.connect('u1'); return s }

describe('connecting', () => {
  it('starts off, asks for reading steps, sleep and weight, and remembers the choice for this account only', async () => {
    const s = setup()
    expect(await s.hc.status('u1')).toEqual({ availability: 'available', connected: false, granted: [], last: null })
    expect(await s.hc.connect('u1')).toEqual(['steps', 'sleep', 'weight'])
    expect(s.native.request).toHaveBeenCalledWith(['Steps', 'SleepSession', 'Weight'])
    expect(await s.hc.isConnected('u1')).toBe(true)
    expect(await s.hc.isConnected('u2')).toBe(false)
  })
  it('stays disconnected when everything is refused, and connects with only some allowed', async () => {
    const none = setup({ allow: [] })
    expect(await none.hc.connect('u1')).toEqual([])
    expect(await none.hc.isConnected('u1')).toBe(false)
    const some = await connected({ allow: ['Steps'] })
    await some.hc.sync(some.account())
    expect(some.native.read).not.toHaveBeenCalled()
    expect(some.tables.health_logs).toMatchObject([{ log_date: '2026-12-20', steps: 4000 }])
  })
  it('never asks Health Connect anything while it is missing', async () => {
    const s = setup({ availability: 'install' })
    expect((await s.hc.status('u1')).availability).toBe('install')
    expect(s.native.initialize).not.toHaveBeenCalled()
    s.native.availability.mockRejectedValueOnce(new Error('no native module'))
    expect((await s.hc.status('u1')).availability).toBe('unsupported')
  })
  it('disconnecting gives the permissions back, forgets the sync history and keeps the imported values', async () => {
    const s = await connected()
    await s.hc.sync(s.account())
    await s.hc.disconnect('u1')
    expect(s.native.revoke).toHaveBeenCalled()
    expect(await s.hc.status('u1')).toEqual({ availability: 'available', connected: false, granted: [], last: null })
    expect(s.tables.health_logs[0].steps).toBe(4000)
    expect(await s.hc.sync(s.account(), { force: true })).toEqual({ status: 'skipped', reason: 'not_connected' })
  })
  it('disconnects even when Health Connect itself fails, and survives damaged storage', async () => {
    const s = await connected()
    s.native.revoke.mockRejectedValueOnce(new Error('gone'))
    await s.hc.disconnect('u1')
    expect(await s.hc.isConnected('u1')).toBe(false)
    s.disk.set('lifetrack:healthconnect:u1', '{broken')
    expect(await s.hc.isConnected('u1')).toBe(false)
  })
})

describe('syncing', () => {
  it('reads 30 days the first time, day by day in the account time zone, and a week after that', async () => {
    const s = await connected()
    await s.hc.sync(s.account())
    expect(s.native.steps).toHaveBeenCalledTimes(30)
    expect(s.native.steps.mock.calls[0]).toEqual([at('2026-11-21T00:00:00'), at('2026-11-22T00:00:00')])
    expect(s.native.steps.mock.calls.at(-1)).toEqual([at('2026-12-20T00:00:00'), NOW]) // today only up to now
    s.native.steps.mockClear()
    await s.hc.sync(s.account(), { force: true })
    expect(s.native.steps).toHaveBeenCalledTimes(7)
  })
  it('gives a type allowed later its own first import', async () => {
    const s = await connected({ allow: ['Steps'] })
    await s.hc.sync(s.account())
    s.phone.granted = ['Steps', 'Weight']
    s.phone.weight = [{ time: new Date(at('2026-11-25T08:00:00')).toISOString(), weight: { inKilograms: 70.456 } }]
    await s.hc.sync(s.account(), { force: true })
    expect(s.native.read).toHaveBeenCalledWith('Weight', at('2026-11-21T00:00:00'), NOW, undefined)
    expect(s.tables.health_logs.find((h) => h.log_date === '2026-11-25').weight_kg).toBe(70.46)
  })
  it('reads every page, files the night under the day it ended, and adds nothing the second time', async () => {
    const s = await connected()
    const rec = (id: string, from: string, to: string) => ({ metadata: { id, dataOrigin: 'watch' }, startTime: new Date(at(from)).toISOString(), endTime: new Date(at(to)).toISOString(), stages: [] })
    const pages = [{ records: [rec('n', '2026-12-18T23:10:00', '2026-12-19T06:50:00')], pageToken: 'p2' }, { records: [rec('z', '2026-12-19T14:00:00', '2026-12-19T14:25:00')], pageToken: '' }]
    s.native.read.mockImplementation(async (type, _a, _b, token) => (type === 'Weight' ? { records: [] } : pages[token ? 1 : 0]))
    const first = await s.hc.sync(s.account())
    expect(first).toMatchObject({ status: 'done', last: { counts: { steps: 1, sleep: 1, weight: 0, naps: 1 } } })
    expect(s.tables.health_logs.find((h) => h.log_date === '2026-12-19')).toMatchObject({ bedtime: '23:10', wake_time: '06:50', sleep_minutes: 460 })
    expect(s.tables.sleep_sessions).toMatchObject([{ log_date: '2026-12-19', kind: 'short_nap', start_time: '14:00' }])
    s.importHealth.mockClear()
    const again = await s.hc.sync(s.account(), { force: true })
    expect(again).toMatchObject({ status: 'done', last: { counts: { steps: 0, sleep: 0, weight: 0, naps: 0 } } })
    expect(s.importHealth).not.toHaveBeenCalled()
    // Deleted by the person: stays deleted.
    s.tables.sleep_sessions.length = 0
    s.tables.health_logs.length = 0
    await s.hc.sync(s.account(), { force: true })
    expect([s.tables.sleep_sessions, s.tables.health_logs]).toEqual([[], []])
  })
  it('keeps a typed value and says so', async () => {
    const s = await connected()
    s.tables.health_logs.push({ log_date: '2026-12-20', steps: 1234, imported: {} })
    expect(await s.hc.sync(s.account())).toMatchObject({ last: { kept: [{ date: '2026-12-20', field: 'steps' }] } })
    expect(s.tables.health_logs[0].steps).toBe(1234)
  })
  it('keeps no health values on the phone', async () => {
    const s = await connected()
    s.phone.stepsOn = { '2026-12-20': 98765 }
    await s.hc.sync(s.account())
    expect([...s.disk.values()].join()).not.toContain('98765')
  })
  it('runs by itself at most every half hour; by hand, at once', async () => {
    const s = await connected()
    await s.hc.sync(s.account())
    expect(await s.hc.sync(s.account())).toEqual({ status: 'skipped', reason: 'recent' })
    expect(await s.hc.sync(s.account(), { force: true })).toMatchObject({ status: 'done' })
    s.later(AUTO_SYNC_GAP_MS)
    expect(await s.hc.sync(s.account())).toMatchObject({ status: 'done' })
  })
  it('by hand, in the moment an automatic one finds that it is too early: imports all the same', async () => {
    const s = await connected()
    await s.hc.sync(s.account())
    const [auto, byHand] = await Promise.all([s.hc.sync(s.account()), s.hc.sync(s.account(), { force: true })])
    expect(auto).toEqual({ status: 'skipped', reason: 'recent' })
    expect(byHand).toMatchObject({ status: 'done' })
  })
  it('joins a sync that is already running, and makes another account wait its turn', async () => {
    const s = await connected()
    await s.hc.connect('u2')
    const [a, b, c] = await Promise.all([s.hc.sync(s.account()), s.hc.sync(s.account(), { force: true }), s.hc.sync(s.account(undefined, 'u2'))])
    expect(b).toBe(a)
    expect(c).toMatchObject({ status: 'done' })
    expect(s.native.steps).toHaveBeenCalledTimes(60)
  })
  it('tells the screens when something changed', async () => {
    const s = setup()
    const seen = vi.fn()
    const off = s.hc.subscribe(seen)
    await s.hc.connect('u1')
    expect(seen).toHaveBeenCalledTimes(1)
    off()
    await s.hc.sync(s.account())
    expect(seen).toHaveBeenCalledTimes(1)
  })
})

describe('when it must not write', () => {
  it.each(['locked', 'signed_out'] as const)('reads nothing when %s, and writes nothing when that happens while reading', async (state) => {
    const s = await connected()
    expect(await s.hc.sync(s.account(() => state))).toEqual({ status: 'skipped', reason: state })
    expect(s.native.steps).not.toHaveBeenCalled()
    let now: 'ok' | typeof state = 'ok'
    s.native.steps.mockImplementation(async () => { now = state; return 5000 })
    expect(await s.hc.sync(s.account(() => now))).toEqual({ status: 'skipped', reason: state })
    expect(s.importHealth).not.toHaveBeenCalled()
  })
  it('stops when Health Connect is gone or every permission was taken back, and stays connected so it can be fixed', async () => {
    const s = await connected()
    s.phone.availability = 'install'
    expect(await s.hc.sync(s.account())).toEqual({ status: 'skipped', reason: 'unavailable' })
    s.phone.availability = 'available'
    s.phone.granted = []
    expect(await s.hc.sync(s.account())).toEqual({ status: 'skipped', reason: 'no_permission' })
    expect(await s.hc.status('u1')).toMatchObject({ connected: true, granted: [] })
  })
  it('goes on with the other types when one is taken back mid-sync, and gives up when all are', async () => {
    const s = await connected()
    const denied = Object.assign(new Error('denied'), { code: 'PERMISSION_ERROR' })
    s.native.read.mockRejectedValue(denied)
    expect(await s.hc.sync(s.account())).toMatchObject({ status: 'done', last: { counts: { steps: 1 } } })
    s.native.steps.mockRejectedValue(denied)
    expect(await s.hc.sync(s.account(), { force: true })).toEqual({ status: 'skipped', reason: 'no_permission' })
  })
  it('writes nothing and does not count as a sync when reading or refreshing the account fails', async () => {
    const s = await connected()
    s.native.read.mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'RATE_LIMIT_EXCEEDED' }))
    await expect(s.hc.sync(s.account())).rejects.toThrow('busy')
    s.store.refetch.mockRejectedValueOnce(new Error('offline'))
    await expect(s.hc.sync(s.account())).rejects.toThrow('offline')
    expect(s.importHealth).not.toHaveBeenCalled()
    expect(await s.hc.sync(s.account())).toMatchObject({ status: 'done' })
  })
  it('a disconnect during a sync is not undone by it', async () => {
    const s = await connected()
    s.importHealth.mockImplementationOnce(async () => { await s.hc.disconnect('u1') })
    await s.hc.sync(s.account())
    expect(await s.hc.isConnected('u1')).toBe(false)
  })
})

it('explains what Health Connect refuses in plain words, and leaves other errors alone', () => {
  expect(healthConnectMessage({ code: 'RATE_LIMIT_EXCEEDED' })).toMatch(/busy/)
  expect(healthConnectMessage({ code: 'DATA_SYNC_IN_PROGRESS' })).toMatch(/updating/)
  expect(healthConnectMessage({ code: 'PERMISSION_ERROR' })).toMatch(/Allow it again/)
  expect(healthConnectMessage({ code: 'IO_EXCEPTION' })).toMatch(/did not answer/)
  expect(healthConnectMessage(new Error('offline'))).toBeNull()
  expect(healthConnectMessage(null)).toBeNull()
})

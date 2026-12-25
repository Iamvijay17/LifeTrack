import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApi } from '@lifetrack/data'
import { createTestServer } from '@lifetrack/data/testing/offlineDevice'
import { createConnection } from '../src/data/connection'
import { createDownloads } from '../src/data/downloads'
import { createQueryStore, tableKey, type DbAdapter } from '../src/data/queryStore'
import { WAITS, createSync, type SyncDb } from '../src/data/sync'
import { phone } from './phone'

// Saving on a phone whose connection comes and goes: the real store, queue, engine and disk, over an in-memory database with the real rules.
const ME = 'person-a'
const SOMEONE_ELSE = 'person-b'
const TEN = Date.UTC(2026, 11, 24, 10)
let p: ReturnType<typeof phone>
let server: any
let clock: number
let running: { close(): void }[]

/**
 * The app being started on this phone. `close()` is the system ending it: nothing that was only in memory is left. `ask`: there was no answer about the lock.
 */
function start(user = ME, { unlocked = true, ask, wake }: { unlocked?: boolean; ask?: () => void; wake?: () => void } = {}) {
  const connection = createConnection()
  const downloads = createDownloads()
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const sync = createSync({ disk: p.open(), db: server.db as SyncDb, connection, isOpen: async (t) => !server.locked(t), wake, now: () => clock, rand: () => 0.5 })
  const list = downloads.watched((t) => server.db.list(t))
  const store = createQueryStore({ ...server.db, list } as DbAdapter, qc, undefined, sync, downloads)
  sync.onConfirmed(store.confirmed)
  sync.setOwner(user)
  sync.setAccess(unlocked, ask)
  const app = { sync, store, connection, qc, api: createApi({ ...store, peek: store.shown } as any), close: () => { sync.setActive(false); sync.setOwner(null); qc.clear() } }
  running.push(app)
  return app
}
type App = ReturnType<typeof start>
/** Everything that is under way gets on, without the clock moving. */
const settle = () => vi.advanceTimersByTimeAsync(0)
const wait = async (ms: number) => { clock += ms; await vi.advanceTimersByTimeAsync(ms) }
const theirs = async (table: string, row: object) => (await server.other.insert(table, [row]))[0]
const writes = () => server.writes() as string[]
/** The next request of this name gets its answer only when the returned function is called. */
function hold(name: 'insert' | 'update') {
  const real = server.other[name]
  let answer = () => {}
  const open = new Promise<void>((r) => { answer = r })
  server.other[name] = async (...args: unknown[]) => { server.other[name] = real; await open; return real(...args) }
  return answer
}
const status = (app: App) => { const s = app.sync.getStatus(); return [s.waiting, s.failed, s.conflicts] }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  clock = TEN
  server = createTestServer(ME)
  p = phone({ plain: true })
  running = []
})
afterEach(() => { running.forEach((a) => a.close()); vi.useRealTimers() })

const ROWS: Record<string, [row: any, edit: any]> = {
  tasks: [{ title: 'Milk', due_date: '2026-12-24' }, { title: 'Bread' }],
  habit_logs: [{ habit_id: 'h1', log_date: '2026-12-24', status: 'done' }, { status: 'skipped' }],
  transactions: [{ type: 'expense', amount_paise: 500, category: 'Food', txn_date: '2026-12-24' }, { amount_paise: 700 }],
  notes: [{ title: 'Idea', body: 'x' }, { body: 'y' }],
  journal_entries: [{ entry_date: '2026-12-24', body: 'Good' }, { mood: 4 }],
  food_logs: [{ log_date: '2026-12-24', name: 'Idli', calories: 120 }, { calories: 240 }],
  health_logs: [{ log_date: '2026-12-24', mood: 4 }, { mood: 5 }],
  sleep_sessions: [{ log_date: '2026-12-24', start_time: '23:00', end_time: '06:30' }, { end_time: '07:00' }],
  body_measurements: [{ measured_on: '2026-12-24', waist_cm: 80 }, { waist_cm: 79 }],
}

describe('without a connection', () => {
  it.each(Object.keys(ROWS))('%s: adding, editing and deleting is on the screen at once and on the server later, as it was done then', async (table) => {
    expect(WAITS.has(table)).toBe(true)
    const [row, edit] = ROWS[table]!
    const [was, gone] = [await theirs(table, { ...row, ...uniqueOf(table, 1) }), await theirs(table, { ...row, ...uniqueOf(table, 2) })]
    const app = start()
    await app.store.load(table)
    server.online = false
    const added: any = await app.store.insert(table, row)
    expect(added).toMatchObject({ ...row, id: expect.any(String), created_at: '2026-12-24T10:00:00.000Z' })
    expect(await app.store.update(table, was.id, edit)).toMatchObject({ id: was.id, ...edit })
    await app.store.remove(table, gone.id)
    const screen = [{ id: was.id, ...edit }, { id: added.id, ...row }]
    expect(app.store.peek(table)).toMatchObject(screen)
    expect(app.sync.getStatus()).toMatchObject({ offline: true, waiting: 3, failed: 0, conflicts: 0 })
    expect(server.rows(table)).toHaveLength(2) // nothing has reached it

    server.online = true
    await wait(3 * 3600_000)
    expect(app.sync.getStatus()).toMatchObject({ offline: false, sending: false, total: 0 })
    expect(server.rows(table)).toHaveLength(2)
    expect(server.rows(table)).toMatchObject(screen)
    expect(server.rows(table)[1].created_at).toBe('2026-12-24T10:00:00.000Z')
    expect(app.store.peek(table)).toMatchObject(screen)
    expect(app.store.peek(table)).toEqual(server.rows(table)) // the server's own rows by now
    expect(p.disk.size).toBe(0)
  })
  it('the first save finds out, the next ones do not wait for it again', async () => {
    const app = start()
    server.online = false
    await app.store.insert('tasks', { title: 'a' })
    const before = server.log.length
    await app.store.insert('tasks', { title: 'b' })
    expect(server.log.length).toBe(before)
    expect(app.store.shown('tasks')).toMatchObject([{ title: 'a' }, { title: 'b' }])
  })
  it('several edits of one row become one, a row that was added and deleted is never sent', async () => {
    const app = start()
    server.online = false
    await app.store.insert('notes', { title: 'n' }) // the one that finds out: it may have arrived, so nothing is folded into it
    const kept: any = await app.store.insert('tasks', { title: 'a' })
    const undone: any = await app.store.insert('tasks', { title: 'typo' })
    await app.store.update('tasks', kept.id, { title: 'b' })
    await app.store.update('tasks', kept.id, { due_date: '2026-12-25' })
    await app.store.remove('tasks', undone.id)
    expect(app.sync.entries()).toMatchObject([{ table: 'notes' }, { kind: 'insert', rows: [{ title: 'b', due_date: '2026-12-25' }] }])
    server.online = true
    await wait(1000)
    expect(server.rows('tasks')).toMatchObject([{ id: kept.id, title: 'b', due_date: '2026-12-25' }])
    expect(writes().filter((w) => w.endsWith('tasks'))).toEqual(['insert tasks'])
  })
  it('a habit: tick, untick and tick again leave one log for the day', async () => {
    const log = await theirs('habit_logs', { habit_id: 'h1', log_date: '2026-12-23', status: 'skipped' })
    const app = start()
    await app.store.load('habit_logs')
    server.online = false
    await app.api.setHabitStatus('h1', '2026-12-24', 'done')
    await app.api.setHabitStatus('h1', '2026-12-24', null)
    await app.api.setHabitStatus('h1', '2026-12-24', 'done')
    expect(await app.api.setHabitStatus('h1', '2026-12-23', 'done')).toMatchObject({ id: log.id, status: 'done' })
    expect(app.sync.entries().at(-1)).toMatchObject({ rowId: log.id })
    expect(app.store.shown('habit_logs')).toMatchObject([{ log_date: '2026-12-23', status: 'done' }, { log_date: '2026-12-24', status: 'done' }])
    server.online = true
    await wait(2000)
    expect(server.rows('habit_logs')).toMatchObject([{ id: log.id, status: 'done' }, { log_date: '2026-12-24', status: 'done' }])
    expect(app.store.shown('habit_logs')).toHaveLength(2)
  })
  it('a repeating task: ticking it makes the next one, once', async () => {
    const task = await theirs('tasks', { title: 'Water plants', due_date: '2026-12-24', status: 'pending', recurrence: 'daily', series_id: 's1' })
    const app = start()
    await app.store.load('tasks')
    server.online = false
    await app.api.setTaskStatus(task, 'done', '2026-12-24')
    expect(app.store.shown('tasks')).toMatchObject([{ status: 'done' }, { due_date: '2026-12-25', status: 'pending' }])
    await server.other.update('tasks', task.id, { title: 'Water the garden' })
    server.online = true
    await wait(2000)
    expect(server.rows('tasks')).toMatchObject([{ status: 'done' }, { title: 'Water the garden', due_date: '2026-12-25', status: 'pending' }])
    expect(app.store.peek('tasks')).toEqual(server.rows('tasks'))
  })
  it('a row of a list that was never opened: the caller gets back what was changed, and only that is sent', async () => {
    const theirsNow = await theirs('tasks', { title: 'Milk', notes: 'two litres' })
    const app = start()
    server.online = false
    expect(await app.store.update('tasks', theirsNow.id, { title: 'Bread' })).toEqual({ id: theirsNow.id, title: 'Bread' })
    expect(app.store.shown('tasks')).toEqual([]) // half a row is not put on the screen
    server.online = true
    await wait(1000)
    expect(app.sync.getStatus().total).toBe(0)
    expect(server.rows('tasks')).toMatchObject([{ title: 'Bread', notes: 'two litres' }])
  })
  it('several rows at once, and several deleted at once', async () => {
    const app = start()
    await app.store.load('notes')
    server.online = false
    const [a, b]: any = await app.store.insert('notes', [{ title: 'a' }, { title: 'b' }])
    await app.store.upsert('notes', [{ id: a.id, title: 'A' }, { title: 'c' }])
    expect(app.store.peek('notes')).toMatchObject([{ title: 'A' }, { title: 'b' }, { title: 'c' }])
    await app.store.removeMany('notes', [a.id, b.id])
    expect(app.store.peek('notes')).toMatchObject([{ title: 'c' }])
    // A deletion that is thrown away again: the rows are back, because the app never forgot them.
    const [x, y] = [await theirs('tasks', { title: 'x' }), await theirs('tasks', { title: 'y' })]
    app.qc.setQueryData(tableKey('tasks'), [x, y])
    await app.store.remove('tasks', x.id)
    await app.store.removeMany('tasks', [y.id])
    expect(app.store.peek('tasks')).toEqual([])
    for (const e of app.sync.entries().filter((o) => o.table === 'tasks')) app.sync.discard(e.id)
    expect(app.store.peek('tasks')).toEqual([x, y])
    server.online = true
    await wait(2000)
    expect(server.rows('notes')).toMatchObject([{ title: 'c' }])
    expect(app.store.peek('notes')).toEqual(server.rows('notes'))
  })
  it('what the server has to work out says so, and nothing of it waits', async () => {
    const app = start()
    server.online = false
    await expect(app.store.insert('goals', { title: 'Run' })).rejects.toMatchObject({ isNetwork: true })
    await expect(app.store.update('goals', 'g', { title: 'Run' })).rejects.toMatchObject({ isNetwork: true })
    await expect(app.store.upsert('user_settings', { theme: 'dark' }, { onConflict: 'user_id' })).rejects.toMatchObject({ isNetwork: true })
    await expect(app.store.remove('goals', 'g')).rejects.toMatchObject({ isNetwork: true })
    await expect(app.api.addWater('2026-12-24', 250)).rejects.toMatchObject({ isNetwork: true })
    expect(app.sync.getStatus().total).toBe(0)
    expect(p.disk.size).toBe(0)
  })
  it('a phone that cannot write it down does not say it was saved', async () => {
    const app = start()
    p.state.vaultFails = true
    server.online = false
    await expect(app.store.insert('tasks', { title: 'a' })).rejects.toMatchObject({ isNetwork: true })
    await expect(app.store.insert('tasks', { title: 'b' })).rejects.toMatchObject({ isNetwork: true, message: expect.stringMatching(/Nothing was saved/) })
    expect(app.store.shown('tasks')).toEqual([])
    expect(app.sync.getStatus().total).toBe(0)
  })
  it('a task is completed from what is on the screen, without waiting for a download that does not come', async () => {
    const app = start()
    const row = { id: 't1', title: 'shown', status: 'pending' }
    server.silent = ['list']
    let got: any
    void app.store.current('tasks', row).then((r: any) => { got = r })
    await settle()
    expect(got).toBeUndefined()
    app.connection.lost()
    await settle()
    expect(got).toBe(row)
    expect(await app.store.current('tasks', row)).toBe(row) // known by now: not even asked
    const lists = () => server.log.filter(([name]: any) => name === 'list').length
    expect(lists()).toBe(1)
    const other = start()
    other.connection.lost()
    expect(await other.store.current('tasks', row)).toBe(row)
    expect(lists()).toBe(1)
    await expect(start().store.current('goals', row)).resolves.toBe(row)
  })
  it('when the download says so itself it goes by the screen too, but not when the server refuses', async () => {
    const row = { id: 't1', title: 'shown' }
    server.online = false
    expect(await start().store.current('tasks', row)).toBe(row)
    server.online = true
    server.other.list = async () => { throw Object.assign(new Error('no'), { code: '42501' }) }
    await expect(start().store.current('tasks', row)).rejects.toMatchObject({ code: '42501' })
  })
})
/** Values that make a second and third row of a table possible under its unique rule. */
function uniqueOf(table: string, n: number): object {
  const day = `2026-12-${20 + n}`
  return ({ habit_logs: { log_date: day }, journal_entries: { entry_date: day }, health_logs: { log_date: day }, sleep_sessions: { log_date: day }, body_measurements: { measured_on: day } } as any)[table] ?? {}
}

describe('with a connection', () => {
  it('a save goes straight to the server, under an id made here; a refusal is said at once and nothing waits', async () => {
    const app = start()
    await app.store.load('tasks')
    const row: any = await app.store.insert('tasks', { title: 'a' })
    expect(server.rows('tasks')).toMatchObject([{ id: row.id, title: 'a' }])
    expect(app.store.peek('tasks')).toEqual(server.rows('tasks'))
    server.refuse = [Object.assign(new Error('bad value'), { code: '23514' })]
    await expect(app.store.update('tasks', row.id, { status: 'nonsense' })).rejects.toMatchObject({ code: '23514' })
    expect(app.sync.getStatus()).toMatchObject({ total: 0, offline: false })
    expect(app.store.peek('tasks')).toMatchObject([{ title: 'a', status: 'pending' }])
    expect(p.disk.size).toBe(0)
  })
  it('the answer got lost: the row is not added a second time', async () => {
    const app = start()
    await app.store.load('transactions')
    server.lose = ['insert']
    const row: any = await app.store.insert('transactions', { amount_paise: 500, type: 'expense' })
    expect(app.sync.entries()).toMatchObject([{ tried: true }])
    await wait(1000)
    expect(server.rows('transactions')).toMatchObject([{ id: row.id }])
    expect(writes()).toEqual(['insert transactions'])
    expect(app.store.peek('transactions')).toEqual(server.rows('transactions'))
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('a connection that has gone quiet: after ten seconds it is kept, and it is not added a second time', async () => {
    const app = start()
    server.silent = ['insert']
    let row: any
    void app.store.insert('tasks', { title: 'a' }).then((r: any) => { row = r })
    await wait(9_900)
    expect(row).toBeUndefined()
    await wait(200)
    expect(row).toMatchObject({ title: 'a' })
    expect(server.log[0].at(-1).signal.aborted).toBe(true) // and is not left to arrive some time later
    expect(app.sync.getStatus()).toMatchObject({ offline: true, waiting: 1 })
    await wait(1000)
    expect(server.rows('tasks')).toMatchObject([{ id: row.id }])
    expect(writes()).toEqual(['insert tasks'])
    expect(app.sync.getStatus()).toMatchObject({ offline: false, total: 0 })
  })
  it('the connection is back before the change has been written down: it is sent all the same', async () => {
    const app = start()
    await settle()
    const find = p.vault.find
    let written = () => {}
    p.vault.find = async (u) => { await new Promise<void>((r) => { written = r }); return find(u) }
    server.online = false
    const saving = app.store.insert('tasks', { title: 'a' })
    await settle()
    server.online = true
    app.connection.reached() // something else got an answer
    p.vault.find = find
    written()
    await saving
    await wait(300)
    expect(server.rows('tasks')).toMatchObject([{ title: 'a' }])
  })
  it('goes behind a change of the same row that still waits, even when the connection is back', async () => {
    const task = await theirs('tasks', { title: 'a', status: 'pending' })
    const app = start()
    await app.store.load('tasks')
    server.online = false
    await app.store.update('tasks', task.id, { status: 'done' })
    server.online = true
    app.connection.reached() // something else got an answer
    await app.store.update('tasks', task.id, { status: 'pending' })
    await wait(1000)
    expect(server.rows('tasks')).toMatchObject([{ status: 'pending' }])
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('several rows deleted at once, one of them with a refused change: that change goes with it, and nothing else is needed to send them', async () => {
    const app = start()
    const [a, b] = [await theirs('tasks', { title: 'a' }), await theirs('tasks', { title: 'b' })]
    await app.store.load('tasks')
    server.online = false
    await app.store.update('tasks', a.id, { status: 'nonsense' })
    server.online = true
    server.refuse = [Object.assign(new Error('bad value'), { code: '23514' })]
    await wait(1000)
    expect(status(app)).toEqual([0, 1, 0])
    await app.store.removeMany('tasks', [a.id, b.id])
    expect(status(app)).toEqual([2, 0, 0])
    await wait(300)
    expect(server.rows('tasks')).toEqual([])
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('two saves of the same row arrive in the order they were made; other rows do not wait', async () => {
    const app = start()
    const [a, b] = [await theirs('tasks', { title: 'a' }), await theirs('tasks', { title: 'b' })]
    await app.store.load('tasks')
    server.silent = ['update']
    const first = app.store.update('tasks', a.id, { title: 'first' })
    const second = app.store.update('tasks', a.id, { title: 'second' })
    await app.store.update('tasks', b.id, { title: 'other' })
    expect(server.rows('tasks')).toMatchObject([{ title: 'first' }, { title: 'other' }])
    await wait(10_000)
    await Promise.all([first, second])
    await wait(5000)
    expect(server.rows('tasks')).toMatchObject([{ title: 'second' }, { title: 'other' }])
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('a list that was asked for before a waiting change arrived does not take it off the screen', async () => {
    const app = start()
    await app.store.load('tasks')
    server.online = false
    await app.store.insert('tasks', { title: 'mine' })
    server.online = true
    // The list is read by the server before the change, and arrives after it.
    const real = server.db.list
    let arrive = () => {}
    const slow = (table: string) => real(table).then((rows: any) => new Promise((r) => { arrive = () => r(rows) }))
    const downloads = createDownloads()
    const store = createQueryStore({ ...server.db, list: downloads.watched(slow) } as DbAdapter, app.qc, undefined, app.sync, downloads)
    app.sync.onConfirmed(store.confirmed)
    const refresh = store.refetch('tasks')
    await settle()
    await wait(1000)
    expect(status(app)).toEqual([0, 0, 0])
    arrive()
    await refresh
    expect(store.peek('tasks')).toMatchObject([{ title: 'mine' }])
  })
  it('a waiting change that arrives does not make its table look freshly downloaded', async () => {
    const app = start()
    await app.store.load('tasks')
    const at = app.qc.getQueryState(tableKey('tasks'))!.dataUpdatedAt
    server.online = false
    await app.store.insert('tasks', { title: 'a' })
    server.online = true
    vi.spyOn(Date, 'now').mockReturnValue(at + 60_000)
    await wait(1000)
    expect(app.qc.getQueryState(tableKey('tasks'))).toMatchObject({ dataUpdatedAt: at, data: [{ title: 'a' }] })
    vi.restoreAllMocks()
  })
})

describe('trying again', () => {
  const tried = () => server.log.length
  it('later and later, at most half a minute apart, as long as something waits; a request that gets an answer ends it', async () => {
    const app = start()
    server.online = false
    app.connection.lost()
    await wait(600_000)
    expect([tried(), vi.getTimerCount()]).toEqual([0, 0]) // nothing waits
    app.connection.reached()
    await app.store.insert('tasks', { title: 'a' })
    const at: number[] = []
    for (let s = 0; s < 300; s++) {
      const n = tried()
      await wait(1000)
      if (tried() > n) at.push(s)
    }
    expect(at.slice(0, 5)).toEqual([0, 2, 6, 14, 30])
    expect(Math.max(...at.slice(1).map((s, i) => s - at[i]!))).toBeLessThanOrEqual(31)
    expect(at.length).toBeLessThan(16)
    server.online = true
    await app.store.refetch('tasks') // does not go through the queue
    app.connection.reached() // what the watched fetch would say
    await settle()
    expect(server.rows('tasks')).toHaveLength(1)
    await wait(60_000)
    const n = tried()
    await wait(600_000)
    expect(tried()).toBe(n)
  })
  it('not while the app is in the background; at once when it comes back', async () => {
    const app = start()
    server.online = false
    await app.store.insert('tasks', { title: 'a' })
    app.sync.setActive(false)
    const n = tried()
    server.online = true
    app.sync.tryNow()
    await settle()
    expect(vi.getTimerCount()).toBe(0)
    await wait(600_000)
    expect(tried()).toBe(n)
    app.sync.setActive(true)
    app.sync.setActive(true)
    await settle()
    expect(server.rows('tasks')).toHaveLength(1)
    // And with the connection thought to be there.
    server.online = false
    await app.store.insert('tasks', { title: 'b' })
    app.sync.setActive(false)
    server.online = true
    app.connection.reached()
    await settle()
    expect(server.rows('tasks')).toHaveLength(1)
    app.sync.setActive(true)
    await settle()
    expect(server.rows('tasks')).toHaveLength(2)
  })
  it('at once when the person asks, and soon after a new change', async () => {
    const app = start()
    server.online = false
    await app.store.insert('tasks', { title: 'a' })
    await wait(100_000)
    const n = tried()
    app.sync.tryNow()
    await settle()
    expect(tried()).toBe(n + 1)
    await wait(2100)
    expect(tried()).toBe(n + 2) // in vain, but it looks more often again
    server.online = true
    app.sync.tryNow()
    await settle()
    expect(server.rows('tasks')).toHaveLength(1)
    server.online = false
    await app.store.insert('tasks', { title: 'b' })
    await wait(100_000)
    server.online = true
    await app.store.insert('tasks', { title: 'c' })
    expect(server.rows('tasks')).toHaveLength(1)
    await wait(300)
    expect(server.rows('tasks')).toHaveLength(3)
  })
  it('a server that has a hiccup is asked again by itself', async () => {
    const app = start()
    server.online = false
    await app.store.insert('tasks', { title: 'a' })
    server.online = true
    server.refuse = [Object.assign(new Error('bad gateway'), { status: 502 })]
    await wait(1000)
    expect(app.sync.getStatus()).toMatchObject({ offline: false, waiting: 1 })
    await wait(3000)
    expect(server.rows('tasks')).toHaveLength(1)
  })
  it('refused for good: it stays, and the person can try again or throw it away', async () => {
    const app = start()
    await app.store.load('tasks')
    server.online = false
    await app.store.insert('tasks', { title: 'a' })
    server.online = true
    server.refuse = [Object.assign(new Error('no'), { code: '23514' }), Object.assign(new Error('no'), { code: '23514' })]
    await wait(1000)
    expect(status(app)).toEqual([0, 1, 0])
    expect(app.store.peek('tasks')).toHaveLength(1)
    app.sync.retry(app.sync.entries()[0]!.id)
    await settle()
    expect(status(app)).toEqual([0, 1, 0])
    app.sync.discard(app.sync.entries()[0]!.id)
    await settle()
    expect(status(app)).toEqual([0, 0, 0])
    expect(app.store.peek('tasks')).toEqual([])
    expect(p.disk.size).toBe(0)
  })
  it('an expired sign-in: nothing is lost, and a new one lets it go', async () => {
    const app = start()
    server.online = false
    await app.store.insert('tasks', { title: 'a' })
    server.online = true
    const { get } = server.other
    server.other.get = async () => { throw Object.assign(new Error('JWT expired'), { code: 'PGRST301' }) }
    await wait(1000)
    expect(app.sync.getStatus()).toMatchObject({ offline: false, signIn: true, waiting: 1 }) // a no is an answer too
    server.other.get = get
    app.sync.setOwner(ME) // renewed
    await settle()
    expect(app.sync.getStatus()).toMatchObject({ signIn: false, total: 0 })
    app.sync.setOwner(ME) // every other news about the sign-in
    expect(server.rows('tasks')).toHaveLength(1)
  })
})

describe('the same row changed on another device meanwhile', () => {
  const both = async (mine: Record<string, unknown>, other: object) => {
    const task = await theirs('tasks', { title: 'a', notes: '', priority: 'low' })
    const app = start()
    await app.store.load('tasks')
    server.online = false
    await app.store.update('tasks', task.id, mine)
    await server.other.update('tasks', task.id, other)
    server.online = true
    await wait(1000)
    return app
  }
  it('different fields: both are kept', async () => {
    const app = await both({ title: 'mine' }, { notes: 'theirs' })
    expect(server.rows('tasks')).toMatchObject([{ title: 'mine', notes: 'theirs' }])
    expect(app.store.peek('tasks')).toMatchObject([{ title: 'mine', notes: 'theirs' }])
    expect(status(app)).toEqual([0, 0, 0])
  })
  it.each([['mine' as const, 'mine'], ['theirs' as const, 'theirs']])('the same field: the person is asked, and %s it is', async (choice, title) => {
    const app = await both({ title: 'mine', priority: 'high' }, { title: 'theirs' })
    expect(status(app)).toEqual([0, 0, 1])
    expect(server.rows('tasks')).toMatchObject([{ title: 'theirs' }])
    expect(app.store.peek('tasks')).toMatchObject([{ title: 'mine' }]) // what the person last saw themself do
    app.sync.resolve(app.sync.entries()[0]!.id, choice)
    await settle()
    expect(server.rows('tasks')).toMatchObject([{ title, priority: 'high' }])
    expect(app.store.peek('tasks')).toMatchObject([{ title, priority: 'high' }])
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('deleted here, changed there: the person is asked', async () => {
    const task = await theirs('tasks', { title: 'a' })
    const app = start()
    await app.store.load('tasks')
    server.online = false
    await app.store.remove('tasks', task.id)
    await server.other.update('tasks', task.id, { title: 'theirs' })
    server.online = true
    await wait(1000)
    expect(status(app)).toEqual([0, 0, 1])
    expect(server.rows('tasks')).toMatchObject([{ title: 'theirs' }])
  })
  it('a row that is only added if there is none: the one from the other device stands, and nobody is asked', async () => {
    const app = start()
    server.online = false
    await app.store.upsert('health_logs', { log_date: '2026-12-24', steps: 1 }, { onConflict: 'user_id,log_date', ignoreDuplicates: true })
    await theirs('health_logs', { log_date: '2026-12-24', steps: 2 })
    server.online = true
    await wait(1000)
    expect(server.rows('health_logs')).toMatchObject([{ steps: 2 }])
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('an answer given without a connection is sent when it is back', async () => {
    const app = await both({ title: 'mine' }, { title: 'theirs' })
    app.connection.lost()
    app.sync.resolve(app.sync.entries()[0]!.id, 'mine')
    await wait(300)
    expect(server.rows('tasks')).toMatchObject([{ title: 'mine' }])
  })
})

describe('the app is closed and opened again', () => {
  it('the changes are still there, on the screen and in order, and are sent once', async () => {
    const task = await theirs('tasks', { title: 'a', status: 'pending' })
    const first = start()
    await first.store.load('tasks')
    server.online = false
    await first.store.update('tasks', task.id, { status: 'done' })
    await first.store.insert('tasks', { title: 'new' })
    first.close()
    clock += 24 * 3600_000
    const app = start()
    await settle()
    expect(app.sync.getStatus()).toMatchObject({ offline: true, waiting: 2 })
    app.qc.setQueryData(tableKey('tasks'), [task]) // the list as the server had it
    expect(app.store.peek('tasks')).toMatchObject([{ status: 'done' }, { title: 'new', created_at: '2026-12-24T10:00:00.000Z' }])
    server.online = true
    await wait(60_000)
    expect(server.rows('tasks')).toMatchObject([{ status: 'done' }, { title: 'new', created_at: '2026-12-24T10:00:00.000Z' }])
    expect(status(app)).toEqual([0, 0, 0])
    expect(p.disk.size).toBe(0)
  })
  it('closed right after a change was sent: it is not added a second time', async () => {
    const first = start()
    server.online = false
    await first.store.insert('tasks', { title: 'a' })
    server.online = true
    server.silent = ['insert']
    await wait(1000)
    expect(server.rows('tasks')).toHaveLength(1)
    first.close()
    const app = start()
    await wait(1000)
    expect(server.rows('tasks')).toHaveLength(1)
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('a save made before the waiting changes have been read goes behind them all the same', async () => {
    const task = await theirs('tasks', { title: 'a', status: 'pending' })
    const first = start()
    server.online = false
    await first.store.update('tasks', task.id, { status: 'done' })
    first.close()
    server.online = true
    const app = start()
    await app.store.update('tasks', task.id, { status: 'pending' }) // at once
    await wait(5000)
    expect(server.rows('tasks')).toMatchObject([{ status: 'pending' }])
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('a key store that is busy at the start is not "nothing waits": it is read later', async () => {
    const first = start()
    server.online = false
    await first.store.insert('tasks', { title: 'a' })
    first.close()
    server.online = true
    p.state.vaultFails = true
    const app = start()
    await settle()
    expect(status(app)).toEqual([0, 0, 0])
    expect(await app.sync.count(ME)).toBe(1)
    p.state.vaultFails = false
    app.sync.tryNow()
    await settle()
    expect(server.rows('tasks')).toHaveLength(1)
  })
})

describe('somebody else on the same phone', () => {
  it('sees nothing of it and sends nothing of it; it goes out when its owner is back', async () => {
    const app = start()
    server.online = false
    await app.store.insert('tasks', { title: 'private' })
    server.online = true
    server.user = SOMEONE_ELSE
    app.sync.setOwner(SOMEONE_ELSE)
    app.qc.clear()
    app.sync.setAccess(true)
    await wait(60_000)
    expect(app.sync.entries()).toEqual([])
    expect(app.sync.getStatus().total).toBe(0)
    expect(app.store.shown('tasks')).toEqual([])
    expect(server.rows('tasks')).toEqual([])
    expect(await app.sync.count(ME)).toBe(1)
    expect(await app.sync.count(SOMEONE_ELSE)).toBe(0)
    await app.store.insert('tasks', { title: 'theirs' })
    await wait(1000)
    app.sync.setOwner(null)
    server.user = ME
    app.sync.setOwner(ME)
    app.sync.setAccess(true)
    await wait(60_000)
    expect(server.rows('tasks').map((t: any) => [t.title, t.user_id])).toEqual([['theirs', SOMEONE_ELSE], ['private', ME]])
  })
  it('a save that is under way when the person changes is neither kept for nor shown to the next one', async () => {
    const app = start()
    server.silent = ['insert']
    const saving = app.store.insert('tasks', { title: 'private' }).catch((e: any) => e)
    await settle()
    app.sync.setOwner(SOMEONE_ELSE)
    app.sync.setAccess(true)
    await wait(10_000)
    expect(await saving).toMatchObject({ isNetwork: true })
    expect(app.sync.entries()).toEqual([])
    expect(p.disk.size).toBe(0)
  })
  it('an account that was deleted leaves nothing behind', async () => {
    const app = start()
    server.online = false
    await app.store.insert('tasks', { title: 'a' })
    expect(await app.sync.count(ME)).toBe(1)
    await app.sync.wipe(ME)
    expect([p.disk.size, p.keys.size, app.sync.getStatus().total]).toEqual([0, 0, 0])
  })
})

describe('the app lock', () => {
  it('nothing is read, shown or sent while the app is locked; how many wait is known all the same', async () => {
    const app = start()
    await app.store.load('tasks')
    server.online = false
    await app.store.insert('tasks', { title: 'a' })
    app.sync.setAccess(false)
    server.online = true
    await wait(600_000)
    expect(app.sync.entries()).toEqual([])
    expect(app.sync.holds('tasks')).toBe(false)
    expect(app.store.peek('tasks')).toEqual([])
    expect(app.sync.getStatus().total).toBe(0)
    expect(server.rows('tasks')).toEqual([])
    expect(await app.sync.count(ME)).toBe(1)
    app.sync.setAccess(true)
    app.sync.setAccess(true)
    await settle()
    expect(server.rows('tasks')).toMatchObject([{ title: 'a' }])
  })
  it('locked again before the waiting changes have been read: nothing of them is shown or sent', async () => {
    const before = start()
    server.online = false
    await before.store.insert('tasks', { title: 'a' })
    before.close()
    server.online = true
    const [app, n] = [start(), server.log.length]
    app.sync.setAccess(false)
    await wait(600_000)
    expect(server.log).toHaveLength(n)
    expect(app.sync.getStatus().total).toBe(0)
  })
  it('locked in the middle of sending: what has not been sent yet waits', async () => {
    const note = await theirs('notes', { title: 'old' })
    const app = start()
    server.online = false
    for (const title of ['a', 'b']) await app.store.insert('tasks', { title })
    server.online = true
    const answer = hold('insert')
    await wait(1000)
    server.silent = ['update']
    const saving = app.store.update('notes', note.id, { title: 'n' }) // the queue has to stay open for this one
    await settle()
    app.sync.setAccess(false)
    answer()
    await wait(600_000)
    await saving
    expect(server.rows('tasks')).toMatchObject([{ title: 'a' }])
    app.sync.setAccess(true)
    await wait(1000)
    expect(server.rows('tasks')).toMatchObject([{ title: 'a' }, { title: 'b' }])
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('nothing is on the screen from the moment it locks, also while a save is still under way', async () => {
    const app = start()
    server.online = false
    await app.store.insert('tasks', { title: 'refused' })
    server.online = true
    server.refuse = [Object.assign(new Error('no'), { code: '23514' })]
    await wait(1000)
    expect(status(app)).toEqual([0, 1, 0])
    const answer = hold('insert')
    const saving = app.store.insert('notes', { title: 'n' })
    await settle()
    expect(app.store.shown('tasks')).toHaveLength(1)
    app.sync.setAccess(false)
    expect([app.store.shown('tasks'), app.sync.entries(), app.sync.getStatus().total]).toEqual([[], [], 0])
    answer()
    await saving
  })
  it('a change that was being saved when it locked is not lost', async () => {
    const app = start()
    server.silent = ['insert', 'insert']
    const saving = app.store.insert('tasks', { title: 'a' })
    const second = app.store.insert('notes', { title: 'n' })
    await settle()
    app.sync.setAccess(false)
    await wait(10_000)
    await Promise.all([saving, second])
    expect(await app.sync.count(ME)).toBe(2)
    app.sync.setAccess(true)
    await wait(1000)
    expect(server.rows('tasks')).toHaveLength(1)
    expect(server.rows('notes')).toHaveLength(1)
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('one that had to wait for an earlier save of the same row is not sent to a locked server', async () => {
    const task = await theirs('tasks', { title: 'a' })
    const app = start()
    const answer = hold('update')
    const saves = [app.store.update('tasks', task.id, { title: 'b' }), app.store.update('tasks', task.id, { title: 'c' })]
    await settle()
    app.sync.setAccess(false)
    server.locked = () => true
    answer()
    await Promise.all(saves)
    server.locked = () => false
    app.sync.setAccess(true)
    await wait(5000)
    expect(server.rows('tasks')).toMatchObject([{ title: 'c' }])
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('locked and unlocked again at once: the same changes, sent once', async () => {
    const app = start()
    server.online = false
    await app.store.insert('tasks', { title: 'a' })
    await app.store.insert('tasks', { title: 'b' })
    server.online = true
    app.connection.reached()
    app.sync.setAccess(false)
    app.sync.setAccess(true)
    await wait(5000)
    expect(server.rows('tasks')).toHaveLength(2)
    expect(status(app)).toEqual([0, 0, 0])
  })
  it('locked on the server only: the changes wait and are not called deleted', async () => {
    const task = await theirs('tasks', { title: 'a' })
    const app = start()
    await app.store.load('tasks')
    server.online = false
    await app.store.update('tasks', task.id, { title: 'b' })
    server.online = true
    server.locked = () => true
    await wait(1000)
    expect(status(app)).toEqual([1, 0, 0])
    server.locked = () => false
    await wait(61_000)
    expect(server.rows('tasks')).toMatchObject([{ title: 'b' }])
  })
})

describe('the app was opened without an answer about its lock', () => {
  /** One change waits from last time. */
  const leftOver = async () => {
    const before = start()
    server.online = false
    await before.store.insert('tasks', { title: 'from last time' })
    before.close()
    server.log.length = 0
  }
  const titles = () => server.rows('tasks').map((r: any) => r.title)
  it('changes are shown and kept, but nothing is sent before there is one, whatever the connection does', async () => {
    await leftOver()
    const ask = vi.fn()
    const app = start(ME, { ask })
    await settle()
    expect(app.store.shown('tasks')).toMatchObject([{ title: 'from last time' }])
    await app.store.insert('tasks', { title: 'now' })
    expect(app.store.shown('tasks')).toMatchObject([{ title: 'from last time' }, { title: 'now' }])
    app.connection.lost()
    app.sync.setActive(false)
    app.sync.setActive(true)
    await wait(600_000)
    expect(vi.getTimerCount()).toBe(0)
    server.online = true
    app.connection.reached()
    await app.store.insert('tasks', { title: 'the server is there by now' })
    app.sync.setActive(false)
    app.sync.setActive(true)
    await wait(600_000)
    expect([server.log, ask.mock.calls.length, vi.getTimerCount()]).toEqual([[], 0, 0])
    expect(status(app)).toEqual([3, 0, 0])

    app.sync.setAccess(true) // the answer: no lock
    await wait(1000)
    expect(titles()).toEqual(['from last time', 'now', 'the server is there by now'])
    expect(status(app)).toEqual([0, 0, 0])
    await app.store.insert('tasks', { title: 'direct' })
    expect(titles()).toHaveLength(4)
  })
  it('"Try now" asks for the answer', async () => {
    await leftOver()
    const ask = vi.fn()
    const app = start(ME, { ask })
    await settle()
    app.sync.tryNow()
    await settle()
    expect(ask).toHaveBeenCalledTimes(1)
    expect(server.log).toEqual([])
    app.sync.setAccess(true)
    await wait(1000)
    app.sync.tryNow()
    expect(ask).toHaveBeenCalledTimes(1)
  })
  it('the answer is a lock: nothing is shown any more, and nothing is sent until it is open', async () => {
    await leftOver()
    server.online = true
    const app = start(ME, { ask: () => {} })
    await app.store.insert('tasks', { title: 'now' })
    app.sync.setAccess(false)
    await wait(600_000)
    expect([app.store.shown('tasks'), app.sync.entries(), app.sync.getStatus().total, server.log]).toEqual([[], [], 0, []])
    expect(await app.sync.count(ME)).toBe(2)
    app.sync.setAccess(true)
    await wait(1000)
    expect(titles()).toEqual(['from last time', 'now'])
  })
  it('the answer is there before the waiting changes have been read', async () => {
    await leftOver()
    server.online = true
    const app = start(ME, { ask: () => {} })
    app.sync.setAccess(true)
    await wait(1000)
    expect(titles()).toEqual(['from last time'])
  })
})

it('before each new attempt it lets go what would hold the request back', async () => {
  const wake = vi.fn()
  const app = start(ME, { wake })
  await app.store.insert('tasks', { title: 'a' })
  expect(wake).not.toHaveBeenCalled()
  server.online = false
  await app.store.insert('tasks', { title: 'b' })
  await wait(1000)
  expect(wake).toHaveBeenCalledTimes(1)
  app.sync.tryNow()
  expect(wake).toHaveBeenCalledTimes(2)
})

describe('what a screen draws', () => {
  it('the same rows are the same array, and only a change to them is news', async () => {
    const app = start()
    const seen: string[] = []
    app.sync.subscribeRows(() => seen.push('rows'))
    const off = app.sync.subscribe(() => seen.push('any'))
    const rows = [{ id: 't1', title: 'a' }]
    expect(app.sync.overlay('tasks', rows)).toBe(rows)
    server.online = false
    expect(await app.store.update('tasks', 't1', { title: 'b' })).toEqual({ id: 't1', title: 'b' }) // the store itself has never loaded it
    const out = app.sync.overlay('tasks', rows)
    expect(out).toEqual([{ id: 't1', title: 'b' }])
    const [version, waiting, changes] = [app.sync.rowsVersion(), app.sync.waitingFor('tasks'), app.sync.entries()]
    expect(seen.filter((s) => s === 'rows')).toHaveLength(1)
    seen.length = 0
    await wait(20_000) // tried several times, in vain
    expect(seen).toContain('any')
    expect(seen).not.toContain('rows')
    expect(app.sync.entries()).not.toBe(changes)
    expect([app.sync.rowsVersion(), app.sync.waitingFor('tasks')]).toEqual([version, waiting])
    expect(app.sync.waitingFor('tasks')).toBe(waiting)
    expect(app.sync.overlay('tasks', rows)).toBe(out)
    expect(app.sync.overlay('tasks', [...rows])).not.toBe(out)
    await app.store.insert('notes', { title: 'n' })
    expect(app.sync.waitingFor('tasks')).toBe(waiting)
    await app.store.update('tasks', 't1', { title: 'c' })
    expect(app.sync.waitingFor('tasks')).not.toBe(waiting)
    expect(app.sync.getStatus()).toBe(app.sync.getStatus())
    off()
    seen.length = 0
    await app.store.insert('notes', { title: 'm' })
    expect(seen).toEqual(['rows'])
  })
})

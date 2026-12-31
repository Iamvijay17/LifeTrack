// Thousands of random taps on a device whose connection comes and goes, whose answers get lost, that is closed, locked and opened again, while another device
// of the same person may be changing the same rows. Whatever happens: nothing is lost, nothing is there twice, nothing is refused for no reason.
import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api'
import { createEngine } from '../src/offlineEngine'
import { createQueue } from '../src/offlineQueue'
import { createTestDisk, createTestServer } from '../src/testing/offlineDevice'

const ME = 'person-a'
const DAY = '2026-12-24'
/** The same "random" numbers for the same seed, so that a failure can be repeated. */
const numbers = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** An app as both apps are built: rows from the server with the waiting changes laid over them, writes that go straight out or into the queue. */
function createDevice(seed, { tables = ['tasks', 'habit_logs'], links = false } = {}) {
  const rand = numbers(seed)
  const server = createTestServer(ME, { links })
  const disk = createTestDisk()
  const cache = Object.fromEntries(tables.map((t) => [t, []]))
  let clock = Date.parse(`${DAY}T06:00:00Z`)
  let queue, engine
  let n = 0
  /** As long as real ones: an adopted id is replaced wherever it stands in a waiting change, and a short one can also stand in that change's own random id. */
  const id = () => `00000000-0000-4000-8000-${String(seed).padStart(6, '0')}${String(++n).padStart(6, '0')}`
  const show = (table, { rows, removedIds = [] }) => {
    const gone = new Set([...removedIds, ...rows.map((r) => r.id)])
    cache[table] = [...cache[table].filter((r) => !gone.has(r.id)), ...rows]
  }
  const shown = (table) => queue.overlay(table, cache[table])
  const kept = async (change) => {
    if (!(await queue.keep(change))) throw new Error('not saved')
  }
  /** Straight to the server, unless it is known to be useless or has to go behind a change that is waiting; without an answer it is kept for later. */
  const write = async (change, call) => {
    if (!server.online || queue.isBehind(change)) return kept({ ...change, tried: false })
    try {
      return await call()
    } catch (e) {
      if (!e.isNetwork) throw e
      return kept({ ...change, tried: true })
    }
  }
  const store = {
    peek: shown,
    async insert(table, row, more = {}) {
      const mine = { id: id(), ...row }
      await write({ table, kind: 'insert', rowId: mine.id, rows: [mine], ...more }, async () => show(table, { rows: await server.db.insert(table, [mine]) }))
      return shown(table).find((r) => r.id === mine.id)
    },
    async update(table, rowId, patch) {
      const base = shown(table).find((r) => r.id === rowId)
      await write({ table, kind: 'update', rowId, patch, base }, async () => show(table, { rows: [await server.db.update(table, rowId, patch)] }))
    },
    async remove(table, rowId) {
      const base = shown(table).find((r) => r.id === rowId)
      await write({ table, kind: 'remove', rowId, base }, async () => {
        await server.db.remove(table, rowId)
        show(table, { rows: [], removedIds: [rowId] })
      })
    },
    async upsert(table, row, { onConflict }) {
      const keys = onConflict.split(',')
      const base = shown(table).find((r) => keys.every((k) => r[k] === row[k])) ?? null
      const mine = { ...row, id: base?.id ?? id() }
      await write({ table, kind: 'upsert', rowId: mine.id, rows: [mine], keys, base }, async () => show(table, { rows: await server.db.upsert(table, [row], { onConflict }) }))
    },
  }
  const app = {
    rand,
    server,
    disk,
    cache,
    store,
    shown,
    api: createApi(store),
    pick: (list) => list[Math.floor(rand() * list.length)],
    queue: () => queue,
    engine: () => engine,
    later: (ms) => (clock += ms),
    /** Opening the app (again): only what is on the disk is known. */
    async open() {
      engine?.stop()
      queue?.close()
      queue = createQueue({ disk, now: () => clock })
      await queue.open(ME)
      engine = createEngine({ db: server.db, queue, applied: show, isOpen: async (t) => !server.locked(t), now: () => clock, rand })
    },
    /** What the server has now, as a screen loads it. */
    async load() {
      for (const table of Object.keys(cache)) cache[table] = await server.other.list(table)
    },
    async settle(answer) {
      server.online = true
      server.lose = []
      server.refuse = []
      server.locked = () => false
      for (let round = 0; round < 40 && queue.all().length; round++) {
        await engine.resume()
        for (const o of queue.all().filter((x) => x.status === 'conflict')) await engine.resolve(o.id, answer(o))
      }
      engine.stop()
    },
  }
  return app
}

const plain = (rows, ...fields) => rows.map((r) => Object.fromEntries(['id', ...fields].map((f) => [f, r[f]]))).sort((a, b) => (a.id < b.id ? -1 : 1))
/** Trouble that must never matter. */
async function mishap(app) {
  const { server, rand, pick } = app
  const what = rand()
  if (what < 0.3) server.online = !server.online
  else if (what < 0.55) server.lose.push(pick(['insert', 'update', 'remove', 'upsert', 'get', 'find']))
  else if (what < 0.65) server.refuse.push(Object.assign(new Error('Bad gateway'), { status: 502 }))
  else if (what < 0.8) await app.open()
  else if (what < 0.9) app.later(rand() * 3600_000)
  else {
    // Locked, with the queue at work behind the lock screen, and open again.
    server.locked = () => true
    await app.engine().flush({ force: true })
    server.locked = () => false
  }
}
const quiet = async (work) => {
  try {
    await work
  } catch (e) {
    if (!/Bad gateway/.test(e.message)) throw e // the server's hiccup while saving directly: said to the person, and nothing is saved
    return false
  }
  return true
}

describe('random days', () => {
  it('one device: the account ends up exactly as the screen showed it', async () => {
    let most = 0
    for (let seed = 1; seed <= 250; seed++) {
      const app = createDevice(seed)
      await app.open()
      for (let step = 0; step < 45; step++) {
        const tasks = app.shown('tasks')
        const what = app.rand()
        const task = app.pick(tasks)
        if (what < 0.16 || !task) await quiet(app.store.insert('tasks', { title: `t${step}`, notes: '', recurrence: 'none', status: 'pending' }))
        else if (what < 0.36) await quiet(app.store.update('tasks', task.id, { [app.pick(['title', 'notes'])]: `e${step}` }))
        else if (what < 0.44) await quiet(app.store.remove('tasks', task.id))
        else if (what < 0.52) await quiet(app.api.setTaskStatus(task, app.pick(['done', 'pending', 'skipped']), DAY))
        else if (what < 0.68) await quiet(app.api.setHabitStatus(app.pick(['h1', 'h2']), app.pick([DAY, '2026-12-23']), app.pick(['done', 'skipped', null])))
        else if (what < 0.84) await mishap(app)
        else await app.engine().flush({ force: app.rand() < 0.5 })
        most = Math.max(most, app.queue().all().length)
        expect(app.queue().all().filter((o) => o.status !== 'pending'), `seed ${seed}, step ${step}`).toEqual([])
      }
      const screen = { tasks: plain(app.shown('tasks'), 'title', 'notes', 'status'), logs: app.shown('habit_logs').map((l) => `${l.habit_id} ${l.log_date} ${l.status}`).sort() }
      await app.settle(() => 'mine')
      const account = { tasks: plain(app.server.rows('tasks'), 'title', 'notes', 'status'), logs: app.server.rows('habit_logs').map((l) => `${l.habit_id} ${l.log_date} ${l.status}`).sort() }
      expect(account, `seed ${seed}`).toEqual(screen)
      expect([app.queue().all(), app.disk.entries.size], `seed ${seed}`).toEqual([[], 0])
      // And the screen shows what is there, under the ids it has there.
      expect(plain(app.shown('tasks'), 'title', 'notes', 'status', 'updated_at'), `seed ${seed}`).toEqual(plain(app.server.rows('tasks'), 'title', 'notes', 'status', 'updated_at'))
      expect(plain(app.shown('habit_logs'), 'status'), `seed ${seed}`).toEqual(plain(app.server.rows('habit_logs'), 'status'))
    }
    expect(most).toBeGreaterThan(8) // it did pile up
  }, 120_000)

  it('rows that point to each other: nothing is refused, and the account ends up as if the connection had always been there', async () => {
    let most = 0
    for (let seed = 2000; seed < 2300; seed++) {
      const app = createDevice(seed, { tables: ['goals', 'milestones', 'calendar_events'], links: true })
      const { rand, pick, store } = app
      const always = createTestServer(ME, { links: true }).other // the same taps, each of them saved at once
      const both = async (saved, repeat) => (await quiet(saved)) && repeat()
      await app.open()
      let n = 0
      const add = async (table, row) => {
        const id = `${table}-${seed}-${++n}`
        await both(store.insert(table, { id, ...row }), () => always.insert(table, [{ id, ...row }]))
      }
      const edit = (table, id, patch) => both(store.update(table, id, patch), () => always.update(table, id, patch))
      for (let step = 0; step < 45; step++) {
        const goals = app.shown('goals')
        const known = new Set(goals.map((g) => g.id))
        const [goal, part, event] = [pick(goals), pick(app.shown('milestones').filter((m) => known.has(m.goal_id))), pick(app.shown('calendar_events'))] // a page lists the parts of a goal under it
        const what = rand()
        if (what < 0.14 || !goal) await add('goals', { title: `g${step}` })
        else if (what < 0.26) await add('milestones', { title: `m${step}`, goal_id: goal.id })
        else if (what < 0.34) await add('calendar_events', { title: `e${step}`, goal_id: pick([goal.id, null]) })
        else if (what < 0.42) await edit('goals', goal.id, { title: `g${step}` })
        else if (what < 0.52 && part) await edit('milestones', part.id, pick([{ title: `m${step}` }, { goal_id: goal.id }]))
        else if (what < 0.62 && event) await edit('calendar_events', event.id, pick([{ title: `e${step}` }, { goal_id: goal.id }, { goal_id: null }]))
        else if (what < 0.72) await both(store.remove('goals', goal.id), () => always.remove('goals', goal.id))
        else if (what < 0.76 && part) await both(store.remove('milestones', part.id), () => always.remove('milestones', part.id))
        else if (what < 0.88) await mishap(app)
        else await app.engine().flush({ force: rand() < 0.5 })
        most = Math.max(most, app.queue().all().length)
        expect(app.queue().all().filter((o) => o.status !== 'pending'), `seed ${seed}, step ${step}`).toEqual([])
      }
      await app.settle(() => 'mine')
      expect([app.queue().all(), app.disk.entries.size], `seed ${seed}`).toEqual([[], 0])
      for (const table of ['goals', 'milestones', 'calendar_events'])
        expect(plain(app.server.rows(table), 'title', 'goal_id'), `seed ${seed}: ${table}`).toEqual(plain(await always.list(table), 'title', 'goal_id'))
    }
    expect(most).toBeGreaterThan(8)
  }, 120_000)

  it('two devices: every field ends as one of them left it last, one log a day, one task per occurrence, and nothing of either is lost unasked', async () => {
    let asked = 0
    for (let seed = 1000; seed < 1250; seed++) {
      const app = createDevice(seed)
      const { server, rand, pick } = app
      await app.open()
      const daily = await server.other.insert('tasks', [
        { title: 'a', notes: '' },
        { title: 'b', notes: '' },
        { title: 'daily', notes: '', recurrence: 'daily', series_id: 's1', due_date: DAY },
      ])
      await app.load()
      let told = false // that something could not be saved: a server error while saving with a connection is not kept for later
      const wrote = {} // field of a row -> who wrote what last
      for (let step = 0; step < 40; step++) {
        const what = rand()
        const task = pick(app.shown('tasks').filter((t) => t.recurrence === 'none'))
        const log = [pick(['h1', 'h2']), DAY]
        if (what < 0.25 && task) {
          const [field, value] = [pick(['title', 'notes']), `mine${step}`]
          if (await quiet(app.store.update('tasks', task.id, { [field]: value }))) (wrote[`${task.id} ${field}`] ??= {}).mine = value
        } else if (what < 0.35) {
          const [field, value, row] = [pick(['title', 'notes']), `theirs${step}`, pick(server.rows('tasks').filter((t) => t.recurrence === 'none'))]
          await server.other.update('tasks', row.id, { [field]: value })
          ;(wrote[`${row.id} ${field}`] ??= {}).theirs = value
        } else if (what < 0.45) await quiet(app.api.setHabitStatus(...log, pick(['done', 'skipped'])))
        else if (what < 0.5) await server.other.upsert('habit_logs', [{ habit_id: log[0], log_date: DAY, status: pick(['done', 'skipped']) }], { onConflict: 'habit_id,log_date' })
        else if (what < 0.56) {
          const open = app.shown('tasks').filter((t) => t.series_id && t.status === 'pending')
          if (open.length && !(await quiet(app.api.setTaskStatus(pick(open), 'done', DAY)))) told = true
        } else if (what < 0.6) {
          // The other device ticks the repeating task too.
          const open = server.rows('tasks').filter((t) => t.series_id && t.status === 'pending')
          const theirs = createApi({ peek: () => server.rows('tasks'), update: server.other.update, insert: (t, row) => server.other.insert(t, [row]) })
          if (open.length) await theirs.setTaskStatus(pick(open), 'done', DAY)
        } else if (what < 0.7) await (server.online && app.load())
        else if (what < 0.85) await mishap(app)
        else await app.engine().flush({ force: true })
        expect(app.queue().all().filter((o) => o.status === 'failed'), `seed ${seed}, step ${step}`).toEqual([])
      }
      await app.settle(() => (asked++, pick(['mine', 'theirs'])))
      const tasks = server.rows('tasks')
      expect([app.queue().all(), app.disk.entries.size], `seed ${seed}`).toEqual([[], 0])
      for (const [key, by] of Object.entries(wrote)) {
        const [row, field] = key.split(' ')
        const value = tasks.find((t) => t.id === row)[field]
        expect([by.mine, by.theirs].filter(Boolean), `seed ${seed}: ${key}`).toContain(value)
      }
      const days = server.rows('habit_logs').map((l) => `${l.habit_id} ${l.log_date}`)
      expect(new Set(days).size, `seed ${seed}`).toBe(days.length)
      const occurrences = tasks.filter((t) => t.series_id).map((t) => t.due_date).sort()
      expect(new Set(occurrences).size, `seed ${seed}`).toBe(occurrences.length)
      if (!told) expect(tasks.filter((t) => t.series_id && t.status === 'pending'), `seed ${seed}`).toHaveLength(1) // ticked by either: always one to do next
      expect(tasks.filter((t) => !t.series_id).length, `seed ${seed}`).toBe(daily.length - 1)
      // What the screen shows is what is there, except what it has not been told yet about rows it did not touch.
      await app.load()
      expect(plain(app.shown('tasks'), 'title')).toEqual(plain(tasks, 'title'))
    }
    expect(asked).toBeGreaterThan(20) // the same field on both: that did happen, and the person was asked
  }, 120_000)
})

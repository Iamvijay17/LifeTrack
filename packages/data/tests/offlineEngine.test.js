// Sending what waited: every way a connection, another device, a lock or an account can get in between, against an in-memory server with the real rules.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONFLICT_KEYS } from '@lifetrack/constants/schema'
import { createQueue } from '../src/offlineQueue'
import { createEngine } from '../src/offlineEngine'
import { AppError } from '../src/errors'
import { createTestDisk, createTestServer } from '../src/testing/offlineDevice'

const ME = 'person-a'
let server, disk, queue, engine, shown, clock
/** A device of this person: its queue, its engine, and what the server confirmed to its screen. */
const device = async (extra = {}) => {
  const q = createQueue({ disk, now: () => clock })
  await q.open(ME)
  const e = createEngine({
    db: server.db,
    queue: q,
    applied: (table, { rows, removedIds }) => {
      for (const id of removedIds) shown.delete(`${table}:${id}`)
      for (const r of rows) shown.set(`${table}:${r.id}`, r)
    },
    isOpen: async (table) => !server.locked(table),
    now: () => clock,
    rand: () => 0.5,
    ...extra,
  })
  return [q, e]
}
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  clock = Date.UTC(2026, 11, 24, 10)
  server = createTestServer(ME)
  disk = createTestDisk()
  shown = new Map()
  ;[queue, engine] = await device()
})
afterEach(() => {
  engine.stop()
  vi.useRealTimers()
})

const add = (table, row) => queue.enqueue({ table, kind: 'insert', rowId: row.id, rows: [row] })
const edit = (table, base, patch, extra) => queue.enqueue({ table, kind: 'update', rowId: base.id, patch, base, ...extra })
const del = (table, base) => queue.enqueue({ table, kind: 'remove', rowId: base.id, base })
const put = (table, row, extra) =>
  queue.enqueue({ table, kind: 'upsert', rowId: row.id, rows: [row], keys: CONFLICT_KEYS[table].split(','), base: null, ...extra })
const send = (e = engine) => e.flush({ force: true })
const left = (q = queue) => q.all().map((o) => [o.kind, o.status])
const theirs = async (table, row) => (await server.other.insert(table, [row]))[0]
const title = () => server.rows('tasks').map((t) => t.title)
const log = (status, id = 'mine', day = '2026-12-24') => ({ id, habit_id: 'h1', log_date: day, status })

describe('what waited goes out once, in order', () => {
  it('new, changed and deleted rows, with the time they were made', async () => {
    const [a, b] = [await theirs('tasks', { title: 'a' }), await theirs('tasks', { title: 'b' })]
    await add('tasks', { id: 't1', title: 'new' })
    clock += 3 * 3600_000 // sent hours later
    await edit('tasks', a, { title: 'A' })
    await del('tasks', b)
    await send()
    expect(server.rows('tasks')).toMatchObject([{ id: a.id, title: 'A' }, { id: 't1', title: 'new', created_at: '2026-12-24T10:00:00.000Z', user_id: ME }])
    expect(queue.all()).toEqual([])
    expect([...shown.keys()]).toEqual(['tasks:t1', `tasks:${a.id}`])
    expect(engine.getSnapshot()).toMatchObject({ total: 0, running: false, lastSyncAt: clock })
  })
  it('without a connection nothing counts as tried, however often it is attempted: a later edit still folds in', async () => {
    server.online = false
    await add('tasks', { id: 't1', title: 'a' })
    for (let i = 0; i < 3; i++) await send()
    expect(queue.all()).toMatchObject([{ status: 'pending', attempts: 0, netFails: 3, tried: false }])
    await edit('tasks', { id: 't1' }, { title: 'b' })
    expect(left()).toEqual([['insert', 'pending']])
    server.online = true
    await send()
    expect(server.writes()).toEqual(['insert tasks'])
    expect(title()).toEqual(['b'])
  })
  it('the connection goes away half way: what was not sent stays, in order', async () => {
    await add('tasks', { id: 't1', title: '1' })
    await add('tasks', { id: 't2', title: '2' })
    await add('tasks', { id: 't3', title: '3' })
    server.lose = ['insert']
    await send()
    expect(queue.all().map((o) => [o.rowId, o.tried])).toEqual([['t1', true], ['t2', false], ['t3', false]])
    await send()
    expect(title()).toEqual(['1', '2', '3'])
  })
  it('two rounds at once are one', async () => {
    await add('tasks', { id: 't1', title: '1' })
    await Promise.all([send(), send(), engine.flush()])
    expect(server.writes()).toEqual(['insert tasks'])
  })
  it('known to be without a connection, or another tab is at it: nothing is tried', async () => {
    await add('tasks', { id: 't1', title: '1' })
    const [, e1] = await device({ online: () => false })
    await send(e1)
    const [, e2] = await device({ exclusive: async () => 'busy' })
    await send(e2)
    expect(server.log).toEqual([])
    e1.stop()
    e2.stop()
  })
  it('a workout goes out with every set as it was marked, also when the answer got lost', async () => {
    await add('workouts', { id: 'w1', workout_date: '2026-12-24', name: 'Push' })
    const set = (n, set_type, superset) => ({ id: `s${n}`, workout_id: 'w1', exercise_name: 'Bench', set_number: n, reps: 8, weight_kg: 60, set_type, superset })
    const rows = [set(1, 'warmup', null), set(2, 'normal', 1), set(3, 'drop', 1)]
    await queue.enqueue({ table: 'exercise_logs', kind: 'insert', rows })
    expect(queue.overlay('exercise_logs', [])).toMatchObject(rows)
    server.lose = ['insert', 'insert']
    for (let i = 0; i < 3; i++) await send()
    expect(server.rows('exercise_logs')).toMatchObject(rows)
    expect(server.rows('workouts')).toHaveLength(1)
    expect(left()).toEqual([])
  })
  it('a new row waits for the row it mentions', async () => {
    server.refuse = [Object.assign(new Error('busy'), { status: 503 })]
    await add('tasks', { id: 't1', title: 'parent' })
    await add('notes', { id: 'n1', title: 'about it', task_id: 't1' })
    await add('notes', { id: 'n2', title: 'something else' })
    await send()
    expect(server.rows('notes').map((n) => n.id)).toEqual(['n2'])
    await send()
    expect(server.rows('notes').map((n) => n.id)).toEqual(['n2', 'n1'])
  })
})

describe('an answer that got lost', () => {
  it('a new row is not added twice, and what was done to it since is kept', async () => {
    server.lose = ['insert']
    await add('tasks', { id: 't1', title: 'first words' })
    await send()
    await edit('tasks', { id: 't1', title: 'first words' }, { title: 'better words' })
    expect(left()).toEqual([['insert', 'pending'], ['update', 'pending']])
    await send()
    expect(title()).toEqual(['better words'])
    expect(server.writes()).toEqual(['insert tasks', 'update tasks'])
  })
  it('a new row that was deleted since is deleted', async () => {
    server.lose = ['insert']
    await add('tasks', { id: 't1', title: 'x' })
    await send()
    await del('tasks', { id: 't1', title: 'x' })
    await send()
    expect([title(), left()]).toEqual([[], []])
  })
  it('the app may be closed right after sending: it is known by then that the change may have arrived', async () => {
    server.lose = ['insert']
    const write = disk.write
    let onDisk
    disk.write = async (o) => ((onDisk = o.tried), write(o))
    const insert = server.db.insert
    const [q, e] = await device({ db: { ...server.db, get: server.db.get, insert: (...a) => (expect(onDisk).toBe(true), insert(...a)) } })
    await q.enqueue({ table: 'tasks', kind: 'insert', rowId: 't1', rows: [{ id: 't1', title: 'x' }] })
    await send(e)
    expect(title()).toEqual(['x'])
    expect.assertions(2)
    e.stop()
  })
  it('several rows added in one go: one of them being there is enough, and one that was deleted since does not come back', async () => {
    server.lose = ['insert']
    await queue.enqueue({ table: 'tasks', kind: 'insert', rows: [{ id: 't1', title: '1' }, { id: 't2', title: '2' }] })
    await send()
    await server.other.remove('tasks', 't2')
    await send()
    expect([title(), left(), shown.has('tasks:t2')]).toEqual([['1'], [], false])
    server.lose = ['insert']
    await queue.enqueue({ table: 'tasks', kind: 'insert', rows: [{ id: 't3', title: '3' }, { id: 't4', title: '4' }] })
    await send()
    await server.other.remove('tasks', 't3')
    await send()
    expect([title(), left()]).toEqual([['1', '4'], []])
  })
  it('an edit is recognised as done, in the way the database writes it, and the next one is compared with it', async () => {
    const t = await theirs('tasks', { title: 'a', start_time: '09:00:00' })
    const spell = (r) => ({ ...r, completed_at: r.completed_at?.replace('.120Z', '.12+00:00') ?? null })
    const get = server.db.get
    const [q, e] = await device({ db: { get: async (...a) => spell(await get(...a)), update: server.db.update } })
    server.lose = ['update']
    const patch = { status: 'done', completed_at: '2026-12-24T10:00:00.120Z' }
    await q.enqueue({ table: 'tasks', kind: 'update', rowId: t.id, patch, base: t })
    await send(e)
    await q.enqueue({ table: 'tasks', kind: 'update', rowId: t.id, patch: { title: 'b' }, base: { ...t, ...patch } })
    await send(e)
    expect(q.all()).toEqual([])
    expect(server.rows('tasks')).toMatchObject([{ title: 'b', status: 'done' }])
    e.stop()
  })
  it('a delete that arrived is done', async () => {
    const t = await theirs('tasks', { title: 'a' })
    server.lose = ['remove']
    await del('tasks', t)
    await send()
    expect(left()).toEqual([['remove', 'pending']])
    await send()
    expect([title(), left()]).toEqual([[], []])
  })
  it('a tick that arrived, then somebody changed it: that stays', async () => {
    server.lose = ['insert']
    await put('habit_logs', log('done'))
    await send()
    await server.other.update('habit_logs', 'mine', { status: 'skipped' })
    await send()
    expect([server.rows('habit_logs').map((l) => l.status), left()]).toEqual([['skipped'], []])
  })
})

describe('habits: one log a day, whatever its id', () => {
  const day = () => server.rows('habit_logs').map((l) => l.status)
  it('tick and untick leaves nothing; untick a saved day and tick it again leaves a fresh one', async () => {
    await put('habit_logs', log('done'))
    await del('habit_logs', log('done'))
    expect(queue.all()).toEqual([])
    const saved = await theirs('habit_logs', { ...log('done', 'saved'), note: 'old' })
    await del('habit_logs', saved)
    await put('habit_logs', log('done'))
    await send()
    expect(server.rows('habit_logs')).toMatchObject([{ id: 'mine', status: 'done', note: '' }])
  })
  it('the untick is held up: the new tick waits for it, or it would be unticked again', async () => {
    const saved = await theirs('habit_logs', { ...log('done', 'saved'), note: 'old' })
    await del('habit_logs', saved)
    await put('habit_logs', log('skipped'))
    server.refuse = [Object.assign(new Error('busy'), { status: 503 })]
    await send()
    expect(left()).toEqual([['remove', 'pending'], ['upsert', 'pending']])
    await send()
    expect([day(), left()]).toEqual([['skipped'], []])
  })
  it('ticked here and on another device: one log, and what waits for ours is done to theirs', async () => {
    server.lose = ['find'] // tried once already, so the untick does not cancel it
    await put('habit_logs', log('done'), { tried: true })
    await del('habit_logs', log('done'))
    const other = await theirs('habit_logs', log('done', 'theirs'))
    await send()
    await send()
    expect([day(), left()]).toEqual([[], []])
    expect(other.id).toBe('theirs')
  })
  it('skipped on another device meanwhile: the person is asked, and either answer is one log', async () => {
    for (const [choice, result] of [['mine', 'done'], ['theirs', 'skipped']]) {
      const other = await theirs('habit_logs', log('skipped', `theirs-${choice}`, `2026-12-2${choice.length}`))
      await put('habit_logs', log('done', `mine-${choice}`, other.log_date))
      await send()
      expect(queue.all()).toMatchObject([{ status: 'conflict', rowId: other.id, conflict: { fields: [{ key: 'status', mine: 'done', theirs: 'skipped' }] } }])
      await engine.resolve(queue.all()[0].id, choice)
      expect(queue.all()).toEqual([])
      expect(server.rows('habit_logs').filter((l) => l.log_date === other.log_date)).toMatchObject([{ id: other.id, status: result }])
      expect([...shown.keys()]).not.toContain(`habit_logs:mine-${choice}`)
    }
  })
  it('one that appears between the look and the write is found by the next try', async () => {
    const find = server.db.find
    const [q, e] = await device({
      db: {
        ...server.db,
        find: async (...a) => {
          const found = await find(...a)
          if (!found.length) await theirs('habit_logs', log('done', 'theirs'))
          return found
        },
        get: server.db.get,
        insert: server.db.insert,
      },
    })
    await q.enqueue({ table: 'habit_logs', kind: 'upsert', rowId: 'mine', rows: [log('done')], keys: ['habit_id', 'log_date'], base: null })
    await send(e)
    expect(q.all()).toMatchObject([{ status: 'pending', attempts: 1 }])
    await send(e)
    expect([day(), q.all()]).toEqual([['done'], []])
    e.stop()
  })
  it('"only if there is none" leaves what is there; without a key the id decides', async () => {
    await theirs('habit_logs', log('skipped', 'theirs'))
    await put('habit_logs', log('done'), { ignoreDuplicates: true })
    await queue.enqueue({ table: 'notes', kind: 'upsert', rowId: 'n1', rows: [{ id: 'n1', title: 'x' }], keys: [], base: null })
    await send()
    expect([day(), server.rows('notes').length, left()]).toEqual([['skipped'], 1, []])
  })
  it('a change waiting since an older version of the app (no id, no word on whether it was tried) is still sent', async () => {
    await queue.enqueue({ table: 'habit_logs', kind: 'upsert', rows: [{ habit_id: 'h1', log_date: '2026-12-24', status: 'done' }], keys: ['habit_id', 'log_date'], base: null, tried: undefined })
    await queue.enqueue({ table: 'tasks', kind: 'insert', rows: [{ id: 't1', title: 'x' }], tried: undefined })
    await send()
    expect([day(), title(), left()]).toEqual([['done'], ['x'], []])
  })
})

describe('the same row changed on another device', () => {
  it('different fields: both are kept; the same field: the person is asked, and the rest of the edit is kept whatever they choose', async () => {
    for (const [choice, expected] of [['mine', 'mine'], ['theirs', 'theirs'], [{ title: 'theirs' }, 'theirs']]) {
      const t = await theirs('tasks', { title: 'a', notes: '', location: '' })
      await edit('tasks', t, { title: 'mine', notes: 'my notes' })
      await server.other.update('tasks', t.id, { title: 'theirs', location: 'their place' })
      await send()
      expect(engine.getSnapshot()).toMatchObject({ conflicts: 1, pending: 0 })
      expect(server.rows('tasks').at(-1)).toMatchObject({ title: 'theirs', notes: '' })
      await engine.resolve(queue.all()[0].id, choice)
      expect(server.rows('tasks').at(-1)).toMatchObject({ title: expected, notes: 'my notes', location: 'their place' })
      expect(queue.all()).toEqual([])
    }
  })
  it('keeping theirs with nothing else to send sends nothing', async () => {
    const t = await theirs('tasks', { title: 'a' })
    await edit('tasks', t, { title: 'mine' })
    const now = await server.other.update('tasks', t.id, { title: 'theirs' })
    await send()
    await engine.resolve(queue.all()[0].id, 'theirs')
    expect([server.writes(), left(), shown.get(`tasks:${t.id}`)]).toEqual([[], [], now])
  })
  it('a task ticked on both devices is no question', async () => {
    const t = await theirs('tasks', { title: 'a' })
    const at = '2026-12-24T09:00:00+00:00'
    await edit('tasks', t, { status: 'done', completed_at: '2026-12-24T10:00:00.000Z', started_at: '2026-12-24T10:00:00.000Z' })
    await server.other.update('tasks', t.id, { status: 'done', completed_at: at, started_at: at })
    await send()
    expect([left(), server.rows('tasks')[0].completed_at]).toEqual([[], at])
  })
  it('deleted there: it can stay deleted, or come back with what was changed here', async () => {
    for (const [choice, expected] of [['theirs', []], ['mine', ['mine']]]) {
      const t = await theirs('tasks', { title: 'a', notes: 'n' })
      await edit('tasks', t, { title: 'mine' })
      await server.other.remove('tasks', t.id)
      await send()
      expect(queue.all()[0].conflict).toMatchObject({ reason: 'deleted', server: null })
      await engine.resolve(queue.all()[0].id, choice)
      expect([title(), left()]).toEqual([expected, []])
      if (choice === 'mine') expect(server.rows('tasks')[0]).toMatchObject({ id: t.id, notes: 'n', created_at: t.created_at })
    }
  })
  it('left deleted: later changes to that row go with it, instead of asking the same again', async () => {
    const t = await theirs('tasks', { title: 'a' })
    await edit('tasks', t, { title: 'mine' })
    await server.other.remove('tasks', t.id)
    await send()
    await edit('tasks', t, { notes: 'later' })
    await add('tasks', { id: 't2', title: 'another' })
    await engine.resolve(queue.all()[0].id, 'theirs')
    expect([title(), left()]).toEqual([['another'], []])
  })
  it('deleted here, changed there: it waits for the person', async () => {
    for (const [choice, expected] of [['theirs', ['important']], ['mine', []]]) {
      const t = await theirs('tasks', { title: 'a' })
      await del('tasks', t)
      await server.other.update('tasks', t.id, { title: 'important' })
      await send()
      expect(left()).toEqual([['remove', 'conflict']])
      await engine.resolve(queue.all()[0].id, choice)
      expect([title(), left()]).toEqual([expected, []])
      await server.other.remove('tasks', t.id)
    }
  })
  it('changed between the look and the write: looked at again, never overwritten', async () => {
    const t = await theirs('tasks', { title: 'a', notes: '' })
    const u = await theirs('tasks', { title: 'b', notes: '' })
    let meddle = [t.id, u.id]
    const get = server.db.get
    const [q, e] = await device({
      db: {
        get: async (table, id) => {
          const row = await get(table, id)
          if (meddle.includes(id)) {
            meddle = meddle.filter((x) => x !== id)
            await server.other.update(table, id, { notes: 'meanwhile' })
          }
          return row
        },
        update: server.db.update,
        remove: server.db.remove,
      },
    })
    await q.enqueue({ table: 'tasks', kind: 'update', rowId: t.id, patch: { title: 'mine' }, base: t })
    await q.enqueue({ table: 'tasks', kind: 'remove', rowId: u.id, base: u })
    await send(e)
    expect(q.all()).toMatchObject([{ attempts: 1, status: 'pending' }, { attempts: 1, status: 'pending' }])
    await send(e)
    expect(server.rows('tasks')).toMatchObject([{ title: 'mine', notes: 'meanwhile' }, { title: 'b' }])
    expect(q.all()).toMatchObject([{ kind: 'remove', status: 'conflict' }])
    e.stop()
  })
  it('gone between the look and the delete: done', async () => {
    const t = await theirs('tasks', { title: 'a' })
    const [q, e] = await device({
      db: {
        get: server.db.get,
        remove: async (table, id) => {
          await server.other.remove(table, id)
          throw new AppError('changed', { code: 'CONFLICT' })
        },
      },
    })
    await q.enqueue({ table: 'tasks', kind: 'remove', rowId: t.id, base: t })
    await send(e)
    expect(q.all()).toEqual([])
    e.stop()
  })
  it('later changes to a row in question wait, those to other rows do not, and nobody is woken for nothing', async () => {
    const [t, u] = [await theirs('tasks', { title: 'a' }), await theirs('tasks', { title: 'b' })]
    await edit('tasks', t, { title: 'mine' })
    await server.other.update('tasks', t.id, { title: 'theirs' })
    await send()
    await edit('tasks', { ...t, title: 'mine' }, { notes: 'later' })
    await edit('tasks', u, { title: 'B' })
    await send()
    expect(server.rows('tasks')).toMatchObject([{ title: 'theirs', notes: '' }, { title: 'B' }])
    expect(vi.getTimerCount()).toBe(0)
    await engine.resolve(queue.all()[0].id, 'mine')
    expect(server.rows('tasks')[0]).toMatchObject({ title: 'mine', notes: 'later' })
  })
})

describe('settings: one row, each change on its own', () => {
  it('one that is in question holds up no other, and what was changed since is kept with either answer', async () => {
    for (const [choice, evening] of [['mine', '21:00'], ['theirs', '22:00']]) {
      const base = await theirs('user_settings', { notification_settings: { evening: '20:00', smart: true } })
      const change = (from, to) => put('user_settings', { id: base.id, notification_settings: to }, { base: { ...base, notification_settings: from } })
      await change({ evening: '20:00', smart: true }, { evening: '21:00', smart: true })
      await server.other.update('user_settings', base.id, { notification_settings: { evening: '22:00', smart: true } })
      await change({ evening: '21:00', smart: true }, { evening: '21:00', smart: false })
      await send()
      const saved = () => server.rows('user_settings').at(-1).notification_settings
      expect([saved(), left()]).toEqual([{ evening: '22:00', smart: false }, [['upsert', 'conflict']]])
      await engine.resolve(queue.all()[0].id, choice)
      expect([saved(), left()]).toEqual([{ evening, smart: false }, []])
      await server.other.remove('user_settings', base.id)
    }
  })
  it('one the server refuses for a moment still goes first', async () => {
    const base = await theirs('user_settings', { theme: 'dark' })
    await put('user_settings', { id: base.id, theme: 'light' }, { base })
    await put('user_settings', { id: base.id, theme: 'system' }, { base: { ...base, theme: 'light' } })
    server.refuse = [Object.assign(new Error('busy'), { status: 503 })]
    await send()
    expect(left()).toHaveLength(2)
    await send()
    expect([server.rows('user_settings')[0].theme, left()]).toEqual(['system', []])
  })
})

describe('the next occurrence of a repeating task', () => {
  const daily = (extra) => theirs('tasks', { title: 'daily', recurrence: 'daily', series_id: 's1', due_date: '2026-12-24', ...extra })
  /** What api.setTaskStatus queues without a connection. */
  const tick = async (t, next, extra) => {
    await edit('tasks', t, { status: 'done', completed_at: '2026-12-24T10:00:00.000Z' })
    const { created_at: _c, updated_at: _u, ...copy } = t
    await queue.enqueue({ table: 'tasks', kind: 'insert', rowId: 'next', rows: [{ ...copy, id: 'next', due_date: next, status: 'pending', completed_at: null }], copyOf: t.id, today: '2026-12-24', ...extra })
  }
  const days = () => server.rows('tasks').map((t) => [t.title, t.due_date, t.status])
  it('is made from the task as it is by then, not as an old screen showed it', async () => {
    const t = await daily()
    await tick(t, '2026-12-25')
    await server.other.update('tasks', t.id, { title: 'renamed', recurrence: 'weekly' })
    await send()
    expect(days()).toEqual([['renamed', '2026-12-24', 'done'], ['renamed', '2026-12-31', 'pending']])
    expect(server.rows('tasks')[1]).toMatchObject({ id: 'next', created_at: '2026-12-24T10:00:00.000Z' })
  })
  it('is not made twice when another device made it, and what was done to ours is done to theirs', async () => {
    const t = await daily()
    await tick(t, '2026-12-25')
    await edit('tasks', { ...t, id: 'next', due_date: '2026-12-25' }, { notes: 'only this one' })
    await daily({ due_date: '2026-12-25' })
    await send()
    expect(days()).toEqual([['daily', '2026-12-24', 'done'], ['daily', '2026-12-25', 'pending']])
    expect(server.rows('tasks')[1].notes).toBe('only this one')
    expect([left(), shown.has('tasks:next')]).toEqual([[], false])
  })
  it('is not made when the task was deleted, or stopped repeating', async () => {
    const t = await daily()
    await tick(t, '2026-12-25')
    await server.other.remove('tasks', t.id)
    await send()
    expect(left()).toEqual([['update', 'conflict'], ['insert', 'pending']]) // it waits for the answer
    await engine.resolve(queue.all()[0].id, 'theirs')
    expect([days(), left()]).toEqual([[], []])
    const u = await daily()
    await tick(u, '2026-12-25')
    await server.other.update('tasks', u.id, { recurrence: 'none' })
    await send()
    expect([days(), left()]).toEqual([[['daily', '2026-12-24', 'done']], []])
  })
  it('a task without a series still gets its next occurrence', async () => {
    await tick(await daily({ series_id: null }), '2026-12-25')
    await send()
    expect(days()).toEqual([['daily', '2026-12-24', 'done'], ['daily', '2026-12-25', 'pending']])
  })
  it('a repeating charge gives way to the one that was recorded meanwhile', async () => {
    const charge = { type: 'expense', amount_paise: 100, txn_date: '2026-12-01', recurring_rule_id: 'r1', recurring_date: '2026-12-01' }
    const other = await theirs('transactions', charge)
    await add('transactions', { id: 'mine', ...charge })
    await send()
    expect([server.rows('transactions').map((t) => t.id), left()]).toEqual([[other.id], []])
  })
})

describe('a server that says no, or not now', () => {
  it('a hiccup is tried again, later and later, and given up after a while; the person can try again', async () => {
    const report = vi.fn()
    const [q, e] = await device({ report })
    await q.enqueue({ table: 'tasks', kind: 'insert', rowId: 't1', rows: [{ id: 't1', title: 'x' }] })
    const waits = []
    for (let i = 0; i < 8; i++) {
      server.refuse = [Object.assign(new Error('Bad gateway'), { status: 502 })]
      await send(e)
      waits.push(q.all()[0].nextAt - clock)
    }
    expect(waits.slice(0, 4)).toEqual([2_000, 4_000, 8_000, 16_000])
    expect(q.all()).toMatchObject([{ status: 'failed', attempts: 8 }])
    expect(report).toHaveBeenCalledTimes(1)
    await e.retry(q.all()[0].id)
    expect([title(), q.all()]).toEqual([['x'], []])
    e.stop()
  })
  it('it wakes up by itself when the next try is due', async () => {
    server.online = false
    await add('tasks', { id: 't1', title: 'x' })
    engine.schedule()
    await vi.advanceTimersByTimeAsync(300)
    expect(queue.all()).toMatchObject([{ netFails: 1, nextAt: clock + 2_000 }])
    server.online = true
    clock += 2_000
    await vi.advanceTimersByTimeAsync(2_000)
    expect(title()).toEqual(['x'])
  })
  it('the clock of the device was set back: the next try does not wait for hours', async () => {
    server.online = false
    await add('tasks', { id: 't1', title: 'x' })
    await send()
    server.online = true
    clock -= 40 * 24 * 3600_000
    engine.schedule()
    await vi.advanceTimersByTimeAsync(300)
    expect(title()).toEqual(['x'])
  })
  it('a refused value stays on the device; correcting it is enough to send it again', async () => {
    server.refuse = [new AppError('One of the values is not allowed.', { code: '23514' })]
    await add('tasks', { id: 't1', title: 'bad' })
    await send()
    expect(queue.all()).toMatchObject([{ status: 'failed', lastError: 'One of the values is not allowed.' }])
    await edit('tasks', { id: 't1' }, { title: 'good' })
    await engine.flush()
    expect([title(), left()]).toEqual([['good'], []])
  })
  it('a unique rule that has nothing to do with repeating is a refusal', async () => {
    await theirs('body_measurements', { measured_on: '2026-12-24', waist_cm: 80 })
    await add('body_measurements', { id: 'm1', measured_on: '2026-12-24', waist_cm: 81 })
    await send()
    expect(queue.all()).toMatchObject([{ status: 'failed', lastError: 'That record already exists.' }])
  })
  it('thrown away: a new row goes with everything done to it since; other rows stay', async () => {
    server.refuse = [new AppError('You do not have permission to do that.', { code: '42501' })]
    await add('tasks', { id: 't1', title: 'x' })
    await send()
    await edit('tasks', { id: 't1' }, { title: 'y' })
    await add('tasks', { id: 't2', title: 'z' })
    expect(queue.all()).toHaveLength(3)
    const reload = vi.fn()
    await engine.discard(queue.all()[0].id, reload)
    expect([title(), left(), reload.mock.calls]).toEqual([['z'], [], [['tasks']]])
    expect(engine.discard('gone already')).toBeUndefined()
    expect(engine.resolve('gone already', 'mine')).toBeUndefined()
  })
  it('an expired sign-in waits for a new one, then goes on', async () => {
    server.refuse = [new AppError('Your session has expired.', { code: 'jwt' })]
    await add('tasks', { id: 't1', title: 'x' })
    await send()
    expect(engine.getSnapshot()).toMatchObject({ paused: 'auth', pending: 1 })
    expect(vi.getTimerCount()).toBe(0)
    await engine.resume()
    expect([title(), engine.getSnapshot().paused]).toEqual([['x'], null])
  })
  it('a delete that is refused although nothing changed is a refusal, not a conflict', async () => {
    const t = await theirs('tasks', { title: 'a' })
    const [q, e] = await device({
      db: {
        get: server.db.get,
        remove: async () => {
          throw new AppError('changed', { code: 'CONFLICT' })
        },
      },
    })
    await q.enqueue({ table: 'tasks', kind: 'remove', rowId: t.id, base: t })
    await send(e)
    expect(q.all()).toMatchObject([{ status: 'failed', lastError: expect.stringMatching(/could not be deleted/) }])
    e.stop()
  })
  it('other errors of an update and of a delete are passed on', async () => {
    const [t, u] = [await theirs('tasks', { title: 'a' }), await theirs('tasks', { title: 'b' })]
    await edit('tasks', t, { title: 'x' })
    await del('tasks', u)
    server.refuse = [new AppError('no', { code: '23514' }), new AppError('no', { code: '23503' })]
    await send()
    expect(left()).toEqual([['update', 'failed'], ['remove', 'failed']])
  })
})

describe('a locked app or module', () => {
  it('answers with nothing: a waiting edit is not "deleted", a waiting delete not done, a new row not refused', async () => {
    const [t, u] = [await theirs('tasks', { title: 'a' }), await theirs('notes', { title: 'n' })]
    await edit('tasks', t, { title: 'b' })
    await del('notes', u)
    await put('habit_logs', log('done'))
    await add('transactions', { id: 'x1', type: 'expense', amount_paise: 1, txn_date: '2026-12-24' })
    server.locked = () => true
    await send()
    expect(left()).toEqual([['update', 'pending'], ['remove', 'pending'], ['upsert', 'pending'], ['insert', 'pending']])
    server.locked = () => false
    await engine.resume()
    expect(queue.all()).toEqual([])
    expect([title(), server.rows('notes'), server.rows('habit_logs').length, server.rows('transactions').length]).toEqual([['b'], [], 1, 1])
  })
  it('only that module waits, it is tried again after a minute, and not one request per change', async () => {
    server.locked = (table) => table === 'transactions'
    for (const id of ['x1', 'x2', 'x3']) await add('transactions', { id, type: 'expense', amount_paise: 1, txn_date: '2026-12-24' })
    await add('tasks', { id: 't1', title: 'x' })
    await send()
    expect([title(), left().length, server.writes()]).toEqual([['x'], 3, ['insert transactions', 'insert tasks']])
    server.locked = () => false
    await engine.flush()
    expect(left()).toHaveLength(3)
    clock += 60_000
    await vi.advanceTimersByTimeAsync(60_000)
    expect(left()).toEqual([])
  })
  it('unlocked while a round is still under way: everything goes, without waiting for the minute', async () => {
    server.locked = () => true
    for (const id of ['x1', 'x2']) await add('transactions', { id, type: 'expense', amount_paise: 1, txn_date: '2026-12-24' })
    const round = send()
    await Promise.resolve()
    const after = engine.resume()
    await round
    server.locked = () => false
    await after
    expect(left()).toEqual([])
  })
  it('a repeating task whose original is hidden waits too', async () => {
    await queue.enqueue({ table: 'tasks', kind: 'insert', rowId: 'next', rows: [{ id: 'next' }], copyOf: 't0', today: '2026-12-24' })
    server.locked = () => true
    await send()
    expect(left()).toEqual([['insert', 'pending']])
  })
  it('no connection while asking whether it is locked: that is no connection', async () => {
    const t = await theirs('tasks', { title: 'a' })
    const [q, e] = await device({
      isOpen: async () => {
        throw new AppError('offline', { isNetwork: true })
      },
    })
    server.locked = () => true
    await q.enqueue({ table: 'tasks', kind: 'update', rowId: t.id, patch: { title: 'b' }, base: t })
    await send(e)
    expect(q.all()).toMatchObject([{ status: 'pending', netFails: 1 }])
    e.stop()
  })
})

describe('one account', () => {
  it('somebody else is signed in by the time it is sent: the database refuses it, and it stays with its owner', async () => {
    await add('tasks', { id: 't1', title: 'private' })
    server.user = 'person-b'
    await send()
    expect(server.rows('tasks')).toEqual([])
    server.user = ME
    await engine.retry(queue.all()[0].id)
    expect(server.rows('tasks')).toMatchObject([{ user_id: ME }])
  })
  it('signed out while a change was on its way: nothing more is sent or shown, and what arrived is not sent again', async () => {
    await add('tasks', { id: 't1', title: '1' })
    await add('tasks', { id: 't2', title: '2' })
    const insert = server.db.insert
    const [q, e] = await device({
      db: {
        get: server.db.get,
        insert: async (...a) => {
          const out = await insert(...a)
          e.stop()
          q.close()
          return out
        },
      },
    })
    await send(e)
    expect([title(), shown.size]).toEqual([['1'], 0])
    await send(e)
    expect(title()).toEqual(['1'])
    const [next, e2] = await device()
    expect(next.all().map((o) => o.rowId)).toEqual(['t2'])
    e2.stop()
  })
  it('signed out before the write, or before the answer to a failure: the change stays as it was', async () => {
    for (const at of ['get', 'insert']) {
      disk = createTestDisk()
      const [q, e] = await device({
        db: {
          get: async () => (at === 'get' && (e.stop(), q.close()), null),
          insert: async () => {
            e.stop()
            q.close()
            throw new AppError('no', { code: '42501' })
          },
        },
      })
      await q.enqueue({ table: 'tasks', kind: 'insert', rowId: 't1', rows: [{ id: 't1', title: 'x' }] })
      await send(e)
      const [next, e2] = await device()
      expect(next.all()).toMatchObject([{ rowId: 't1', status: 'pending' }])
      e2.stop()
    }
  })
  it('signed out just as the row turns out to have another id: the change stays, or the ones behind it would mean a row that is not there', async () => {
    const other = await theirs('habit_logs', log('done', 'theirs'))
    const [q, e] = await device({ db: { find: async () => (e.stop(), q.close(), [other]) } })
    await q.enqueue({ table: 'habit_logs', kind: 'upsert', rowId: 'mine', rows: [log('done')], keys: ['habit_id', 'log_date'], base: null, ignoreDuplicates: true })
    await q.enqueue({ table: 'habit_logs', kind: 'remove', rowId: 'mine', base: log('done') })
    await send(e)
    const [, e2] = await device()
    await send(e2)
    expect(server.rows('habit_logs')).toEqual([])
    e2.stop()
  })
  it('stopped while the queue stays open (the same person): the change is not marked as refused', async () => {
    const [q, e] = await device({ db: { get: async () => (e.stop(), null), insert: server.db.insert } })
    await q.enqueue({ table: 'tasks', kind: 'insert', rowId: 't1', rows: [{ id: 't1', title: 'x' }] })
    await send(e)
    expect([title(), q.all()[0].status]).toEqual([[], 'pending'])
  })
  it('tells its listeners when something changes, until they leave', async () => {
    const heard = vi.fn()
    const off = engine.subscribe(heard)
    await add('tasks', { id: 't1', title: 'x' })
    expect(heard).toHaveBeenCalled()
    off()
    heard.mockClear()
    await send()
    expect(heard).not.toHaveBeenCalled()
  })
})

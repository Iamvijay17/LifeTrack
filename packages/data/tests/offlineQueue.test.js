// The queue of waiting changes: what is on the disk, what is in memory, and that neither loses a change.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createQueue } from '../src/offlineQueue'
import { createTestDisk } from '../src/testing/offlineDevice'

const A = 'person-a'
const B = 'person-b'
let disk, queue
beforeEach(async () => {
  disk = createTestDisk()
  queue = createQueue({ disk })
  await queue.open(A)
})
const insert = (id, row = {}) => ({ table: 'tasks', kind: 'insert', rowId: id, rows: [{ id, ...row }] })
const update = (id, patch, base = { id }) => ({ table: 'tasks', kind: 'update', rowId: id, patch, base })
const remove = (id, base = { id }) => ({ table: 'tasks', kind: 'remove', rowId: id, base })
const waiting = (q = queue) => q.all().map((o) => [o.kind, o.rowId])
/** The app is closed and opened again: memory is gone, the disk is not. */
const reopened = async (user = A) => {
  const next = createQueue({ disk })
  await next.open(user)
  return next
}

describe('keeping changes', () => {
  it('a change is there after the app was closed and opened again, with the time it was made', async () => {
    const now = vi.fn(() => 1_000)
    queue = createQueue({ disk, now })
    await queue.open(A)
    expect(await queue.keep(insert('t1', { title: 'milk' }))).toBe(true)
    now.mockReturnValue(9_000)
    const [entry] = (await reopened()).all()
    expect(entry).toMatchObject({ user: A, kind: 'insert', rows: [{ id: 't1', title: 'milk' }], createdAt: 1_000, status: 'pending', tried: false })
  })
  it('changes stay in the order they were made, also when the clock is set back in between', async () => {
    let t = 5_000
    queue = createQueue({ disk, now: () => t })
    await queue.open(A)
    for (const id of ['t1', 't2', 't3']) {
      await queue.keep(insert(id))
      t -= 2_000
    }
    expect(waiting(await reopened())).toEqual([['insert', 't1'], ['insert', 't2'], ['insert', 't3']])
  })
  it('belongs to one account: another person sees nothing of it, and it is there again at the next sign-in', async () => {
    await queue.keep(insert('t1'))
    await queue.open(B)
    expect(queue.all()).toEqual([])
    await queue.keep(insert('t2'))
    await queue.open(A)
    expect(waiting()).toEqual([['insert', 't1']])
    queue.close()
    expect(queue.all()).toEqual([])
    expect(disk.entries.size).toBe(2)
  })
  it('one that folds into an earlier change replaces it on the disk, and one that cancels it erases it', async () => {
    await queue.keep(insert('t1', { title: 'a' }))
    await queue.keep(update('t1', { title: 'b' }))
    expect((await reopened()).all()).toMatchObject([{ kind: 'insert', rows: [{ title: 'b' }] }])
    await queue.keep(remove('t1'))
    expect(queue.all()).toEqual([])
    expect((await reopened()).all()).toEqual([])
  })
  it('closed while a change is being sent: next time it is a waiting one like any other', async () => {
    await queue.keep(insert('t1'))
    const [{ id }] = queue.all()
    queue.setSending(id, true)
    await queue.patch(id, { tried: true })
    const [entry] = (await reopened()).all()
    expect(entry.tried).toBe(true)
    expect(entry.sending).toBeUndefined()
  })
  it('wipe removes one account, from the disk and from the screen', async () => {
    await queue.keep(insert('t1'))
    await queue.open(B)
    await queue.keep(insert('t2'))
    await queue.wipe(A)
    expect(waiting()).toEqual([['insert', 't2']])
    await queue.wipe(B)
    expect(queue.all()).toEqual([])
    expect(disk.entries.size).toBe(0)
  })
  it('a disk that cannot be wiped is no reason to keep showing it', async () => {
    await queue.keep(insert('t1'))
    disk.failing = true
    await queue.wipe(A)
    expect(queue.all()).toEqual([])
  })
})

describe('a disk that does not work', () => {
  it('keep() says so and takes the change back, so nobody is told it was saved', async () => {
    await queue.keep(insert('t1', { title: 'a' }))
    disk.failing = true
    expect(await queue.keep(insert('t2'))).toBe(false)
    expect(await queue.keep(update('t1', { title: 'b' }))).toBe(false) // would have folded into t1
    expect(await queue.keep(remove('t1'))).toBe(false) // would have cancelled t1
    expect(queue.all()).toMatchObject([{ rowId: 't1', rows: [{ title: 'a' }] }])
  })
  it('one that was sent in the meantime is saved, whatever the disk says', async () => {
    let fail
    disk.write = () => new Promise((_, reject) => (fail = reject))
    const kept = queue.keep(insert('t1'))
    await vi.waitFor(() => expect(fail).toBeTruthy())
    queue.drop(queue.all()[0])
    fail(new Error('full'))
    expect(await kept).toBe(true)
  })
  it('one that is being sent is not taken back', async () => {
    let fail
    disk.write = () => new Promise((_, reject) => (fail = reject))
    const kept = queue.keep(insert('t1'))
    await vi.waitFor(() => expect(fail).toBeTruthy())
    queue.setSending(queue.all()[0].id, true)
    fail(new Error('full'))
    expect(await kept).toBe(true)
    expect(queue.all()).toHaveLength(1)
  })
  it('one that could not be written while the person left is not called saved, and does not go to whoever is here now', async () => {
    let fail
    disk.write = () => new Promise((_, reject) => (fail = reject))
    for (const next of [null, B]) {
      await queue.open(A)
      fail = undefined
      const kept = queue.keep(insert('t1'))
      await vi.waitFor(() => expect(fail).toBeTruthy())
      if (next) void queue.open(next)
      else queue.close()
      fail(new Error('full'))
      expect(await kept).toBe(false)
      expect(queue.all()).toEqual([])
    }
  })
  it('enqueue() keeps it in memory: reading the disk again does not lose it', async () => {
    disk.failing = true
    await queue.enqueue(insert('t1'))
    disk.failing = false
    await queue.reload()
    expect(waiting()).toEqual([['insert', 't1']])
  })
  it('what cannot be read now is read later, and is not taken for "nothing is waiting"', async () => {
    await queue.keep(insert('t1'))
    disk.failing = true
    const next = createQueue({ disk })
    await next.open(A)
    expect(next.isRead()).toBe(false)
    disk.failing = false
    await next.refresh()
    expect(next.isRead()).toBe(true)
    expect(waiting(next)).toEqual([['insert', 't1']])
  })
})

describe('two tabs', () => {
  it('each sees what the other did, and what is being sent here is left alone', async () => {
    const heard = vi.fn()
    const one = createQueue({ disk, shared: true, tell: heard })
    const two = createQueue({ disk, shared: true })
    await one.open(A)
    await two.open(A)
    await one.keep(insert('t1', { title: 'a' }))
    expect(heard).toHaveBeenCalled()
    await two.refresh()
    const [entry] = two.all()
    one.setSending(one.all()[0].id, true)
    await two.patch(entry.id, { status: 'failed' })
    await one.refresh()
    expect(one.all()).toMatchObject([{ status: 'pending', sending: true }])
    two.drop(entry)
    await two.settled()
    one.setSending(entry.id, false)
    await one.refresh()
    expect(one.all()).toEqual([])
  })
  it('a change made while the disk is being read is not undone by what was read', async () => {
    await queue.keep(insert('t1', { title: 'a' }))
    await queue.keep(insert('t2'))
    const read = disk.read
    let go
    const held = new Promise((r) => (go = r))
    disk.read = async (u) => {
      const found = await read(u)
      await held
      return found
    }
    const reading = queue.reload()
    await vi.waitFor(() => expect(queue.all()).toHaveLength(2))
    await new Promise((r) => setTimeout(r, 5))
    disk.write = () => new Promise(() => {}) // slow: not on the disk yet when the reading ends
    disk.erase = () => new Promise(() => {})
    void queue.enqueue(update('t1', { title: 'b' }))
    void queue.enqueue(insert('t3'))
    queue.drop(queue.all()[1])
    go()
    await reading
    expect(queue.all().map((o) => [o.rowId, o.rows[0].title])).toEqual([['t1', 'b'], ['t3', undefined]])
  })
  it('nor one that was written, or erased, before the reading was over', async () => {
    await queue.keep(insert('t1', { title: 'a' }))
    await queue.keep(insert('t2'))
    const read = disk.read
    let go
    const held = new Promise((r) => (go = r))
    disk.read = async (u) => {
      const found = await read(u)
      await held
      return found
    }
    const reading = queue.reload()
    await new Promise((r) => setTimeout(r, 5))
    const saved = [queue.enqueue(update('t1', { title: 'b' })), queue.enqueue(insert('t3')), queue.drop(queue.all()[1])]
    await new Promise((r) => setTimeout(r, 5)) // a quick disk: nothing but the reading holds up these three
    go()
    await reading
    const now = [['t1', 'b'], ['t3', undefined]]
    expect(queue.all().map((o) => [o.rowId, o.rows[0].title])).toEqual(now)
    expect(await Promise.all(saved)).toEqual([true, true, true])
    expect((await reopened()).all().map((o) => [o.rowId, o.rows[0].title])).toEqual(now)
  })
  it('nor one that was being written when the reading began', async () => {
    const { write, read } = disk
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    disk.write = (entry) => wait(5).then(() => write(entry))
    disk.read = async (u) => {
      const found = await read(u)
      await wait(20)
      return found
    }
    void queue.enqueue(insert('t1'))
    await wait(1)
    await queue.reload()
    expect(waiting()).toEqual([['insert', 't1']])
  })
  it('the other tab is told once the change is on the disk: that is where it looks', async () => {
    const two = createQueue({ disk, shared: true })
    const looks = []
    const one = createQueue({ disk, shared: true, tell: () => looks.push(two.reload()) })
    await one.open(A)
    await two.open(A)
    const { write, erase } = disk
    const slowly = (work) => async (entry) => {
      await new Promise((r) => setTimeout(r, 5))
      return work(entry)
    }
    Object.assign(disk, { write: slowly(write), erase: slowly(erase) })
    await one.enqueue(insert('t1'))
    await Promise.all(looks)
    expect(waiting(two)).toEqual([['insert', 't1']])
    await one.drop(one.all()[0])
    await Promise.all(looks)
    expect(waiting(two)).toEqual([])
  })
  it('signed out while the disk was read: nothing of it is shown', async () => {
    await queue.keep(insert('t1'))
    const next = createQueue({ disk })
    const opening = next.open(A)
    next.close()
    await opening
    expect(next.all()).toEqual([])
  })
})

describe('folding never takes a change past one it has to wait for', () => {
  const goal = (id) => ({ table: 'goals', kind: 'insert', rowId: id, rows: [{ id }] })
  const about = (id, goalId) => ({ table: 'milestones', kind: 'insert', rowId: id, rows: [{ id, goal_id: goalId }] })
  const all = async (...changes) => {
    for (const c of changes) await queue.keep(c)
    return waiting()
  }
  it('a link to a row that was made after the one it is in', async () => {
    const link = update('t1', { goal_id: 'g1' })
    expect(await all(insert('t1'), goal('g1'), link)).toEqual([['insert', 't1'], ['insert', 'g1'], ['update', 't1']])
    // What does not mention it still becomes one request, and so does what is changed in the link.
    expect(await all(update('t1', { title: 'a' }), update('t1', { goal_id: null }))).toHaveLength(3)
    expect(queue.all()[2].patch).toEqual({ goal_id: null, title: 'a' })
  })
  it('the same for a row that is on the server', async () => {
    expect(await all(update('t1', { title: 'a' }), goal('g1'), update('t1', { goal_id: 'g1' }))).toEqual([['update', 't1'], ['insert', 'g1'], ['update', 't1']])
  })
  it('a delete, with a change waiting that points to the row', async () => {
    const gone = { table: 'goals', kind: 'remove', rowId: 'g1', base: { id: 'g1' } }
    expect(await all(goal('g1'), about('m1', 'g1'), gone)).toEqual([['insert', 'g1'], ['insert', 'm1'], ['remove', 'g1']])
    await queue.wipe()
    const edit = { table: 'goals', kind: 'update', rowId: 'g1', patch: { title: 'a' }, base: { id: 'g1' } }
    const moved = { table: 'milestones', kind: 'update', rowId: 'm2', patch: { goal_id: 'g2' }, base: { id: 'm2', goal_id: 'g1' } }
    expect(await all(edit, moved, gone)).toEqual([['update', 'g1'], ['update', 'm2'], ['remove', 'g1']])
  })
  it('nothing in between that has to do with it: a new row that is deleted is never sent', async () => {
    expect(await all(goal('g1'), goal('g2'), about('m1', 'g2'), { table: 'goals', kind: 'remove', rowId: 'g1', base: { id: 'g1' } })).toEqual([['insert', 'g2'], ['insert', 'm1']])
  })
})

describe('what has to go behind a waiting change', () => {
  const log = (id, status, day = '2026-12-24') => ({ id, habit_id: 'h1', log_date: day, status })
  const put = (row) => ({ table: 'habit_logs', kind: 'upsert', rowId: row.id, rows: [row], keys: ['habit_id', 'log_date'], base: null })
  it('one about the same row, or the same habit and day under another id', async () => {
    expect(queue.isBehind(put(log('a', 'done')))).toBe(false)
    await queue.enqueue({ table: 'habit_logs', kind: 'remove', rowId: 'saved', base: log('saved', 'done') })
    expect(queue.isBehind(put(log('new', 'done')))).toBe(true)
    expect(queue.isBehind(put(log('new', 'done', '2026-12-25')))).toBe(false)
    expect(queue.isBehind({ table: 'habit_logs', kind: 'update', rowId: 'saved', patch: { note: 'x' }, base: null })).toBe(true)
    expect(queue.isBehind({ table: 'tasks', kind: 'update', rowId: 'saved', patch: { title: 'x' }, base: null })).toBe(false)
  })
  it('one that mentions a new row, and the copy of a task whose tick is waiting', async () => {
    await queue.enqueue(insert('t1'))
    await queue.enqueue({ table: 'tasks', kind: 'update', rowId: 't2', patch: { status: 'done' }, base: { id: 't2' } })
    const note = (task) => ({ table: 'notes', kind: 'insert', rowId: 'n', rows: [{ id: 'n', task_id: task }] })
    expect([queue.isBehind(note('t1')), queue.isBehind(note('t2'))]).toEqual([true, false])
    expect(queue.isBehind({ table: 'notes', kind: 'update', rowId: 'n', patch: { task_id: 't1' }, base: null })).toBe(true)
    expect(queue.isBehind({ table: 'tasks', kind: 'insert', rowId: 't3', rows: [{ id: 't3' }], copyOf: 't2' })).toBe(true)
  })
  it('a delete: one that points to the row, or did until then, but not one that is deleted too', async () => {
    const link = (id, to, from) => ({ table: 'milestones', kind: 'update', rowId: id, patch: { goal_id: to }, base: { id, goal_id: from } })
    const goal = (id) => ({ table: 'goals', kind: 'remove', rowId: id, base: { id } })
    await queue.enqueue(link('m1', 'g1', 'g2'))
    await queue.enqueue({ table: 'milestones', kind: 'remove', rowId: 'm2', base: { id: 'm2', goal_id: 'g3' } })
    expect(['g1', 'g2', 'g3', 'g4'].map((id) => queue.isBehind(goal(id)))).toEqual([true, true, false, false])
    expect(queue.isBehind({ table: 'goals', kind: 'update', rowId: 'g1', patch: { title: 'x' }, base: { id: 'g1' } })).toBe(false)
  })
  it('a change to the settings: only behind one that is about to be sent, not one that waits for the person', async () => {
    const change = { table: 'user_settings', kind: 'upsert', rowId: 's', rows: [{ id: 's', theme: 'dark' }], keys: ['user_id'], base: null }
    await queue.enqueue(change)
    expect(queue.isBehind({ ...change, rowId: 'other', rows: [{ id: 'other', theme: 'light' }] })).toBe(true)
    await queue.patch(queue.all()[0].id, { status: 'conflict' })
    expect(queue.isBehind(change)).toBe(false)
  })
})

describe('looking at it', () => {
  it('tells subscribers, until they leave', async () => {
    const seen = vi.fn()
    const off = queue.subscribe(seen)
    void queue.enqueue(insert('t1'))
    expect(seen).toHaveBeenCalledTimes(1)
    off()
    void queue.enqueue(insert('t2'))
    expect(seen).toHaveBeenCalledTimes(1)
  })
  it('knows the rows with a change waiting, and in what state', async () => {
    await queue.enqueue(insert('t1'))
    await queue.enqueue({ table: 'habit_logs', kind: 'upsert', rowId: 'l1', rows: [{ id: 'l1', habit_id: 'h', log_date: 'd' }], keys: ['habit_id', 'log_date'] })
    expect([queue.hasQueued('tasks', 't1'), queue.hasQueued('habit_logs', 'l1'), queue.hasQueued('notes', 't1')]).toEqual([true, true, false])
    expect([queue.stateOfRow('tasks', 't1'), queue.stateOfRow('tasks', 'x')]).toEqual(['pending', null])
    expect(queue.forTable('tasks')).toHaveLength(1)
  })
  it('lays the changes over rows from the server; a new row has what the database will fill in', async () => {
    await queue.enqueue(insert('t1', { title: 'new' }))
    expect(queue.overlay('tasks', [{ id: 't0', title: 'old' }])).toMatchObject([{ id: 't0' }, { id: 't1', title: 'new', status: 'pending', alert_minutes: [] }])
    expect(queue.overlay('tasks', [{ id: 't0' }], { add: false })).toEqual([{ id: 't0' }])
  })
  it('a row that turns out to have another id is renamed everywhere it is mentioned', async () => {
    await queue.enqueue(insert('t1'))
    await queue.enqueue({ table: 'notes', kind: 'insert', rowId: 'n1', rows: [{ id: 'n1', task_id: 'stand-in', title: 'x' }] })
    await queue.enqueue(update('stand-in', { title: 'y' }))
    const [first] = queue.all()
    await queue.rename('stand-in', 'real')
    expect(queue.all()[0]).toBe(first) // not mentioned: left alone
    expect((await reopened()).all()).toMatchObject([{ rowId: 't1' }, { rows: [{ task_id: 'real' }] }, { rowId: 'real', base: { id: 'real' } }])
  })
  it('the app is closed in the middle of that: the first change still has the old id, so the engine finds out again', async () => {
    await queue.enqueue(insert('stand-in'))
    await queue.patch(queue.all()[0].id, { tried: true })
    await queue.enqueue(update('stand-in', { title: 'y' }))
    const { write } = disk
    let left = 1
    disk.write = async (entry) => {
      if (left-- > 0) return write(entry)
      throw new Error('closed')
    }
    await queue.rename('stand-in', 'real')
    disk.write = write
    expect((await reopened()).all().map((o) => o.rowId)).toEqual(['stand-in', 'real'])
  })
})

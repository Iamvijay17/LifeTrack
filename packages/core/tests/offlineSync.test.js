import { describe, expect, it } from 'vitest'
import {
  BACKOFF,
  backoffDelay,
  classifyError,
  coalesce,
  layOver,
  mergeJson,
  mergeSettings,
  needsCurrentSettings,
  planRemove,
  planUpdate,
  resolvePatch,
} from '../src/offlineSync.js'

describe('classifyError', () => {
  it('sorts failures by what should happen next', () => {
    expect(classifyError({ isNetwork: true })).toBe('network')
    expect(classifyError({ code: 'CONFLICT' })).toBe('conflict')
    expect(classifyError({ code: 'jwt' })).toBe('auth')
    expect(classifyError({ code: 'PGRST301' })).toBe('auth')
    expect(classifyError({ cause: { status: 401 } })).toBe('auth')
    expect(classifyError({ cause: { status: 503 } })).toBe('transient')
    expect(classifyError({ cause: { status: 429 } })).toBe('transient')
    expect(classifyError({ message: 'Request rate limit reached' })).toBe('transient')
    expect(classifyError({ code: '08006' })).toBe('transient')
    expect(classifyError({ code: '23514' })).toBe('permanent')
    expect(classifyError({ code: '42501' })).toBe('permanent')
    expect(classifyError(new Error('boom'))).toBe('permanent')
  })
})

describe('backoffDelay', () => {
  const mid = () => 0.5 // jitter factor exactly 1
  it('doubles from 2s and stops at 5 minutes', () => {
    expect([1, 2, 3, 4].map((n) => backoffDelay(n, mid))).toEqual([2000, 4000, 8000, 16000])
    expect(backoffDelay(30, mid)).toBe(BACKOFF.maxMs)
  })
  it('jitters by at most 20% either way', () => {
    expect(backoffDelay(3, () => 0)).toBe(6400)
    expect(backoffDelay(3, () => 1)).toBe(9600)
  })
})

describe('coalesce', () => {
  const op = (kind, extra) => ({ id: `op-${kind}`, table: 't', kind, status: 'pending', tried: false, ...extra })
  const u = (id, patch, extra = {}) => op('update', { rowId: id, patch, base: { id, a: 1 }, ...extra })
  const ins = (row, extra = {}) => op('insert', { rowId: row.id, rows: [row], ...extra })
  const up = (row, extra = {}) => op('upsert', { rowId: row.id, rows: [row], keys: ['user_id', 'h', 'd'], base: null, ...extra })
  const del = (id, extra = {}) => op('remove', { rowId: id, base: { id }, ...extra })
  const only = (r) => (expect(r.merged).toBe(true), expect(r.queue).toHaveLength(1), r.queue[0])

  it('merges consecutive edits of one row into one request', () => {
    const one = only(coalesce([u('r1', { a: 2 })], u('r1', { b: 3 })))
    expect(one.patch).toEqual({ a: 2, b: 3 })
    expect(one.base).toEqual({ id: 'r1', a: 1 }) // still the version the first edit started from
  })
  it('folds an edit into the row that was made offline', () => {
    expect(only(coalesce([ins({ id: 'r1', title: 'x' })], u('r1', { title: 'y' }))).rows[0]).toEqual({ id: 'r1', title: 'y' })
  })
  it('a row created and deleted offline never reaches the server', () => {
    expect(coalesce([ins({ id: 'r1' })], del('r1'))).toEqual({ queue: [], merged: true, cancelled: true })
  })
  it('a delete after an edit sends one delete that keeps the original base', () => {
    const one = only(coalesce([u('r1', { a: 2 })], del('r1', { base: { id: 'r1', a: 2 } })))
    expect(one).toMatchObject({ kind: 'remove', base: { id: 'r1', a: 1 } })
  })
  it('never merges into a change that waits for a choice, or for another table or row', () => {
    expect(coalesce([u('r1', { a: 2 }, { status: 'conflict' })], u('r1', { b: 1 })).merged).toBe(false)
    expect(coalesce([u('r1', { a: 2 })], u('r2', { a: 1 })).merged).toBe(false)
    expect(coalesce([u('r1', { a: 2 })], { ...u('r1', { a: 1 }), table: 'other' }).merged).toBe(false)
  })
  it('never merges into a change that may have reached the server: it would count as done, and what was merged into it be lost', () => {
    for (const may of [{ tried: true }, { tried: undefined }, { sending: true }]) {
      expect(coalesce([ins({ id: 'r1', title: 'x' }, may)], u('r1', { title: 'y' })).merged).toBe(false)
      expect(coalesce([ins({ id: 'r1' }, may)], del('r1')).merged).toBe(false)
      expect(coalesce([u('r1', { a: 2 }, may)], u('r1', { a: 3 })).merged).toBe(false)
    }
  })
  it('merges into the last change to the row, not into one that has to go before it', () => {
    const { queue } = coalesce([ins({ id: 'r1', a: 1 }, { tried: true }), u('r1', { a: 2 })], u('r1', { a: 3 }))
    expect(queue.map((q) => q.rows?.[0].a ?? q.patch.a)).toEqual([1, 3])
  })
  it('never takes a change past one it has to wait for: only those made after the one it would go into count', () => {
    const [first, prev, goal] = [ins({ id: 'g0' }), ins({ id: 'r1' }), ins({ id: 'g1' })]
    const link = u('r1', { goal_id: 'g1' })
    const mentions = (id) => (later) => later.some((o) => o.rows[0].id === id)
    expect(coalesce([first, prev, goal], link, mentions('g1')).merged).toBe(false)
    expect(coalesce([first, prev, goal], del('r1'), mentions('g1')).merged).toBe(false)
    expect(coalesce([first, prev, goal], link, mentions('g0')).queue).toHaveLength(3)
  })
  it('an edit of something the server refused is taken over by it, and it is tried again', () => {
    const refused = { status: 'failed', attempts: 1, nextAt: 9, lastError: 'not allowed' }
    expect(only(coalesce([ins({ id: 'r1', a: 0 }, refused)], u('r1', { a: 5 })))).toMatchObject({
      kind: 'insert',
      rows: [{ id: 'r1', a: 5 }],
      status: 'pending',
      attempts: 0,
      nextAt: 0,
      lastError: null,
    })
    expect(coalesce([ins({ id: 'r1' }, refused)], del('r1')).queue).toEqual([])
  })
  it('several rows added at once are left alone', () => {
    const many = op('insert', { rows: [{ id: 'r1' }, { id: 'r2' }] })
    expect(coalesce([many], u('r2', { a: 1 }))).toEqual({ queue: [many], merged: false })
  })

  describe('rows found by a key (one per habit and day)', () => {
    const row = (status, id = 'mine') => ({ id, h: 'h1', d: '2026-12-24', status })
    it('tick, then untick: nothing is left to send', () => {
      expect(coalesce([up(row('done'))], del('mine'))).toMatchObject({ queue: [], cancelled: true })
    })
    it('tick, then skip: one change with the last word, still under the first id', () => {
      expect(only(coalesce([up(row('done'))], up(row('skipped', 'other')))).rows).toEqual([row('skipped')])
    })
    it('another day or another habit is another row', () => {
      expect(coalesce([up(row('done'))], up({ ...row('done', 'other'), d: '2026-12-25' })).merged).toBe(false)
      expect(coalesce([up({ id: 'a', h: null, d: null })], up({ id: 'b', h: null, d: null })).merged).toBe(false) // no key: not the same row
    })
    it('a table with one row per person: always the same row, but each change to the settings stays on its own', () => {
      const one = (patch, id, table) => ({ ...up({ id, ...patch }, { keys: ['user_id'] }), table })
      const goals = [one({ kcal: 2000 }, 'a', 'nutrition_settings'), one({ protein: 90 }, 'b', 'nutrition_settings')]
      expect(only(coalesce([goals[0]], goals[1])).rows).toEqual([{ id: 'a', kcal: 2000, protein: 90 }])
      expect(coalesce([one({ theme: 'dark' }, 'a', 'user_settings')], one({ currency: 'INR' }, 'a', 'user_settings')).merged).toBe(false)
    })
    it('untick a saved day, then tick it again: a delete and a new row, so nothing of the old one stays', () => {
      expect(coalesce([del('saved', { base: { ...row('done', 'saved'), note: 'old' } })], up(row('done'))).merged).toBe(false)
    })
    it('change a saved day, then untick it: the saved row is deleted', () => {
      const saved = { ...row('done', 'saved'), updated_at: 'T1' }
      const one = only(coalesce([up(row('skipped', 'saved'), { base: saved })], del('saved', { base: { ...saved, status: 'skipped' } })))
      expect(one).toMatchObject({ kind: 'remove', rowId: 'saved', base: saved })
    })
    it('an edit by id goes into the waiting row', () => {
      expect(only(coalesce([up(row('done'))], u('mine', { note: 'n' }))).rows[0]).toEqual({ ...row('done'), note: 'n' })
    })
    it('a key change goes into the waiting edit of that row', () => {
      const one = only(coalesce([u('saved', { note: 'n' })], up(row('skipped', 'saved'))))
      expect(one).toMatchObject({ kind: 'update', rowId: 'saved', patch: { note: 'n', status: 'skipped' } })
      expect(one.patch.id).toBeUndefined()
    })
    it('"only if there is none" does not mix with a change, in either order', () => {
      const ifNone = { ignoreDuplicates: true }
      expect(coalesce([up(row('done'), ifNone)], up(row('skipped'))).merged).toBe(false)
      expect(coalesce([up(row('done'))], up(row('skipped'), ifNone)).merged).toBe(false)
      expect(coalesce([up(row('done'), ifNone)], up(row('skipped'), ifNone)).merged).toBe(false)
      expect(coalesce([u('mine', { note: 'n' })], up(row('skipped'), ifNone)).merged).toBe(false)
    })
  })

  it('an occurrence that another device may have added too keeps later changes apart: they are made to whichever row stays', () => {
    const copy = ins({ id: 'next', title: 't', due_date: 'D2' }, { copyOf: 'task' })
    const charge = ins({ id: 'next', recurring_rule_id: 'rule' })
    for (const first of [copy, charge]) {
      expect(coalesce([first], u('next', { title: 'just this one' })).merged).toBe(false)
      expect(coalesce([first], del('next')).merged).toBe(false)
    }
  })
})

describe('layOver (waiting changes over rows from the server)', () => {
  const rows = [{ id: 'a', n: 1 }, { id: 'b', n: 2 }]
  const at = Date.UTC(2026, 11, 24, 10)
  it('no change: the same rows', () => expect(layOver([], rows)).toBe(rows))
  it('shows added, changed and deleted rows', () => {
    const ops = [
      { kind: 'insert', rows: [{ id: 'c', n: 3 }], createdAt: at },
      { kind: 'update', rowId: 'a', patch: { n: 9 } },
      { kind: 'remove', rowId: 'b' },
    ]
    expect(layOver(ops, rows, { defaults: { extra: '' } })).toEqual([
      { id: 'a', n: 9 },
      { id: 'c', n: 3, extra: '', created_at: '2026-12-24T10:00:00.000Z', updated_at: '2026-12-24T10:00:00.000Z' },
    ])
  })
  it('a row that has arrived meanwhile is shown once', () => {
    expect(layOver([{ kind: 'insert', rows: [{ id: 'a', n: 0 }], createdAt: at }], rows)).toEqual(rows)
  })
  it('finds a row by its key, also when the server writes the time differently', () => {
    const saved = [{ id: 's', d: '2026-12-24', t: '13:00:00', m: 20 }]
    const nap = { kind: 'upsert', keys: ['user_id', 'd', 't'], rows: [{ id: 'x', d: '2026-12-24', t: '13:00', m: 30 }], createdAt: at }
    expect(layOver([nap], saved)).toEqual([{ id: 's', d: '2026-12-24', t: '13:00', m: 30 }])
    expect(layOver([nap], [])).toMatchObject([{ id: 'x', m: 30 }])
    expect(layOver([{ kind: 'upsert', keys: [], rows: [{ id: 's', m: 1 }], createdAt: at }], saved)).toMatchObject([{ id: 's', m: 1 }])
    expect(layOver([{ ...nap, ignoreDuplicates: true }], saved)).toEqual(saved) // "only if there is none"
  })
  it('one row per person: found without a key', () => {
    const theme = { kind: 'upsert', keys: ['user_id'], rows: [{ theme: 'dark' }], createdAt: at }
    expect(layOver([theme], [{ id: 's', theme: 'light', user_id: 'u' }])).toEqual([{ id: 's', theme: 'dark', user_id: 'u' }])
  })
  it('over a few rows only: changes them, adds nothing', () => {
    const ops = [
      { kind: 'insert', rows: [{ id: 'c' }], createdAt: at },
      { kind: 'upsert', keys: ['d'], rows: [{ id: 'x', d: 1 }], createdAt: at },
      { kind: 'update', rowId: 'a', patch: { n: 9 } },
    ]
    expect(layOver(ops, [{ id: 'a', n: 1 }], { add: false })).toEqual([{ id: 'a', n: 9 }])
  })
})

describe('planUpdate (never overwrite newer server data silently)', () => {
  const base = { id: 'r', title: 'old', notes: 'n', priority: 1, updated_at: 'T1' }
  it('sends the edit when the row is unchanged since it was seen', () => {
    expect(planUpdate({ base, patch: { title: 'mine' }, server: { ...base } })).toEqual({
      action: 'apply',
      patch: { title: 'mine' },
      ifUpdatedAt: 'T1',
    })
  })
  it('sends it when the server changed OTHER fields (safe merge), guarded by the newer timestamp', () => {
    const server = { ...base, notes: 'theirs', updated_at: 'T2' }
    expect(planUpdate({ base, patch: { title: 'mine' }, server })).toEqual({ action: 'apply', patch: { title: 'mine' }, ifUpdatedAt: 'T2' })
  })
  it('is a no-op when the server already has these values', () => {
    const server = { ...base, title: 'mine', updated_at: 'T2' }
    expect(planUpdate({ base, patch: { title: 'mine' }, server }).action).toBe('noop')
  })
  it('only sends the fields that still differ', () => {
    const server = { ...base, title: 'mine', updated_at: 'T2' }
    const plan = planUpdate({ base, patch: { title: 'mine', priority: 3 }, server })
    expect(plan).toEqual({ action: 'apply', patch: { priority: 3 }, ifUpdatedAt: 'T2' })
  })
  it('reports a conflict when both sides changed the same field to different values', () => {
    const server = { ...base, title: 'theirs', updated_at: 'T2' }
    const plan = planUpdate({ base, patch: { title: 'mine', priority: 3 }, server })
    expect(plan.action).toBe('conflict')
    expect(plan.reason).toBe('edited')
    expect(plan.fields).toEqual([{ key: 'title', mine: 'mine', theirs: 'theirs', base: 'old' }])
  })
  it('reports a conflict when the row was deleted elsewhere', () => {
    const plan = planUpdate({ base, patch: { title: 'mine' }, server: null })
    expect(plan).toMatchObject({ action: 'conflict', reason: 'deleted' })
  })
  it('without a remembered version it applies (the row was not on this device)', () => {
    expect(planUpdate({ base: null, patch: { title: 'x' }, server: { ...base } }).action).toBe('apply')
  })
  it('a value that was sent along unchanged is not a change: what another device wrote there stays', () => {
    const server = { ...base, notes: 'theirs', updated_at: 'T2' }
    const plan = planUpdate({ base, patch: { title: 'mine', notes: 'n', priority: 1 }, server })
    expect(plan).toEqual({ action: 'apply', patch: { title: 'mine' }, ifUpdatedAt: 'T2' })
  })
  it('a field left empty for a row this device never saw does not argue with what is there, nor an empty one there with mine', () => {
    const plan = (server) =>
      planUpdate({ base: {}, patch: { mood: 4, steps: 0, notes: '', tags: [], imported: {} }, server: { id: 'r', updated_at: 'T2', steps: 900, notes: 'theirs', ...server } })
    expect(plan({ mood: null })).toEqual({ action: 'apply', patch: { mood: 4 }, ifUpdatedAt: 'T2' })
    expect(plan({ mood: 4 }).action).toBe('noop')
    expect(plan({ mood: 2 })).toMatchObject({ action: 'conflict', fields: [{ key: 'mood', mine: 4, theirs: 2 }] })
  })
  it('a question about one field remembers the rest of the edit', () => {
    const server = { ...base, title: 'theirs', updated_at: 'T2' }
    expect(planUpdate({ base, patch: { title: 'mine', notes: 'my notes' }, server })).toEqual({
      action: 'conflict',
      reason: 'edited',
      fields: [{ key: 'title', mine: 'mine', theirs: 'theirs', base: base.title }],
      rest: { notes: 'my notes' },
    })
  })
  it('a link that was cleared there makes room for the new one: the database clears it when the row it points to is deleted', () => {
    const linked = { id: 'r', goal_id: 'g1', note: 'n', updated_at: 'T1' }
    const plan = (patch, there) => planUpdate({ base: linked, patch, server: { ...linked, ...there, updated_at: 'T2' } })
    expect(plan({ goal_id: 'g2' }, { goal_id: null })).toEqual({ action: 'apply', patch: { goal_id: 'g2' }, ifUpdatedAt: 'T2' })
    // Somebody chose something else there, or here: that is a question. And only links are cleared by themselves.
    expect(plan({ goal_id: 'g2' }, { goal_id: 'g3' }).fields).toEqual([{ key: 'goal_id', mine: 'g2', theirs: 'g3', base: 'g1' }])
    expect(plan({ goal_id: null }, { goal_id: 'g3' }).action).toBe('conflict')
    expect(plan({ note: 'mine' }, { note: null }).action).toBe('conflict')
  })
  it('columns that only make sense together are asked about together, also when one of them is as it was', () => {
    const seen = { id: 'r', due_date: '2026-12-24', start_time: '09:00:00', end_time: '10:00:00', updated_at: 'T1' }
    const patch = { due_date: '2026-12-24', start_time: '08:00', end_time: '10:00', title: 'new' }
    const plan = planUpdate({ table: 'tasks', base: seen, patch, server: { ...seen, end_time: '09:30:00', updated_at: 'T2' } })
    expect(plan.fields.map((f) => [f.key, f.mine, f.theirs])).toEqual([
      ['end_time', '10:00', '09:30:00'],
      ['start_time', '08:00', '09:00:00'],
    ])
    expect(plan.rest).toEqual({ title: 'new' })
  })
  describe('the times that go with a status', () => {
    const open = { id: 'r', status: 'pending', started_at: null, completed_at: null, updated_at: 'T1' }
    const at = (h) => ({ started_at: `2026-12-24T${h}:00:00+00:00`, completed_at: `2026-12-24T${h}:00:00+00:00` })
    const tick = { status: 'done', ...at('10') }
    const plan = (server) => planUpdate({ table: 'tasks', base: open, patch: tick, server: { ...open, updated_at: 'T2', ...server } })
    it('go with it', () => expect(plan({ title: 'x' })).toEqual({ action: 'apply', patch: tick, ifUpdatedAt: 'T2' }))
    it('are no question when both devices ticked the task', () => expect(plan({ status: 'done', ...at('09') }).action).toBe('noop'))
    it('are not asked about: the status is, and they go with the answer', () => {
      const { fields } = plan({ status: 'skipped' })
      expect(fields.map((f) => f.key)).toEqual(['status'])
      expect(resolvePatch(fields, { status: 'mine' })).toEqual(tick)
      expect(resolvePatch(fields, { status: 'theirs' })).toEqual({})
    })
  })
  it('knows its own values again in the way the database writes them', () => {
    const seen = { id: 'r', completed_at: null, start_time: '09:00:00', updated_at: 'T1' }
    const patch = { completed_at: '2026-12-24T10:00:00.120Z', start_time: '10:30' }
    const server = { ...seen, completed_at: '2026-12-24T10:00:00.12+00:00', start_time: '10:30:00', updated_at: 'T2' }
    expect(planUpdate({ base: seen, patch, server }).action).toBe('noop')
    expect(planUpdate({ base: seen, patch, server: { ...server, completed_at: '2026-12-24T10:00:01+00:00' } }).action).toBe('conflict')
    expect(planUpdate({ base: seen, patch: { start_time: '09:00' }, server: { ...seen } }).action).toBe('noop')
    expect(planUpdate({ base: seen, patch: { completed_at: '2026-12-24T15:30+0530' }, server: { ...server, start_time: '09:00:00' } }).action).toBe('conflict')
    expect(planUpdate({ base: seen, patch: { completed_at: '2026-13-24T10:00:00Z' }, server }).action).toBe('conflict') // not a date: compared as text
  })
  it('ignores server-owned columns in the patch', () => {
    expect(planUpdate({ base, patch: { updated_at: 'Z', title: 'mine' }, server: { ...base } }).patch).toEqual({ title: 'mine' })
  })
})

describe('planUpdate on JSON columns', () => {
  const plan = (base, mine, theirs, updated_at = 'T2') =>
    planUpdate({
      base: { id: 'r', c: base, updated_at: 'T1' },
      patch: { c: mine },
      server: { id: 'r', c: theirs, updated_at },
      merge: ['c'],
    })
  it('the order of the keys is not a change', () => {
    const server = { id: 'r', c: { b: 2, a: 1 }, updated_at: 'T2' }
    const sent = planUpdate({ base: { id: 'r', c: { a: 1, b: 2 }, updated_at: 'T1' }, patch: { c: { a: 1, b: 3 } }, server })
    expect(sent).toEqual({ action: 'apply', patch: { c: { a: 1, b: 3 } }, ifUpdatedAt: 'T2' })
  })
  it('merges changes to different keys, nested ones too, and a removed key', () => {
    const sent = plan({ a: 1, gone: 1, q: { x: 1, y: 1 } }, { a: 2, q: { x: 2, y: 1 } }, { a: 1, gone: 1, new: 1, q: { x: 1, y: 2 } })
    expect(sent).toEqual({ action: 'apply', patch: { c: { a: 2, new: 1, q: { x: 2, y: 2 } } }, ifUpdatedAt: 'T2' })
  })
  it('the same key changed on both sides is a conflict; choosing mine keeps their other keys', () => {
    const { action, fields } = plan({ a: 1, b: 1 }, { a: 2, b: 1 }, { a: 3, b: 9 })
    expect(action).toBe('conflict')
    expect(fields).toEqual([{ key: 'c', mine: { a: 2, b: 9 }, theirs: { a: 3, b: 9 }, base: { a: 1, b: 1 } }])
  })
  it('sends only its own change when the row it was made on showed an earlier waiting change over a newer row', () => {
    expect(plan({ a: 2, b: 1 }, { a: 2, b: 2 }, { a: 3, b: 1 }, 'T1')).toMatchObject({ action: 'apply', patch: { c: { a: 3, b: 2 } } })
  })
  it('columns that are not listed are still compared whole', () => {
    const args = {
      base: { c: { a: 1, b: 1 }, updated_at: 'T1' },
      patch: { c: { a: 2, b: 1 } },
      server: { c: { a: 1, b: 2 }, updated_at: 'T2' },
    }
    expect(planUpdate(args).action).toBe('conflict')
  })
})

describe('planRemove', () => {
  const base = { id: 'r', title: 'a', updated_at: 'T1' }
  it('is done when the row is already gone', () => expect(planRemove({ base, server: null }).action).toBe('noop'))
  it('deletes an unchanged row, guarded by its timestamp', () =>
    expect(planRemove({ base, server: { ...base } })).toEqual({ action: 'apply', ifUpdatedAt: 'T1' }))
  it('a column this device does not know is no reason to ask', () => {
    expect(planRemove({ base: { id: 'r', title: 'a' }, server: { ...base, color: 'red', updated_at: 'T2' } }).action).toBe('apply')
  })
  it('refuses to delete a row that was edited elsewhere', () => {
    const plan = planRemove({ base, server: { ...base, title: 'edited', updated_at: 'T2' } })
    expect(plan.action).toBe('conflict')
    expect(plan.fields[0]).toMatchObject({ key: 'title', theirs: 'edited' })
  })
})

describe('resolvePatch', () => {
  it('takes each field from the side the person picked (mine by default)', () => {
    const fields = [
      { key: 'a', mine: 1 },
      { key: 'b', mine: 2 },
      { key: 'c', mine: 3 },
    ]
    expect(resolvePatch(fields, { b: 'theirs', c: 'mine' })).toEqual({ a: 1, c: 3 })
  })
})

describe('settings kept as JSON', () => {
  const list = (...xs) => ({ habit_prefs: { quick_logs: xs } })
  const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id, on: false, schedule: { from: '09:00', to: '21:00' } }))
  it('mergeSettings takes over only what was changed', () => {
    const shown = { habit_prefs: { a: 1, b: { x: 1, y: 1 }, gone: 1 }, theme: 'dark' }
    const current = { habit_prefs: { a: 2, b: { x: 1, y: 9 }, gone: 1, added: 3 }, theme: 'light' }
    expect(mergeSettings({ habit_prefs: { a: 1, b: { x: 5, y: 1 } }, theme: 'system' }, shown, current)).toEqual({
      habit_prefs: { a: 2, b: { x: 5, y: 9 }, added: 3 },
      theme: 'system',
    })
    expect(mergeSettings({ theme: 'dark', other: 1 }, shown, current)).toEqual({ theme: 'light', other: 1 }) // a form sends untouched fields too
    expect(mergeSettings({ habit_prefs: { a: 1 } }, {}, { habit_prefs: { z: 1 } })).toEqual({ habit_prefs: { z: 1, a: 1 } })
  })
  it('a balance that belongs together is saved as it was chosen', () => {
    const patch = { score_weights: { learning: 50, career: 50 } }
    expect(mergeSettings(patch, { score_weights: { learning: 50, career: 25 } }, { score_weights: { learning: 10, career: 25 } })).toEqual(
      patch,
    )
    expect(needsCurrentSettings(patch)).toBe(false)
    expect(needsCurrentSettings({ habit_prefs: {} })).toBe(true)
  })
  it('lists are merged by id: added, changed and removed on either side', () => {
    expect(mergeSettings(list(a, c), list(a), list(a, b))).toEqual(list(a, b, c))
    expect(mergeSettings(list(b), list(a, b), list(a, b, c))).toEqual(list(b, c))
    expect(mergeSettings(list({ ...a, on: true }, b), list(a, b), list({ ...a, question: 'Q' }))).toEqual(
      list({ ...a, on: true, question: 'Q' }),
    )
    expect(mergeSettings(list(a), {}, list(b))).toEqual(list(b, a)) // before anything had loaded
    expect(mergeSettings(list(), list(a), list(a, b))).toEqual(list(b))
  })
  it('the parts of a schedule are not mixed, and an item removed there but changed here is a clash', () => {
    const mine = { ...a, schedule: { from: '20:00', to: '21:00' } }
    const theirs = { ...a, schedule: { from: '09:00', to: '10:00' } }
    expect(mergeJson([a], [mine], [theirs])).toEqual({ value: [mine], clash: true })
    expect(mergeJson([a], [mine], [])).toEqual({ value: [mine], clash: true })
    expect(mergeJson([a], [], [theirs])).toEqual({ value: [], clash: true })
  })
  it('other lists count as one value', () => {
    expect(mergeJson([1], [1, 2], [1, 3])).toEqual({ value: [1, 2], clash: true })
    expect(mergeJson({ pinned: ['/a'] }, { pinned: ['/a'], x: 1 }, { pinned: ['/b'] }).value).toEqual({ pinned: ['/b'], x: 1 })
  })
})

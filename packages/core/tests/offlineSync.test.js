import { describe, expect, it } from 'vitest'
import {
  BACKOFF,
  backoffDelay,
  classifyError,
  coalesce,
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
  const u = (id, patch, extra = {}) => ({
    id: `op-${id}-${Object.keys(patch)}`,
    table: 't',
    kind: 'update',
    rowId: id,
    patch,
    status: 'pending',
    base: { id, a: 1 },
    ...extra,
  })
  it('merges consecutive edits of one row into one request', () => {
    const r = coalesce([u('r1', { a: 2 })], u('r1', { b: 3 }))
    expect(r.merged).toBe(true)
    expect(r.queue).toHaveLength(1)
    expect(r.queue[0].patch).toEqual({ a: 2, b: 3 })
    expect(r.queue[0].base).toEqual({ id: 'r1', a: 1 }) // still the version the first edit started from
  })
  it('folds an edit into the offline-created row', () => {
    const ins = { id: 'i', table: 't', kind: 'insert', rows: [{ id: 'r1', title: 'x' }], status: 'pending' }
    const r = coalesce([ins], u('r1', { title: 'y' }))
    expect(r.queue[0].rows[0]).toEqual({ id: 'r1', title: 'y' })
  })
  it('a row created and deleted offline never reaches the server', () => {
    const ins = { id: 'i', table: 't', kind: 'insert', rows: [{ id: 'r1' }], status: 'pending' }
    const r = coalesce([ins], { id: 'd', table: 't', kind: 'remove', rowId: 'r1' })
    expect(r.queue).toEqual([])
    expect(r.cancelled).toBe(true)
  })
  it('a delete after an edit sends one delete that keeps the original base', () => {
    const r = coalesce([u('r1', { a: 2 })], { id: 'd', table: 't', kind: 'remove', rowId: 'r1', base: { id: 'r1', a: 2 } })
    expect(r.queue).toHaveLength(1)
    expect(r.queue[0].kind).toBe('remove')
    expect(r.queue[0].base).toEqual({ id: 'r1', a: 1 })
  })
  it('never merges into a change that is failed, in conflict, or for another table/row', () => {
    expect(coalesce([u('r1', { a: 2 }, { status: 'conflict' })], u('r1', { b: 1 })).merged).toBe(false)
    expect(coalesce([u('r1', { a: 2 })], u('r2', { a: 1 })).merged).toBe(false)
    expect(coalesce([u('r1', { a: 2 })], { ...u('r1', { a: 1 }), table: 'other' }).merged).toBe(false)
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

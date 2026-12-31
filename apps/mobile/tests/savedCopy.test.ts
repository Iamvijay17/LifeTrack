import { webcrypto } from 'node:crypto'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { COPY_VERSION, createFirstLoad, createSavedCopy, refusedByServer, sameRows, type Cipher, type CopyVault } from '../src/data/savedCopy'
import { createDownloads } from '../src/data/downloads'
import { createQueryStore, tableKey, type DbAdapter, type Row } from '../src/data/queryStore'
import { createNotificationActions } from '../src/features/notifications/actions'
import type { Api } from '../src/data/apiTypes'
import { rowOf } from './rows'

// A phone: files and a key store that outlive the app's process. `open()` is the app being started on it.
const { subtle } = webcrypto
// Reads, writes and (de)cryption under way: `settle` waits for them, because on a busy machine they take longer than any fixed time.
let busy = 0
const during = async <V>(work: Promise<V>): Promise<V> => {
  busy++
  try { return await work } finally { busy-- }
}
const enc = (s: string) => new TextEncoder().encode(s)
async function cipherOf(raw: Uint8Array): Promise<Cipher> {
  const key = await during(subtle.importKey('raw', raw as never, 'AES-GCM', false, ['encrypt', 'decrypt']))
  return {
    async seal(text, boundTo) {
      const iv = webcrypto.getRandomValues(new Uint8Array(12))
      const ct = new Uint8Array(await during(subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc(boundTo) }, key, enc(text))))
      return new Uint8Array([...iv, ...ct])
    },
    async open(bytes, boundTo) {
      return new TextDecoder().decode(await during(subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: enc(boundTo) }, key, bytes.slice(12))))
    },
  }
}
function phone() {
  const disk = new Map<string, Uint8Array>()
  const keys: { record: { v: number; uid: string; raw: Uint8Array } | null } = { record: null }
  const files = {
    read: vi.fn(async (n: string) => disk.get(n) ?? null),
    write: vi.fn(async (n: string, b: Uint8Array) => { disk.set(n, b) }),
    remove: vi.fn(async (n: string) => { disk.delete(n) }),
    clear: vi.fn(async () => { disk.clear() }),
  }
  const vault: CopyVault = {
    find: async (v) => (keys.record?.v === v ? { uid: keys.record.uid, cipher: await cipherOf(keys.record.raw) } : null),
    create: async (v, uid) => { const raw = webcrypto.getRandomValues(new Uint8Array(32)); keys.record = { v, uid, raw }; return cipherOf(raw) },
    destroy: async () => { keys.record = null },
  }
  const clock = { now: 1000 }
  return { disk, keys, files, vault, clock, open: () => createSavedCopy({ files, vault, delayMs: 1, now: () => clock.now }) }
}
type Saved = ReturnType<typeof createSavedCopy>
const T: Row[] = [{ id: 'a', title: 'Secret plan', updated_at: '1' }]
const start = (p: ReturnType<typeof phone>, uid = 'u1', closed?: (t: string) => boolean) => {
  const s = p.open()
  s.setOwner(uid)
  s.setAccess({ open: true, closed })
  return s
}
const saveOnce = async (p: ReturnType<typeof phone>, table = 'tasks', rows = T, uid = 'u1') => {
  const s = start(p, uid)
  s.confirmed(table, rows)
  await s.flush()
  return s
}
const settle = async () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  await wait(25)
  // Quiet twice in a row: one step (the key) is followed by the next (the file).
  for (let quiet = 0; quiet < 2;) { quiet = busy ? 0 : quiet + 1; await wait(5) }
}
const ask = async (s: Saved, table = 'tasks') => { s.want(table); await settle(); return s.get(table) }

let p: ReturnType<typeof phone>
beforeEach(() => { p = phone() })

describe('saved copy: restore', () => {
  it('shows after a restart what the server had confirmed, once, and tells the screens', async () => {
    await saveOnce(p)
    const s = start(p)
    const told = vi.fn()
    s.subscribe(told)
    expect(await ask(s)).toEqual({ rows: T, savedAt: 1000 })
    expect(told).toHaveBeenCalledTimes(1)
  })
  it('is unreadable on disk, and file names hold no user id', async () => {
    await saveOnce(p)
    expect(new TextDecoder().decode(p.disk.get('tasks.copy'))).not.toContain('Secret')
    expect([...p.disk.keys()].join()).not.toContain('u1')
  })
  it('writes by itself after a moment, a burst once, and does not write the same rows again', async () => {
    const s = start(p)
    s.confirmed('tasks', []); s.confirmed('tasks', T)
    await settle()
    expect(p.files.write).toHaveBeenCalledTimes(1)
    s.confirmed('tasks', T)
    await settle()
    expect(p.files.write).toHaveBeenCalledTimes(1)
  })
  it('rows the server confirms unchanged an hour later are saved with the new time, so "data saved ..." is not weeks old', async () => {
    await saveOnce(p)
    const s = start(p)
    const copy = (await ask(s))!
    p.clock.now += 59 * 60_000
    s.confirmed('tasks', copy.rows)
    await settle()
    expect(p.files.write).toHaveBeenCalledTimes(1)
    p.clock.now += 60_000
    s.confirmed('tasks', copy.rows)
    await settle()
    expect(p.files.write).toHaveBeenCalledTimes(2)
    expect(await ask(start(p))).toEqual({ rows: T, savedAt: p.clock.now })
  })
  it('steps aside when the server answers first or in between', async () => {
    await saveOnce(p)
    const s = start(p)
    s.want('tasks'); s.confirmed('tasks', [])
    await settle()
    expect(s.get('tasks')).toBeUndefined()
    const s2 = start(p)
    await s2.flush()
    await saveOnce(p)
    const s3 = start(p)
    expect(await ask(s3)).toBeDefined()
    s3.confirmed('tasks', [])
    expect(s3.get('tasks')).toBeUndefined()
  })
})

describe('saved copy: privacy', () => {
  it('reads nothing before the app lock is passed, then shows what was asked for', async () => {
    await saveOnce(p)
    p.files.read.mockClear()
    const s = p.open()
    s.setOwner('u1')
    expect(await ask(s)).toBeUndefined()
    s.setAccess({ open: false })
    expect(await ask(s)).toBeUndefined()
    expect(p.files.read).not.toHaveBeenCalled()
    s.want('tasks')
    s.setAccess({ open: true })
    await settle()
    expect(s.get('tasks')?.rows).toEqual(T)
  })
  // On a phone the first screen keeps JavaScript busy, so every step that waits for the one before costs far more than the step itself.
  it('has the key ready before a screen asks, and reads the tables of a screen together', async () => {
    for (const t of ['tasks', 'habits', 'goals']) await saveOnce(p, t)
    const find = vi.spyOn(p.vault, 'find')
    const s = start(p)
    await settle()
    expect(find).toHaveBeenCalledTimes(1)
    expect(p.files.read).not.toHaveBeenCalled()
    let started = 0
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    p.files.read.mockImplementation(async (n) => { started++; await gate; return p.disk.get(n) ?? null })
    for (const t of ['tasks', 'habits', 'goals']) s.want(t)
    await settle()
    expect(started).toBe(3)
    release()
    await settle()
    for (const t of ['tasks', 'habits', 'goals']) expect(s.get(t)?.rows).toEqual(T)
    expect(find).toHaveBeenCalledTimes(1)
  })
  it('a file that cannot be read does not keep the others from showing', async () => {
    for (const t of ['tasks', 'habits']) await saveOnce(p, t)
    p.files.read.mockImplementation(async (n) => { if (n.startsWith('habits')) throw new Error('disk'); return p.disk.get(n) ?? null })
    const s = start(p)
    s.want('tasks'); s.want('habits')
    await settle()
    expect(s.get('tasks')?.rows).toEqual(T)
    expect(s.get('habits')).toBeUndefined()
  })
  it('locking empties the memory; the encrypted file waits for the unlock', async () => {
    await saveOnce(p)
    const s = start(p)
    await ask(s)
    s.setAccess({ open: false })
    expect(s.get('tasks')).toBeUndefined()
    expect(p.disk.size).toBe(1)
    s.setAccess({ open: true })
    expect((await ask(s))?.rows).toEqual(T)
  })
  it('a read under way when the app locks shows nothing', async () => {
    await saveOnce(p)
    const s = start(p)
    s.want('tasks')
    await Promise.resolve()
    s.setAccess({ open: false })
    await settle()
    expect(s.get('tasks')).toBeUndefined()
  })
  it('a locked module is neither saved nor shown, and its files go when the lock is set', async () => {
    await saveOnce(p, 'transactions')
    const s = start(p, 'u1', (t) => t === 'transactions')
    expect(await ask(s, 'transactions')).toBeUndefined()
    await s.forget(['transactions'])
    s.confirmed('transactions', [{ id: 'x' }])
    await s.flush()
    expect(p.disk.size).toBe(0)
  })
  it('a module locked while its copy is on screen or waiting to be written', async () => {
    await saveOnce(p, 'notes')
    const s = start(p)
    await ask(s, 'notes')
    s.confirmed('transactions', T)
    s.setAccess({ open: true, closed: () => true })
    expect(s.get('notes')).toBeUndefined()
    await s.forget(['notes'])
    await settle()
    expect(p.disk.size).toBe(0)
  })
  it('signing out removes the files and the key, also with a write waiting or under way', async () => {
    const s = await saveOnce(p)
    s.confirmed('notes', T)
    void s.flush()
    s.confirmed('goals', T)
    await s.wipe()
    await settle()
    expect(p.disk.size).toBe(0)
    expect(p.keys.record).toBeNull()
    s.confirmed('tasks', [{ id: 'late' }])
    await settle()
    expect(p.disk.size).toBe(0)
  })
  it('wiping never rejects', async () => {
    const s = await saveOnce(p)
    p.files.clear.mockRejectedValueOnce(new Error('busy'))
    await expect(s.wipe()).resolves.toBeUndefined()
  })
  it('another person on this phone gets nothing of the first, whose files are gone', async () => {
    await saveOnce(p)
    const s = start(p, 'u2')
    expect(await ask(s)).toBeUndefined()
    expect(p.disk.size).toBe(0)
    expect(p.keys.record?.uid).toBe('u2')
  })
  it('switching person while the app runs drops what was on screen and waiting', async () => {
    await saveOnce(p)
    const s = start(p)
    await ask(s)
    s.confirmed('notes', T)
    s.setOwner('u2')
    s.setAccess({ open: true })
    expect(await ask(s)).toBeUndefined()
    expect(p.disk.size).toBe(0)
  })
  it('not knowing who is signed in (no connection to renew the sign-in) keeps the files', async () => {
    const s = await saveOnce(p)
    s.setOwner(null)
    s.setAccess({ open: true })
    expect(await ask(s)).toBeUndefined()
    expect(p.disk.size).toBe(1)
  })
})

it('only the listed tables are saved', async () => {
  const s = createSavedCopy({ files: p.files, vault: p.vault, tables: new Set(['tasks']) })
  s.setOwner('u1'); s.setAccess({ open: true })
  s.confirmed('tasks', T); s.confirmed('journal_entries', T)
  await s.flush()
  expect([...p.disk.keys()]).toEqual(['tasks.copy'])
})

describe('saved copy: damaged or old', () => {
  it('a damaged file is discarded quietly and does not affect the others', async () => {
    await saveOnce(p); await saveOnce(p, 'notes')
    p.disk.get('tasks.copy')![20]! ^= 1
    const s = start(p)
    expect(await ask(s)).toBeUndefined()
    expect(p.disk.has('tasks.copy')).toBe(false)
    expect((await ask(s, 'notes'))?.rows).toEqual(T)
  })
  it('a file moved to another table does not open', async () => {
    await saveOnce(p)
    p.disk.set('notes.copy', p.disk.get('tasks.copy')!)
    expect(await ask(start(p), 'notes')).toBeUndefined()
  })
  it('something that is not a copy is discarded', async () => {
    await saveOnce(p)
    const c = await cipherOf(p.keys.record!.raw)
    p.disk.set('tasks.copy', await c.seal('{"rows":5}', `${COPY_VERSION}:u1:tasks`))
    expect(await ask(start(p))).toBeUndefined()
    expect(p.disk.size).toBe(0)
  })
  it('a copy made by another version of the app is removed', async () => {
    await saveOnce(p)
    p.keys.record!.v = COPY_VERSION - 1
    expect(await ask(start(p))).toBeUndefined()
    expect(p.disk.size).toBe(0)
  })
  it('no key store: no copy, no error', async () => {
    p.vault.create = async () => { throw new Error('keystore broken') }
    const s = await saveOnce(p)
    expect(p.disk.size).toBe(0)
    expect(await ask(s, 'notes')).toBeUndefined()
  })
})

describe('saved copy: when the server cannot be asked', () => {
  it('without a connection it stays, and says since when; the next answer ends that', async () => {
    await saveOnce(p)
    const s = start(p)
    await ask(s)
    expect(s.offlineSince()).toBeNull()
    s.failed('tasks', new Error('Network request failed'))
    expect(s.get('tasks')?.rows).toEqual(T)
    expect(s.offlineSince()).toBe(1000)
    s.confirmed('tasks', T)
    expect(s.offlineSince()).toBeNull()
  })
  it('refused by the server it goes, from the screen and the disk', async () => {
    await saveOnce(p)
    const s = start(p)
    await ask(s)
    s.failed('tasks', Object.assign(new Error('permission denied'), { code: '42501' }))
    await settle()
    expect(s.get('tasks')).toBeUndefined()
    expect(await ask(s)).toBeUndefined()
    expect(p.disk.size).toBe(0)
  })
  it.each([
    [{ code: '42501' }, true], [{ code: 'PGRST205' }, true],
    [{ code: '57014', message: 'statement timeout' }, false], [{ code: '', message: 'FetchError: offline' }, false], [{ code: 'EPIPE' }, false], [{ isNetwork: true }, false], [null, false],
  ])('refusal %j is %s', (e, is) => { expect(refusedByServer(e)).toBe(is) })
  it('a table the cache let go of may start from the copy again, the newest one', async () => {
    const s = start(p)
    s.confirmed('tasks', T) // not written yet
    s.released('tasks')
    s.want('tasks')
    await new Promise((r) => queueMicrotask(() => r(0)))
    await settle()
    expect(s.get('tasks')?.rows).toBe(T)
  })
})

describe('opening the app: the copy first, then the server', () => {
  const TABLES = new Set(['tasks', 'habits', 'transactions'])
  const again = (uid = 'u1') => {
    const s = createSavedCopy({ files: p.files, vault: p.vault, tables: TABLES, delayMs: 1, now: () => p.clock.now })
    s.setOwner(uid)
    return s
  }
  beforeEach(async () => { for (const t of TABLES) await saveOnce(p, t); p.files.read.mockClear() })

  it('with the lock passed it is read before any screen asks; not a moment earlier, and nothing of a locked module', async () => {
    const s = again()
    await settle()
    expect(p.files.read).not.toHaveBeenCalled()
    s.openFor('u1', (t) => t === 'transactions')
    await settle()
    expect(p.files.read.mock.calls.flat().sort()).toEqual(['habits.copy', 'tasks.copy'])
    expect([...TABLES].map((t) => s.get(t)?.rows)).toEqual([T, T, undefined])
  })
  it('an answer about the lock of somebody else opens nothing', async () => {
    const s = again()
    s.openFor('u2', () => false)
    s.want('tasks')
    await settle()
    expect(p.files.read).not.toHaveBeenCalled()
    expect(s.get('tasks')).toBeUndefined()
  })
  it('the server is asked once the copy is there, and at once where there is none to wait for', async () => {
    const s = again()
    const list = vi.fn(async () => T)
    const load = createFirstLoad(list, s)
    s.openFor('u1', () => false)
    const first = load('tasks')
    const other = load('notifications') // never saved
    await Promise.resolve()
    expect(list.mock.calls).toEqual([['notifications']])
    await Promise.all([first, other])
    expect(s.get('tasks')).toBeDefined()
    expect(list).toHaveBeenCalledTimes(2)
  })
  it('a phone that does not get to reading the copy keeps the download waiting for half a second, no longer', async () => {
    p.files.read.mockImplementation(() => new Promise(() => {}))
    const s = again()
    const list = vi.fn(async () => T)
    s.openFor('u1', () => false)
    const from = Date.now()
    await createFirstLoad(list, s)('tasks')
    expect(Date.now() - from).toBeGreaterThan(450)
    expect(Date.now() - from).toBeLessThan(2000)
  })
})

describe('writes made on a saved copy', () => {
  const setup = async (list: (t: string) => Promise<Row[]>) => {
    await saveOnce(p, 'tasks', [{ id: 'a', title: 'old' }, { id: 'b', title: 'b' }])
    const saved = start(p)
    await ask(saved)
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const downloads = createDownloads()
    const db = {
      list: createFirstLoad(downloads.watched(list), saved),
      update: async (_t: string, id: string, patch: object) => ({ id, ...patch }),
      remove: async () => {},
    } as unknown as DbAdapter
    return { saved, qc, store: createQueryStore(db, qc, saved, undefined, downloads) }
  }
  it('show at once, never enter the cache, and are what the person\'s next action sees', async () => {
    const { store, saved, qc } = await setup(() => new Promise(() => {}))
    await store.update('tasks', 'a', { title: 'new' })
    await store.remove('tasks', 'b')
    expect(saved.get('tasks')?.rows).toEqual([{ id: 'a', title: 'new' }])
    expect(store.shown('tasks')).toEqual([{ id: 'a', title: 'new' }])
    expect(store.peek('tasks')).toEqual([])
    store.patchGroup('tasks', () => true, [{ id: 'z' }])
    expect(qc.getQueryData(tableKey('tasks'))).toBeUndefined()
  })
  it('a download that started before the write gets it too', async () => {
    let finish: (r: Row[]) => void = () => {}
    const list = vi.fn(() => new Promise<Row[]>((r) => { finish = r }))
    const { store } = await setup(list)
    const loading = store.load('tasks')
    await store.update('tasks', 'a', { title: 'new' })
    await store.remove('tasks', 'b')
    finish([{ id: 'a', title: 'old' }, { id: 'b', title: 'gone' }, { id: 'c', title: 'other' }])
    await loading
    expect(list).toHaveBeenCalledTimes(1)
    expect(store.peek('tasks')).toEqual([{ id: 'a', title: 'new' }, { id: 'c', title: 'other' }])
  })
  it('load waits for the server and fails without it, instead of settling for the copy', async () => {
    const { store } = await setup(async () => { throw new Error('Network request failed') })
    await expect(store.load('tasks')).rejects.toThrow('Network')
    expect(store.peek('tasks')).toEqual([])
    expect(store.shown('tasks')).toHaveLength(2)
  })
  it('a notification that could not be dismissed is put back on the copy, with the reason', async () => {
    const n = rowOf('notifications', { id: 'n', title: 'Pay rent' })
    await saveOnce(p, 'notifications', [n])
    const saved = start(p)
    await ask(saved, 'notifications')
    const store = createQueryStore({ list: () => new Promise(() => {}) } as unknown as DbAdapter, new QueryClient(), saved)
    const fail = vi.fn()
    let refuse: (e: Error) => void = () => {}
    const api = { dismissNotification: () => new Promise((_, reject) => { refuse = reject }) } as unknown as Api
    const done = createNotificationActions({ api, store: store as any, when: String, say: vi.fn(), fail }).dismiss(n)
    expect(store.shown('notifications')[0]!.dismissed_at).toBeTruthy()
    refuse(new Error('No connection'))
    expect(await done).toBe(false)
    expect(store.shown('notifications')).toEqual([n])
    expect(fail).toHaveBeenCalledTimes(1)
  })
  it('`current` waits for the server and hands back the row as it is now', async () => {
    const { store } = await setup(async () => [{ id: 'a', title: 'from the web' }])
    expect(await store.current('tasks', { id: 'a', title: 'old' })).toEqual({ id: 'a', title: 'from the web' })
    expect(await store.current('tasks', { id: 'gone' })).toEqual({ id: 'gone' })
  })
  it('rows equal to the copy come back as the same array', async () => {
    const { store, saved } = await setup(async () => [{ id: 'a', title: 'old' }, { id: 'b', title: 'b' }])
    const before = saved.get('tasks')!.rows
    await store.load('tasks')
    expect(store.peek('tasks')).toBe(before)
  })
})

describe('helpers', () => {
  it('sameRows', () => {
    expect(sameRows([{ id: 'a', updated_at: '1', x: 1 }], [{ id: 'a', updated_at: '1', x: 1 }])).toBe(true)
    expect(sameRows([{ id: 'a', updated_at: '1' }], [{ id: 'a', updated_at: '2' }])).toBe(false)
    expect(sameRows([{ id: 'a', x: 1 }], [{ id: 'a', x: 2 }])).toBe(false)
    expect(sameRows([{ id: 'a' }], [{ id: 'b' }])).toBe(false)
    expect(sameRows([], [{ id: 'b' }])).toBe(false)
  })
})

import { webcrypto } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createQueue } from '@lifetrack/data/offlineQueue'
import type { Cipher } from '../src/data/savedCopy'
import { createWaitingDisk } from '../src/data/waiting'

// A phone: files and a key store that outlive the app. `open()` is the app being started on it.
const { subtle } = webcrypto
const enc = (s: string) => new TextEncoder().encode(s)
async function cipherOf(raw: Uint8Array): Promise<Cipher> {
  const key = await subtle.importKey('raw', raw as never, 'AES-GCM', false, ['encrypt', 'decrypt'])
  return {
    async seal(text, boundTo) {
      const iv = webcrypto.getRandomValues(new Uint8Array(12))
      return new Uint8Array([...iv, ...new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc(boundTo) }, key, enc(text)))])
    },
    async open(bytes, boundTo) {
      return new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: enc(boundTo) }, key, bytes.slice(12)))
    },
  }
}
function phone() {
  const disk = new Map<string, Uint8Array>() // "<account>/<name>"
  const keys = new Map<string, Uint8Array>()
  const state = { vaultFails: false, closedBefore: '' as '' | 'move' | 'put' }
  const files = {
    list: async (u: string) => [...disk.keys()].filter((k) => k.startsWith(`${u}/`)).map((k) => k.slice(u.length + 1)),
    read: async (u: string, n: string) => disk.get(`${u}/${n}`)!,
    write: async (u: string, n: string, b: Uint8Array) => { disk.set(`${u}/${n}`, b) },
    move: vi.fn(async (u: string, from: string, to: string) => {
      if (state.closedBefore === 'move') throw new Error('closed')
      disk.delete(`${u}/${to}`) // iOS removes the old file first
      if (state.closedBefore === 'put') throw new Error('closed')
      disk.set(`${u}/${to}`, disk.get(`${u}/${from}`)!)
      disk.delete(`${u}/${from}`)
    }),
    remove: async (u: string, n: string) => { disk.delete(`${u}/${n}`) },
    clear: async (u: string) => { for (const k of [...disk.keys()]) if (k.startsWith(`${u}/`)) disk.delete(k) },
  }
  const vault = {
    find: async (u: string) => {
      if (state.vaultFails) throw new Error('key store busy')
      return keys.has(u) ? cipherOf(keys.get(u)!) : null
    },
    create: vi.fn(async (u: string) => { const raw = webcrypto.getRandomValues(new Uint8Array(32)); keys.set(u, raw); return cipherOf(raw) }),
    destroy: async (u: string) => { keys.delete(u) },
  }
  return { disk, keys, state, vault, open: () => createWaitingDisk({ files, vault }) }
}
const change = (id: string, title = 'Secret plan', user = 'u1') => ({ id, user, table: 'tasks', kind: 'insert', rows: [{ id: `row-${id}`, title }], createdAt: 5 })

let p: ReturnType<typeof phone>
beforeEach(() => { p = phone() })
const titles = async (user = 'u1') => (await p.open().read(user)).map((e: any) => e.rows[0].title).sort()

describe('changes that wait, on the phone\'s disk', () => {
  it('are there as they were made after the app was closed', async () => {
    await p.open().write(change('a'))
    expect(await p.open().read('u1')).toEqual([change('a')])
    expect(await p.open().count('u1')).toBe(1)
  })
  it('cannot be read there by anyone else', async () => {
    await p.open().write(change('a'))
    expect(new TextDecoder().decode(p.disk.get('u1/a'))).not.toMatch(/Secret|tasks/)
  })
  it('belong to one account: each has its own key, and a file put into another account\'s folder does not open', async () => {
    await p.open().write(change('a', 'Mine'))
    await p.open().write(change('b', 'Theirs', 'u2'))
    expect(await titles('u1')).toEqual(['Mine'])
    expect(await titles('u2')).toEqual(['Theirs'])
    p.disk.set('u2/a', p.disk.get('u1/a')!)
    p.keys.set('u2', p.keys.get('u1')!) // not even with the right key
    expect(await titles('u2')).toEqual([])
  })
  it('one that is damaged, or has another one\'s name, is left out and stays; the others are read', async () => {
    await p.open().write(change('a', 'A'))
    await p.open().write(change('b', 'B'))
    p.disk.set('u1/c', p.disk.get('u1/a')!)
    p.disk.get('u1/a')![20]! ^= 1
    expect(await titles()).toEqual(['B'])
    expect([...p.disk.keys()].sort()).toEqual(['u1/a', 'u1/b', 'u1/c'])
  })
  it('are erased one at a time', async () => {
    await p.open().write(change('a', 'A'))
    await p.open().write(change('b', 'B'))
    await p.open().erase(change('a'))
    expect(await titles()).toEqual(['B'])
  })
})

describe('the app is closed in the middle of a write', () => {
  it('a half-written version leaves the one before it', async () => {
    await p.open().write(change('a', 'Before'))
    p.disk.set('u1/a.part', p.disk.get('u1/a')!.slice(0, 30))
    expect(await titles()).toEqual(['Before'])
    expect(await p.open().count('u1')).toBe(1)
  })
  it.each(['move', 'put'] as const)('a complete version that was not renamed yet is the change (closed before the %s)', async (at) => {
    await p.open().write(change('a', 'Before'))
    p.state.closedBefore = at
    await expect(p.open().write(change('a', 'After'))).rejects.toThrow('closed')
    p.state.closedBefore = ''
    expect(await titles()).toEqual(['After'])
    await p.open().write(change('a', 'Last'))
    expect(await titles()).toEqual(['Last'])
    expect([...p.disk.keys()]).toEqual(['u1/a'])
  })
  it('erasing takes what an interrupted write left as well', async () => {
    p.state.closedBefore = 'move'
    await p.open().write(change('a')).catch(() => {})
    await p.open().erase(change('a'))
    expect(p.disk.size).toBe(0)
  })
})

describe('the key', () => {
  it('a key store that does not answer is an error, never "nothing is waiting" and never a new key', async () => {
    await p.open().write(change('a'))
    p.state.vaultFails = true
    await expect(p.open().read('u1')).rejects.toThrow('busy')
    await expect(p.open().write(change('b'))).rejects.toThrow('busy')
    p.state.vaultFails = false
    expect(await titles()).toEqual(['Secret plan'])
    expect(p.vault.create).toHaveBeenCalledTimes(1)
  })
  it('gone for good: what it sealed is left out, and removed once there is a new one', async () => {
    await p.open().write(change('a'))
    p.keys.clear()
    expect(await p.open().read('u1')).toEqual([])
    expect(p.disk.size).toBe(1)
    await p.open().write(change('b', 'New'))
    expect(await titles()).toEqual(['New'])
    expect(await p.open().count('u1')).toBe(1)
  })
  it('goes with the files when the account is deleted, and only that account\'s', async () => {
    await p.open().write(change('a'))
    await p.open().write(change('b', 'Theirs', 'u2'))
    await p.open().wipe()
    expect(p.disk.size).toBe(2) // nobody named
    await p.open().wipe('u1')
    expect([...p.disk.keys()]).toEqual(['u2/b'])
    expect([...p.keys.keys()]).toEqual(['u2'])
  })
})

describe('with the shared queue', () => {
  it('a change made without a connection is still waiting after a restart, and nobody else gets it', async () => {
    const before = createQueue({ disk: p.open() as never, tell: () => {}, now: () => 1000 } as never) as any
    await before.open('u1')
    expect(await before.keep({ table: 'tasks', kind: 'insert', rowId: 't1', rows: [{ id: 't1', title: 'Bus' }] })).toBe(true)
    const after = createQueue({ disk: p.open() as never, tell: () => {}, now: () => 9000 } as never) as any
    await after.open('u2')
    expect(after.all()).toEqual([])
    await after.open('u1')
    expect(after.all()).toMatchObject([{ user: 'u1', table: 'tasks', createdAt: 1000, rows: [{ id: 't1', title: 'Bus' }] }])
  })
  it('a change that could not be written down is not kept, so the save can say that it failed', async () => {
    const q = createQueue({ disk: p.open() as never, tell: () => {}, now: () => 1000 } as never) as any
    await q.open('u1')
    p.state.vaultFails = true
    expect(await q.keep({ table: 'tasks', kind: 'insert', rowId: 't1', rows: [{ id: 't1' }] })).toBe(false)
    expect(q.all()).toEqual([])
  })
})

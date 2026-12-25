import { describe, expect, it, vi } from 'vitest'
import { createLastAnswer } from '../src/features/security/lastAnswer'

// The one thing the phone remembers about the app lock, for opening without a connection: that the server's last word for this account was "there is none".

function make() {
  const entries = new Map<string, string>()
  const store = {
    getItemAsync: vi.fn(async (k: string) => entries.get(k) ?? null),
    setItemAsync: vi.fn(async (k: string, v: string) => void entries.set(k, v)),
    deleteItemAsync: vi.fn(async (k: string) => void entries.delete(k)),
  }
  const open = () => createLastAnswer(store, () => ({ kept: 'on this phone' }))
  return { store, entries, open, memory: open() }
}
const broken = async () => { throw new Error('the key store does not answer') }

describe('the last word about the app lock', () => {
  it('"no lock" is known the next time the app is opened, for that account only', async () => {
    const m = make()
    expect(await m.memory.has('u1')).toBe(false) // never answered yet
    await m.memory.note('u1', true)
    const next = m.open()
    expect(await next.has('u1')).toBe(true)
    expect(await next.has('u2')).toBe(false)
    expect(m.store.setItemAsync).toHaveBeenCalledWith(expect.any(String), 'u1', { kept: 'on this phone' })
  })
  it('a lock takes it away', async () => {
    const m = make()
    await m.memory.note('u1', true)
    await m.memory.note('u1', false)
    expect(await m.memory.has('u1')).toBe(false)
    expect(m.entries.size).toBe(0)
  })
  it('so does another account, whatever was said about it: only the account of the last answer counts', async () => {
    const m = make()
    await m.memory.note('u1', true)
    await m.memory.note('u2', false)
    expect(await m.memory.has('u1')).toBe(false)
    await m.memory.note('u1', true)
    await m.memory.note('u2', true)
    expect(await m.memory.has('u1')).toBe(false)
    expect(await m.memory.has('u2')).toBe(true)
  })
  it('and signing out', async () => {
    const m = make()
    await m.memory.note('u1', true)
    await m.memory.forget()
    expect(await m.open().has('u1')).toBe(false)
  })
  it('the same answer again is not written again', async () => {
    const m = make()
    await m.memory.note('u1', true)
    await m.memory.note('u1', true)
    expect(m.store.setItemAsync).toHaveBeenCalledTimes(1)
    await m.memory.note('u1', false)
    await m.memory.note('u1', false)
    await m.memory.forget()
    expect(m.store.deleteItemAsync).toHaveBeenCalledTimes(1)
  })
  it('what is said last stays, also when an earlier entry takes longer to write', async () => {
    const m = make()
    let written = () => {}
    m.store.setItemAsync.mockImplementationOnce((k, v) => new Promise((r) => { written = () => { m.entries.set(k, v); r(undefined) } }))
    const first = m.memory.note('u1', true)
    const then = m.memory.note('u1', false)
    await Promise.resolve()
    written()
    await Promise.all([first, then])
    expect(m.entries.size).toBe(0)
  })
})

describe('a key store that does not work', () => {
  it('reading fails: nothing is known', async () => {
    const m = make()
    await m.memory.note('u1', true)
    m.store.getItemAsync.mockImplementation(broken)
    expect(await m.memory.has('u1')).toBe(false)
  })
  it('an entry that cannot be removed is emptied', async () => {
    const m = make()
    await m.memory.note('u1', true)
    m.store.deleteItemAsync.mockImplementation(broken)
    await m.memory.forget()
    expect(await m.open().has('u1')).toBe(false)
  })
  it('one that can be neither no longer counts while the app is open, and is taken away with the next answer', async () => {
    const m = make()
    await m.memory.note('u1', true)
    m.store.deleteItemAsync.mockImplementationOnce(broken)
    m.store.setItemAsync.mockImplementationOnce(broken)
    await m.memory.note('u1', false) // nothing to tell anybody
    expect(await m.memory.has('u1')).toBe(false)
    expect(m.entries.size).toBe(1)
    await m.memory.note('u1', false)
    expect(m.entries.size).toBe(0)
  })
  it('an entry that was written after all, although the key store reported a failure, is taken away too', async () => {
    const m = make()
    await m.memory.forget()
    m.store.setItemAsync.mockImplementationOnce(async (k, v) => { m.entries.set(k, v); return broken() })
    await m.memory.note('u1', true)
    expect(m.entries.size).toBe(1)
    await m.memory.note('u1', false)
    expect(m.entries.size).toBe(0)
  })
  it('writing fails: the app stays closed without a connection, and the next answer is kept', async () => {
    const m = make()
    m.store.setItemAsync.mockImplementationOnce(broken)
    await m.memory.note('u1', true)
    expect(await m.memory.has('u1')).toBe(false)
    await m.memory.note('u1', true)
    expect(await m.open().has('u1')).toBe(true)
  })
})

import { describe, expect, it, vi } from 'vitest'
import { createChunkedStorage, remembering, type KeyValueStore } from '../src/lib/chunkedStorage'

const fake = (limit = 2048) => {
  const m = new Map<string, string>()
  const s: KeyValueStore = {
    async getItemAsync(k) { return m.get(k) ?? null },
    async setItemAsync(k, v) {
      if (!/^[\w.-]+$/.test(k)) throw new Error('invalid key ' + k)
      if (new TextEncoder().encode(v).length > limit) throw new Error('value too large')
      m.set(k, v)
    },
    async deleteItemAsync(k) { m.delete(k) },
  }
  return { m, s }
}

describe('chunked secure storage', () => {
  it('round-trips a session larger than the per-value limit, including multibyte text', async () => {
    const { s } = fake()
    const st = createChunkedStorage(s)
    const big = JSON.stringify({ access_token: 'a'.repeat(3000), user: { name: 'விஜய் 😀'.repeat(200) } })
    await st.setItem('sb-abc-auth-token', big)
    expect(await st.getItem('sb-abc-auth-token')).toBe(big)
  })
  it('sanitises keys that SecureStore would reject', async () => {
    const { s } = fake()
    const st = createChunkedStorage(s)
    await st.setItem('sb:weird key/1', 'x')
    expect(await st.getItem('sb:weird key/1')).toBe('x')
  })
  it('removes stale chunks when a value shrinks and on removeItem', async () => {
    const { m, s } = fake()
    const st = createChunkedStorage(s)
    await st.setItem('k', 'x'.repeat(2000))
    expect(m.size).toBeGreaterThan(3)
    await st.setItem('k', 'short')
    expect([...m.keys()].sort()).toEqual(['k.0', 'k.n'])
    await st.removeItem('k')
    expect(m.size).toBe(0)
    expect(await st.getItem('k')).toBeNull()
  })
  it('treats a partially written / corrupted value as signed out and cleans up', async () => {
    const { m, s } = fake()
    const st = createChunkedStorage(s)
    await st.setItem('k', 'y'.repeat(2000))
    m.delete('k.1')
    expect(await st.getItem('k')).toBeNull()
    expect(m.size).toBe(0)
  })
  it('returns null for a missing key or a garbage count', async () => {
    const { m, s } = fake()
    const st = createChunkedStorage(s)
    expect(await st.getItem('none')).toBeNull()
    m.set('bad.n', 'NaN')
    expect(await st.getItem('bad')).toBeNull()
  })
})

describe('the sign-in kept in memory', () => {
  const phone = () => {
    const { m, s } = fake()
    const reads = vi.spyOn(s, 'getItemAsync')
    return { m, s, reads, st: remembering(createChunkedStorage(s)) }
  }
  it('is read from the key store once, also when it is asked for many times at once', async () => {
    const { s, reads, st } = phone()
    await createChunkedStorage(s).setItem('k', 'x'.repeat(2000))
    reads.mockClear()
    expect(await Promise.all([st.getItem('k'), st.getItem('k'), st.getItem('k')])).toEqual(Array(3).fill('x'.repeat(2000)))
    await st.getItem('k')
    expect(reads).toHaveBeenCalledTimes(5) // how many pieces, and the four of them
  })
  it('is the new one from the moment it is written, and is written for the next start', async () => {
    const { s, st } = phone()
    await st.setItem('k', 'old')
    const write = st.setItem('k', 'new')
    expect(await st.getItem('k')).toBe('new')
    await write
    expect(await createChunkedStorage(s).getItem('k')).toBe('new')
  })
  it('is gone after signing out, also for who asked while it was being removed', async () => {
    const { m, st } = phone()
    await st.setItem('k', 'secret')
    await st.getItem('k')
    const removal = st.removeItem('k')
    expect(await st.getItem('k')).toBeNull()
    await removal
    expect(await st.getItem('k')).toBeNull()
    expect(m.size).toBe(0)
  })
  it('is not kept when an old read ends after a new sign-in was written', async () => {
    const { s, st } = phone()
    await createChunkedStorage(s).setItem('k', 'old')
    const slow = st.getItem('k')
    await st.setItem('k', 'new')
    await slow
    expect(await st.getItem('k')).toBe('new')
  })
  it('keeps nothing that failed or was not there: the key store is asked again', async () => {
    const { s, reads, st } = phone()
    reads.mockRejectedValueOnce(new Error('the phone is locked'))
    await expect(st.getItem('k')).rejects.toThrow('the phone is locked')
    expect(await st.getItem('k')).toBeNull()
    await createChunkedStorage(s).setItem('k', 'x')
    expect(await st.getItem('k')).toBe('x')
    vi.spyOn(s, 'setItemAsync').mockRejectedValue(new Error('full'))
    await expect(st.setItem('k', 'y')).rejects.toThrow('full')
    expect(await st.getItem('k')).toBe('x')
  })
})

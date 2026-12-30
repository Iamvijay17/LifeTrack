import { describe, expect, it, vi } from 'vitest'
import { claimReload, installChunkReload, isChunkError, quietly } from '../src/lib/chunkReload.js'

const memory = () => {
  const data = {}
  return { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = v) }
}

describe('a deploy removed the files this page needs', () => {
  it("recognises the browsers' wording for it, and nothing else", () => {
    expect(isChunkError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/A-1.js'))).toBe(true)
    expect(isChunkError(new Error('error loading dynamically imported module'))).toBe(true)
    expect(isChunkError(new TypeError('Importing a module script failed.'))).toBe(true)
    expect(isChunkError(new Error('Cannot read properties of undefined'))).toBe(false)
    expect(isChunkError(null)).toBe(false)
  })

  it('allows one reload, then none for 30 seconds, so a broken page cannot loop', () => {
    const storage = memory()
    expect(claimReload(1_000, storage)).toBe(true)
    expect(claimReload(20_000, storage)).toBe(false)
    expect(claimReload(31_001, storage)).toBe(true)
  })

  it('still allows a reload when storage is blocked', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {},
    }
    expect(claimReload(1_000, blocked)).toBe(true)
  })
})

it('does not reload the page for a download nobody is waiting for', async () => {
  const reload = vi.spyOn(Storage.prototype, 'setItem') // the first thing a reload does is note its time
  installChunkReload()
  const fail = () => {
    window.dispatchEvent(
      Object.assign(new Event('vite:preloadError', { cancelable: true }), { payload: new Error('Unable to preload CSS') }),
    )
    return Promise.reject(new Error('gone'))
  }
  await expect(quietly(fail)).rejects.toThrow('gone')
  expect(reload).not.toHaveBeenCalled()
  reload.mockRestore()
})

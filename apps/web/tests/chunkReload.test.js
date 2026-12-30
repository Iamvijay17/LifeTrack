import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claimReload, installChunkReload, isChunkError, quietly, reloadFresh, reloadIfStale } from '../src/lib/chunkReload.js'
import * as version from '../src/lib/newVersion.js'
import { page } from '../src/lib/pageReload.js'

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

describe('loading the page again', () => {
  const gone = new TypeError('Failed to fetch dynamically imported module: https://x/assets/A-1.js')
  const worker = { unregister: vi.fn(async () => true) }
  const online = (value) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)
  let forgotten
  beforeEach(() => {
    sessionStorage.clear()
    forgotten = []
    vi.stubGlobal('caches', { keys: async () => ['precache'], delete: async (name) => forgotten.push(name) })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true })),
    )
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { controller: {}, getRegistrations: async () => [worker] },
    })
    vi.spyOn(page, 'reload').mockImplementation(() => {})
  })
  afterEach(() => {
    delete navigator.serviceWorker
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('takes everything from the server when it answers', async () => {
    await reloadFresh()
    expect(fetch.mock.calls[0][0]).toMatch(/^\/index\.html\?\d+$/) // not the service worker's own copy
    expect(forgotten).toEqual(['precache'])
    expect(worker.unregister).toHaveBeenCalled()
    expect(page.reload).toHaveBeenCalled()
  })

  it.each([
    ['there is no connection', async () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server is in trouble', async () => ({ ok: false })],
  ])('keeps the copy on the device when %s: the app could not be opened without it', async (_, answer) => {
    worker.unregister.mockClear()
    fetch.mockImplementation(answer)
    await reloadFresh()
    expect(forgotten).toEqual([])
    expect(worker.unregister).not.toHaveBeenCalled()
    expect(page.reload).toHaveBeenCalled()
  })

  it('needs nothing from the server when the new version is already on the device', () => {
    vi.spyOn(version, 'newVersionReady').mockReturnValue(true)
    expect(reloadIfStale(gone)).toBe(true)
    expect(page.reload).toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('leaves the open page alone when there is neither a connection nor a copy', () => {
    online(false)
    navigator.serviceWorker.controller = null
    expect(reloadIfStale(gone)).toBe(false)
    expect(page.reload).not.toHaveBeenCalled()
    navigator.serviceWorker.controller = {}
    expect(reloadIfStale(gone)).toBe(true) // with a copy, that is what opens
  })
})

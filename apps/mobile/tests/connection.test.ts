import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toAppError } from '@lifetrack/data'
import { whileReachable } from '../src/data/ask'
import { createConnection, NO_ANSWER_MS } from '../src/data/connection'
import { createDownloads } from '../src/data/downloads'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const answer = (status: number) => new Response(null, { status })

describe('is the server there', () => {
  it('any answer says yes, no answer says no, and only a change is told', async () => {
    const c = createConnection()
    const news: boolean[] = []
    const off = c.subscribe(() => news.push(c.isDown()))
    const answers = [Promise.resolve(answer(200)), Promise.reject(new TypeError('fetch failed')), Promise.reject(new TypeError('fetch failed')), Promise.resolve(answer(502))]
    const send = vi.fn(() => answers.shift()!)
    const fetch = c.watched(send)
    expect(c.isDown()).toBe(false)
    expect(await fetch('u', { method: 'GET' })).toMatchObject({ status: 200 })
    expect(send).toHaveBeenCalledWith('u', { method: 'GET', signal: expect.any(AbortSignal) })
    await expect(fetch('u')).rejects.toThrow('fetch failed')
    await expect(fetch('u')).rejects.toThrow('fetch failed')
    expect(c.isDown()).toBe(true)
    expect(await fetch('u')).toMatchObject({ status: 502 }) // a gateway with a problem is still an answer
    expect(news).toEqual([true, false])
    off()
    c.lost()
    expect(news).toHaveLength(2)
  })
  it('a request that was cut off on purpose says nothing', async () => {
    const c = createConnection()
    const fetch = c.watched(async () => { throw new Error('aborted') })
    await expect(fetch('u', { signal: AbortSignal.abort() })).rejects.toThrow()
    expect(c.isDown()).toBe(false)
    await expect(fetch('u', { signal: new AbortController().signal })).rejects.toThrow()
    expect(c.isDown()).toBe(true)
  })
  it('a request that the server takes and never answers is cut off after a while, and counts as no connection', async () => {
    const c = createConnection()
    // The phone's network: a request ends with an answer or when it is cut off, and until then it is one of the five that Android allows.
    let busy = 0
    const silent = (_: unknown, init?: RequestInit) => new Promise<Response>((_ok, no) => {
      busy++
      init!.signal!.addEventListener('abort', () => { busy--; no(new Error('Aborted')) })
    })
    const all = Promise.allSettled(Array.from({ length: 5 }, () => c.watched(silent)('u')))
    await vi.advanceTimersByTimeAsync(NO_ANSWER_MS - 1)
    expect([busy, c.isDown()]).toEqual([5, false])
    await vi.advanceTimersByTimeAsync(1)
    expect([busy, c.isDown()]).toEqual([0, true])
    for (const r of await all) expect(toAppError((r as PromiseRejectedResult).reason).isNetwork).toBe(true) // the person reads "Can't reach the server"
    expect(vi.getTimerCount()).toBe(0)
  })
  it('a request can still be cut off by its caller while it is on its way, and nothing is left behind', async () => {
    const c = createConnection()
    const caller = new AbortController()
    const fetch = c.watched((_: unknown, init?: RequestInit) => new Promise<Response>((_ok, no) => { init!.signal!.addEventListener('abort', () => no(new Error('Aborted'))) }))
    const cut = expect(fetch('u', { signal: caller.signal })).rejects.toThrow('Aborted')
    caller.abort()
    await cut
    expect(c.isDown()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('waiting ends with the work, when the connection goes, or when it takes too long', async () => {
    const c = createConnection()
    const forever = new Promise<string>(() => {})
    expect(await c.whileUp(Promise.resolve('done'), 1000)).toBe('done')
    await expect(c.whileUp(Promise.reject(new Error('refused')), 1000)).rejects.toThrow('refused')
    const cut = c.whileUp(forever, 1000)
    c.reached() // no news
    c.lost()
    expect(await cut).toBeUndefined()
    expect(await c.whileUp(forever, 1000)).toBeUndefined() // known to be gone
    c.reached()
    const slow = c.whileUp(forever, 1000)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await slow).toBeUndefined()
    expect(await c.whileUp(Promise.resolve('done'), 1000)).toBe('done')
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('a download while the server is out of reach', () => {
  const forever = new Promise<string>(() => {})
  /** What has become of it so far. */
  const follow = (work: Promise<string>) => {
    const end = { is: 'waiting' }
    work.then((v) => { end.is = v }, (e) => { end.is = e.isNetwork ? 'no connection' : e.message })
    return end
  }
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

  it('gives what the work gives, and nothing is left behind', async () => {
    const c = createConnection()
    c.lost()
    expect(await whileReachable(c, Promise.resolve('rows'))).toBe('rows')
    await expect(whileReachable(c, Promise.reject(new Error('refused')))).rejects.toThrow('refused')
    c.reached()
    c.lost()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('is given up after 3 seconds when that was known from the start', async () => {
    const c = createConnection()
    c.lost()
    const end = follow(whileReachable(c, forever))
    await pass(2_999)
    expect(end.is).toBe('waiting')
    await pass(1)
    expect(end.is).toBe('no connection')
  })
  it('after 10 when the connection goes meanwhile, and never while it is there or comes back in time', async () => {
    const c = createConnection()
    const end = follow(whileReachable(c, forever))
    await pass(600_000)
    c.lost()
    await pass(9_999)
    c.reached()
    await pass(600_000)
    expect(end.is).toBe('waiting')
    c.lost()
    await pass(9_999)
    expect(end.is).toBe('waiting')
    await pass(1)
    expect(end.is).toBe('no connection')
  })
  it('known to be gone, but it comes back in time', async () => {
    const c = createConnection()
    c.lost()
    const end = follow(whileReachable(c, forever))
    await pass(2_000)
    c.reached()
    await pass(600_000)
    expect(end.is).toBe('waiting')
  })
})

describe('a download that was overtaken by a change', () => {
  it('gets what was confirmed since it was asked for, in that order; one that began later does not', async () => {
    const d = createDownloads()
    const finish: ((rows: any[]) => void)[] = []
    const list = d.watched(() => new Promise((r) => finish.push(r)))
    const add = (id: string) => (rows: any[]) => [...rows.filter((r) => r.id !== id), { id, by: 'here' }]
    d.confirmed('tasks', add('too early'))
    const first = list('tasks')
    d.confirmed('tasks', add('a'))
    const second = list('tasks')
    const other = list('notes')
    d.confirmed('tasks', (rows) => rows.map((r) => ({ ...r, last: true })))
    finish.forEach((f) => f([{ id: 'x' }]))
    expect(await first).toEqual([{ id: 'x', last: true }, { id: 'a', by: 'here', last: true }])
    expect(await second).toEqual([{ id: 'x', last: true }])
    expect(await other).toEqual([{ id: 'x' }])
  })
  it('one that failed leaves nothing for the next', async () => {
    const d = createDownloads()
    const answers = [Promise.reject(new Error('offline')), Promise.resolve([{ id: 'x' }])]
    const list = d.watched(() => answers.shift()!)
    const failed = list('tasks')
    d.confirmed('tasks', () => [])
    await expect(failed).rejects.toThrow('offline')
    expect(await list('tasks')).toEqual([{ id: 'x' }])
  })
})

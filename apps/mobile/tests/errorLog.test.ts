import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createErrorHandler, createErrorLog, isLostConnection, type ErrorLog, type ErrorReport } from '../src/lib/errorLog'

const boom = (name: string) => Object.assign(new Error(name), { stack: `Error: ${name}\n    at ${name} (index.js:1:1)` })
let disk: Map<string, string>
const storage = {
  getItem: async (k: string) => disk.get(k) ?? null,
  setItem: async (k: string, v: string) => { disk.set(k, v) },
  removeItem: async (k: string) => { disk.delete(k) },
}
const kept = (): ErrorReport[] => JSON.parse(disk.get('lifetrack:errors') ?? '[]')
beforeEach(() => { disk = new Map() })

describe('the error log on the phone', () => {
  it('writes an error down at once, with the page it happened on, and sends it when someone is signed in', async () => {
    const log = createErrorLog(storage)
    log.at('(app)/module/notes')
    await log.report(boom('a'))!.written
    expect(kept()).toMatchObject([{ category: 'frontend', message: 'a', route: '(app)/module/notes' }])
    const send = vi.fn(async () => true)
    await log.sendWith(send)
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ message: 'a' }))
    expect(disk.size).toBe(0)
    log.report(boom('b'), '(app)/module/jobs') // from now on it goes at once
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ message: 'b', route: '(app)/module/jobs' })))
    await vi.waitFor(() => expect(disk.size).toBe(0))
  })
  it('an error from before the app ended is sent by the next start', async () => {
    await createErrorLog(storage).report(boom('the end'))!.written
    const send = vi.fn(async () => true)
    await createErrorLog(storage).sendWith(send)
    expect(send).toHaveBeenCalledTimes(1)
    expect(disk.size).toBe(0)
  })
  it('keeps what could not be sent, and only that', async () => {
    const log = createErrorLog(storage)
    for (const name of ['a', 'b', 'c']) log.report(boom(name))
    await log.sendWith(async (r) => r.message !== 'b')
    expect(kept().map((r) => r.message)).toEqual(['b'])
    await log.sendWith(null) // signed out
    await log.report(boom('d'))!.written
    expect(kept().map((r) => r.message)).toEqual(['b', 'd'])
  })
  it('keeps nothing of somebody who signed out, also when a report was just being sent', async () => {
    const log = createErrorLog(storage)
    let answer = (_sent: boolean) => {}
    const send = vi.fn(() => new Promise<boolean>((r) => { answer = r }))
    for (const name of ['a', 'b']) await log.report(boom(name))!.written
    void log.sendWith(send)
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    const wiped = log.wipe()
    answer(false)
    await wiped
    expect([send.mock.calls.length, disk.size]).toEqual([1, 0])
    await log.report(boom('c'))!.written // and what comes later is kept as before
    expect(kept().map((r) => r.message)).toEqual(['c'])
  })
  it('tells one error once, and at most ten different ones', async () => {
    const log = createErrorLog(storage)
    expect(log.report(boom('same'))).not.toBeNull()
    expect(log.report(boom('same'))).toBeNull()
    expect(log.report(null)).toBeNull()
    for (let i = 0; i < 20; i++) log.report(boom(`n${i}`))
    await log.sendWith(null) // once everything before it is done
    expect(kept()).toHaveLength(10)
  })
  it('a storage that is full or broken stops nobody', async () => {
    disk.set('lifetrack:errors', '{not json')
    const log = createErrorLog(storage)
    await log.report(boom('a'))!.written
    expect(kept().map((r) => r.message)).toEqual(['a'])
    const broken = createErrorLog({ ...storage, setItem: async () => { throw new Error('full') } })
    await expect(broken.report(boom('b'))!.written).resolves.toBeUndefined()
  })
})

describe('an error that nothing caught', () => {
  const tell = vi.fn()
  const end = vi.fn()
  let shown = true
  const handler = (log: ErrorLog = createErrorLog(storage)) => createErrorHandler({ log, isShown: () => shown, tell, end })
  beforeEach(() => { shown = true; tell.mockReset(); end.mockReset() })

  it('does not end the app: it is told, once, and written down', async () => {
    const handle = handler()
    handle(boom('tap'), true)
    handle(boom('tap'), true)
    expect(tell).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(kept().map((r) => r.message)).toEqual(['tap']))
    expect(end).not.toHaveBeenCalled()
  })
  it('one that is not fatal goes to Android\'s log as before', () => {
    const e = boom('small')
    handler()(e, false)
    expect(end).toHaveBeenCalledWith(e, false)
    expect(tell).not.toHaveBeenCalled()
  })
  it('before the first page is there it ends the app, once it has been written down', async () => {
    shown = false
    const e = boom('start')
    end.mockImplementation(() => expect(kept().map((r) => r.message)).toEqual(['start']))
    handler()(e, true)
    expect(end).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(end).toHaveBeenCalledWith(e, true))
    expect(tell).not.toHaveBeenCalled()
  })
  it('waits no longer than a second for that', async () => {
    vi.useFakeTimers()
    shown = false
    handler(createErrorLog({ ...storage, setItem: () => new Promise(() => {}) }))(boom('start'), true)
    await vi.advanceTimersByTimeAsync(900)
    expect(end).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(end).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})

it('no answer from the server is no error of the app', () => {
  for (const e of [new TypeError('Network request failed'), new Error('Aborted'), 'timeout', new Error('The request timed out')]) expect(isLostConnection(e)).toBe(true)
  for (const e of [new TypeError('undefined is not a function'), null, undefined]) expect(isLostConnection(e)).toBe(false)
})

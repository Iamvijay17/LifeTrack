import net from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { deliverOne, eventMessage, runDispatch } from '../../../supabase/functions/webhook-dispatch/logic.js'
import { pinnedPost } from '../../../supabase/functions/webhook-dispatch/pinnedPost.js'
import { verifyWebhook } from '../src/platformApi.js'

const delivery = (over = {}) => ({ id: 'd-1111', event_type: 'task.created', payload: { type: 'task.created', created_at: '2026-11-24T00:00:00Z', data: { task: { id: 't1', title: 'Hi' } } }, attempts: 0, created_at: '', url: 'https://hooks.example.com/in', timeout_ms: 2000, max_attempts: 3, secret: 'whsec_x', endpoint_id: 'e1', ...over })
const mkStore = (batch = []) => {
  const done = []
  return { done, claim: vi.fn(async () => batch), complete: vi.fn(async (r) => { done.push(r) }), lastJobRun: vi.fn(async () => new Date().toISOString()), recordJob: vi.fn(async () => {}), purge: vi.fn(async () => ({ a: 1, b: 2 })) }
}
const okPost = (status = 200) => vi.fn(async () => ({ status }))
const publicDns = async () => ['93.184.216.34']
const base = (store, post = okPost(), extra = {}) => ({ store, post, resolve: publicDns, now: () => 1_700_000_000_000, random: () => 0.5, ...extra })

describe('one delivery', () => {
  it('sends a signed POST that a receiver can verify, with the delivery id and a fresh timestamp', async () => {
    const store = mkStore()
    const post = okPost()
    const r = await deliverOne(delivery(), base(store, post))
    expect(r.ok).toBe(true)
    const [url, init] = post.mock.calls[0]
    expect(url).toBe('https://hooks.example.com/in')
    expect(init.addresses).toEqual(['93.184.216.34'])
    expect(init.headers).toMatchObject({ 'X-LifeTrack-Delivery': 'd-1111', 'X-LifeTrack-Event': 'task.created', 'X-LifeTrack-Timestamp': '1700000000' })
    expect(JSON.parse(init.body)).toMatchObject({ id: 'd-1111', type: 'task.created', data: { task: { title: 'Hi' } } })
    expect(await verifyWebhook({ secret: 'whsec_x', signature: init.headers['X-LifeTrack-Signature'], timestamp: init.headers['X-LifeTrack-Timestamp'], body: init.body, now: 1_700_000_001_000 })).toEqual({ ok: true })
    expect(store.done[0]).toMatchObject({ id: 'd-1111', ok: true, status: 200, dead: false, next: null })
  })
  it('sends a Discord webhook a readable message it accepts, without letting the text ping anyone', async () => {
    const post = okPost(204)
    const url = 'https://discord.com/api/webhooks/123456/abc-DEF_token'
    const r = await deliverOne(delivery({ url, payload: { type: 'task.completed', data: { task: { title: '@everyone pay rent' } } } }), base(mkStore(), post))
    expect(r.ok).toBe(true)
    const [, init] = post.mock.calls[0]
    expect(JSON.parse(init.body)).toEqual({ content: 'LifeTrack: Task completed — @everyone pay rent', allowed_mentions: { parse: [] } })
    expect(await verifyWebhook({ secret: 'whsec_x', signature: init.headers['X-LifeTrack-Signature'], timestamp: init.headers['X-LifeTrack-Timestamp'], body: init.body, now: 1_700_000_001_000 })).toEqual({ ok: true })
  })
  it('keeps the event as it is for any other address, including Discord\'s Slack-shaped one', async () => {
    const post = okPost()
    for (const url of ['https://discord.com/api/webhooks/123456/token/slack', 'https://notdiscord.com/api/webhooks/123456/token'])
      await deliverOne(delivery({ url }), base(mkStore(), post))
    for (const [, init] of post.mock.calls) expect(JSON.parse(init.body)).toMatchObject({ id: 'd-1111', type: 'task.created' })
  })
  it('words each kind of event', () => {
    expect(eventMessage({ type: 'expense.created', data: { transaction: { amount_paise: 125000, category: 'Food', note: 'Lunch' } } })).toBe('LifeTrack: Expense added — ₹1,250 · Food · Lunch')
    expect(eventMessage({ type: 'study.session.completed', data: { study_session: { duration_seconds: 1500 } } })).toBe('LifeTrack: Study session completed — 25 min')
    expect(eventMessage({ type: 'habit.completed', data: { habit_log: { log_date: '2027-01-02', note: '' } } })).toBe('LifeTrack: Habit completed — 2027-01-02')
    expect(eventMessage({ type: 'webhook.test', data: { message: 'This is a test event from LifeTrack.' } })).toBe('LifeTrack: Test — This is a test event from LifeTrack.')
  })
  it('schedules a retry with backoff after a failure, and dead-letters after the last attempt', async () => {
    const store = mkStore()
    await deliverOne(delivery(), base(store, okPost(500)))
    expect(store.done[0]).toMatchObject({ ok: false, status: 500, error: 'HTTP 500', dead: false })
    expect(Date.parse(store.done[0].next) - 1_700_000_000_000).toBe(30_000) // first retry after 30 s (jitter 0.5 = no change)
    await deliverOne(delivery({ attempts: 1 }), base(store, okPost(500)))
    expect(Date.parse(store.done[1].next) - 1_700_000_000_000).toBe(60_000)
    await deliverOne(delivery({ attempts: 2 }), base(store, okPost(503))) // third of max 3
    expect(store.done[2]).toMatchObject({ ok: false, dead: true, next: null })
  })
  it('treats timeouts, network errors, DNS failures and redirects as failures (redirects are never followed)', async () => {
    const store = mkStore()
    const abort = vi.fn(async (_u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' })))))
    await deliverOne(delivery({ timeout_ms: 20 }), { ...base(store, abort), now: Date.now })
    expect(store.done[0].error).toBe('timeout')
    await deliverOne(delivery(), base(store, vi.fn(async () => { throw new Error('ECONNRESET') })))
    expect(store.done[1].error).toBe('network_error')
    await deliverOne(delivery(), { ...base(store), resolve: async () => { throw new Error('ENOTFOUND') } })
    expect(store.done[2].error).toBe('dns_failed')
    const redirect = okPost(302)
    await deliverOne(delivery(), base(store, redirect))
    expect(store.done[3]).toMatchObject({ ok: false, error: 'redirect_not_followed' })
    expect(redirect).toHaveBeenCalledTimes(1)
  })
  it('stops for good on 410 Gone', async () => {
    const store = mkStore()
    await deliverOne(delivery(), base(store, okPost(410)))
    expect(store.done[0]).toMatchObject({ dead: true, next: null })
  })
  it('blocks internal targets before connecting: bad URLs, and names that resolve to private addresses', async () => {
    const store = mkStore()
    const post = okPost()
    await deliverOne(delivery({ url: 'https://127.0.0.1/x' }), base(store, post))
    await deliverOne(delivery({ url: 'http://example.com/x' }), base(store, post))
    await deliverOne(delivery(), { ...base(store, post), resolve: async () => ['93.184.216.34', '169.254.169.254'] })
    await deliverOne(delivery(), { ...base(store, post), resolve: async () => ['10.0.0.8'] })
    await deliverOne(delivery(), { ...base(store, post), resolve: async () => ['::1'] })
    expect(post).not.toHaveBeenCalled()
    expect(store.done.map((d) => d.error)).toEqual(Array(5).fill('blocked_address'))
    expect(store.done.every((d) => d.dead)).toBe(true)
  })
  it('does not send plain http unless development mode allows it', async () => {
    const post = okPost()
    const s1 = mkStore()
    await deliverOne(delivery({ url: 'http://dev.example.com/h' }), base(s1, post))
    expect(post).not.toHaveBeenCalled()
    const s2 = mkStore()
    await deliverOne(delivery({ url: 'http://dev.example.com/h' }), { ...base(s2, post), allowHttp: true })
    expect(post).toHaveBeenCalledTimes(1)
  })
})

describe('a run', () => {
  it('delivers a batch, counts outcomes, records the job and purges at most once a day', async () => {
    const store = mkStore([delivery({ id: 'a' }), delivery({ id: 'b' }), delivery({ id: 'c' })])
    let n = 0
    const post = vi.fn(async () => ({ status: ++n === 2 ? 500 : 200 }))
    store.lastJobRun = vi.fn(async () => null)
    const r = await runDispatch({}, { ...base(store, post), env: {} })
    expect(r).toMatchObject({ claimed: 3, delivered: 2, failed: 1, dead: 0 })
    expect(store.purge).toHaveBeenCalledTimes(1)
    expect(store.purge.mock.calls[0][0]).toMatchObject({ p_audit_days: 730, p_request_days: 30 })
    expect(store.recordJob).toHaveBeenCalledWith('webhook-dispatch', 'ok', expect.any(Number), expect.stringContaining('delivered 2'), '')
    store.lastJobRun = vi.fn(async () => new Date(1_700_000_000_000 - 3600_000).toISOString())
    await runDispatch({}, { ...base(store), env: {} })
    expect(store.purge).toHaveBeenCalledTimes(1)
  })
  it('a per-user flush neither purges nor records a job, and passes the user to the claim', async () => {
    const store = mkStore([delivery()])
    await runDispatch({ userId: 'u1' }, { ...base(store), env: {} })
    expect(store.claim).toHaveBeenCalledWith(25, 'u1')
    expect(store.purge).not.toHaveBeenCalled()
    expect(store.recordJob).not.toHaveBeenCalled()
  })
  it('reports a failed run to System Health and rethrows', async () => {
    const store = mkStore()
    store.claim = vi.fn(async () => { throw new Error('db down') })
    await expect(runDispatch({}, { ...base(store), env: {} })).rejects.toThrow('db down')
    expect(store.recordJob).toHaveBeenCalledWith('webhook-dispatch', 'error', expect.any(Number), '', 'db down')
  })
  it('honours retention settings and 0 = keep audit history forever', async () => {
    const store = mkStore()
    store.lastJobRun = async () => null
    await runDispatch({}, { ...base(store), env: { RETAIN_AUDIT_DAYS: '0', RETAIN_API_LOG_DAYS: '7' } })
    expect(store.purge.mock.calls[0][0]).toMatchObject({ p_audit_days: 0, p_request_days: 7 })
  })
})

// ------------------------------------------------------------------------------------------------------------------ the connection itself, on real sockets
const PUBLIC_IP = '93.184.216.34'
/** A Node socket with the shape pinnedPost expects (Deno.Conn). */
const wrap = (socket) => {
  const chunks = socket[Symbol.asyncIterator]()
  let rest = null
  return {
    read: async (buf) => {
      if (!rest?.length) {
        const next = await chunks.next()
        if (next.done) return null
        rest = next.value
      }
      const n = Math.min(buf.length, rest.length)
      buf.set(rest.subarray(0, n))
      rest = rest.subarray(n)
      return n
    },
    write: (bytes) => new Promise((ok, no) => socket.write(bytes, (e) => (e ? no(e) : ok(bytes.length)))),
    close: () => socket.destroy(),
  }
}
/** A server on loopback that records each request and answers with `reply` ('' = never answers). */
const listen = async (reply) => {
  const seen = []
  const open = new Set()
  const server = net.createServer((s) => {
    open.add(s)
    let text = ''
    s.on('error', () => {})
    s.on('data', (d) => {
      text += d
      const end = text.indexOf('\r\n\r\n')
      const length = Number(/content-length: (\d+)/i.exec(text)?.[1])
      if (end < 0 || Buffer.byteLength(text.slice(end + 4)) < length) return
      seen.push({ head: text.slice(0, end), body: text.slice(end + 4) })
      if (reply) s.end(reply)
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { seen, port: server.address().port, stop: () => { open.forEach((s) => s.destroy()); server.close() } }
}

describe('the connection goes to the address that was checked', () => {
  let receiver, internal
  beforeAll(async () => {
    receiver = await listen('HTTP/1.1 204 No Content\r\n\r\n') // stands in for the public address
    internal = await listen('HTTP/1.1 200 OK\r\n\r\n')
  })
  afterAll(() => { receiver.stop(); internal.stop() })

  /** Like the operating system: an IP is connected to as it is, a NAME is looked up first. */
  const network = (resolve) => {
    const dialled = []
    const tls = []
    return {
      dialled,
      tls,
      connect: async ({ hostname }) => {
        const ip = net.isIP(hostname) ? hostname : (await resolve(hostname))[0]
        dialled.push(ip)
        const socket = net.connect((ip === PUBLIC_IP ? receiver : internal).port, '127.0.0.1')
        await new Promise((ok, no) => socket.once('connect', ok).once('error', no))
        return wrap(socket)
      },
      startTls: async (conn, o) => { tls.push(o); return conn }, // the handshake is the runtime's job; what matters is the name it is told to verify
    }
  }

  it('DNS rebinding: a name that turns internal after the check still gets the checked address', async () => {
    let lookups = 0
    const resolve = async () => (lookups++ === 0 ? [PUBLIC_IP] : ['127.0.0.1'])
    const sockets = network(resolve)
    const store = mkStore()
    const r = await deliverOne(delivery(), { store, resolve, post: (u, i) => pinnedPost(u, i, sockets) })
    expect(r).toMatchObject({ ok: true, status: 204 })
    expect(sockets.dialled).toEqual([PUBLIC_IP])
    expect(lookups).toBe(1)
    expect(internal.seen).toHaveLength(0)
    expect(sockets.tls).toEqual([{ hostname: 'hooks.example.com' }])
    const [{ head, body }] = receiver.seen
    expect(head).toMatch(/^POST \/in HTTP\/1\.1\r\nHost: hooks\.example\.com\r\n/)
    expect(JSON.parse(body)).toMatchObject({ id: 'd-1111', type: 'task.created' })
  })

  /** A fake connection that answers with the given pieces. */
  const answering = (...pieces) => ({
    connect: async () => {
      const left = [...pieces]
      return { write: async (b) => b.length, read: async (buf) => { const p = new TextEncoder().encode(left.shift() ?? ''); buf.set(p); return p.length || null }, close: () => {} }
    },
    startTls: async (c) => c,
  })
  const send = (sockets, addresses = [PUBLIC_IP], extra = {}) => pinnedPost('https://hooks.example.com:8443/in?a=1', { addresses, headers: {}, body: '{}', ...extra }, sockets)

  it('reads the status across pieces, skips interim answers and refuses what is not HTTP', async () => {
    expect(await send(answering('HTTP/1.', '1 100 Continue\r\n\r\nHTTP/1.1 3', '02 Found\r\nLocation: http://127.0.0.1/\r\n\r\n'))).toEqual({ status: 302 })
    await expect(send(answering('SSH-2.0-OpenSSH\r\n'))).rejects.toThrow(/not an HTTP/)
    await expect(send(answering('HTTP/1.1 2'))).rejects.toThrow(/closed/)
    await expect(send(answering(), [PUBLIC_IP], { headers: { 'X-A': 'a\r\nX-B: b' } })).rejects.toThrow(/invalid header/)
  })
  it('tries the next checked address when one does not connect', async () => {
    const ok = answering('HTTP/1.1 200 OK\r\n\r\n')
    const connect = vi.fn(async (o) => { if (o.hostname === '2606:4700::1') throw new Error('unreachable'); return ok.connect(o) })
    expect(await send({ ...ok, connect }, ['2606:4700::1', PUBLIC_IP])).toEqual({ status: 200 })
    expect(connect.mock.calls.map(([o]) => o)).toEqual([{ hostname: '2606:4700::1', port: 8443 }, { hostname: PUBLIC_IP, port: 8443 }])
  })
  it('gives up on a receiver that never answers', async () => {
    const silent = await listen('')
    const store = mkStore()
    const connect = async () => {
      const socket = net.connect(silent.port, '127.0.0.1')
      await new Promise((ok) => socket.once('connect', ok))
      return wrap(socket)
    }
    await deliverOne(delivery({ timeout_ms: 50 }), { store, resolve: publicDns, post: (u, i) => pinnedPost(u, i, { connect, startTls: async (c) => c }) })
    expect(store.done[0]).toMatchObject({ ok: false, error: 'timeout' })
    silent.stop()
  })
})

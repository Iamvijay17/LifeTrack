import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '@supabase/supabase-js'
import { createSupabaseAuth, createSupabaseClient, setUserId } from '@lifetrack/data'
import { createChunkedStorage } from '../src/lib/chunkedStorage'
import { createStoredSession, watchSignIn } from '../src/lib/storedSession'

// Who is signed in when the app is opened, with the real sign-in library over the phone's own way of storing. After an hour a sign-in has run out: without a
// connection the library then takes 25 seconds to say that nobody is signed in, and nothing in the app may believe that.

const HOUR = 3600
const b64 = (o: object) => btoa(JSON.stringify(o)).replaceAll('=', '')
const secs = () => Math.floor(Date.now() / 1000)
/** `name` doubles as the signature, so its length has to suit base64. */
const signIn = (exp: number, name: string) => ({ access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: 'me', exp })}.${name}`, refresh_token: name, token_type: 'bearer', expires_in: HOUR, expires_at: exp, user: { id: 'me', email: 'a@b.c' } })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** The app being opened on a phone that keeps `entries`. */
function open(entries: Map<string, string>, net: { online: boolean; rejected?: boolean; asked: string[]; last?: string; then?: () => Promise<Response> }) {
  const storage = createChunkedStorage({ getItemAsync: async (k) => entries.get(k) ?? null, setItemAsync: async (k, v) => void entries.set(k, v), deleteItemAsync: async (k) => void entries.delete(k) })
  const client = createSupabaseClient({
    url: 'https://abc.supabase.co', anonKey: 'PUBLIC', auth: { storage, detectSessionInUrl: false, flowType: 'pkce' },
    global: {
      fetch: async (url: any) => {
        const path = new URL(String(url)).pathname
        net.asked.push(path)
        if (!net.online) throw new TypeError('Network request failed')
        if (net.then && net.asked.includes(net.last!) && path !== net.last) return net.then()
        if (path === '/auth/v1/token') return net.rejected ? json({ code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' }, 400) : json(signIn(secs() + HOUR, 'RENEWED'))
        if (path === '/auth/v1/user') return json(signIn(0, '').user)
        if (path === '/auth/v1/logout') return new Response(null, { status: 204 })
        return json([])
      },
    },
  })
  const stored = createStoredSession(client, storage)
  const auth = createSupabaseAuth(client)
  const news: string[] = []
  const stop = watchSignIn({ stored: stored.read, getSession: auth.getSession, onChange: auth.onChange }, (s, signedOut) => {
    news.push(s ? `${s.user.id} ${s.refresh_token}` : signedOut ? 'signed out' : 'not known')
    setUserId(s?.user.id ?? null)
  })
  return { client, stored, auth, news, stop, close: () => { stop(); client.auth.stopAutoRefresh() } }
}
/** A phone on which somebody signed in `ago` seconds ago, with the library's own way of keeping that. */
async function signedIn(ago: number) {
  const entries = new Map<string, string>()
  const net: Parameters<typeof open>[1] = { online: true, asked: [] }
  const app = open(entries, net)
  await vi.advanceTimersByTimeAsync(10)
  const { access_token, refresh_token } = signIn(secs() + HOUR, 'OLD')
  await app.client.auth.setSession({ access_token, refresh_token })
  app.close()
  net.asked = []
  vi.setSystemTime(Date.now() + ago * 1000)
  return { entries, net }
}
const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); setUserId(null) })

describe('who is signed in when the app is opened', () => {
  it('without a connection, long after signing in: the person is known at once and stays signed in', async () => {
    const { entries, net } = await signedIn(5 * HOUR)
    net.online = false
    const app = open(entries, net)
    await pass(0.1)
    expect(app.news).toEqual(['me OLD'])
    await pass(120)
    expect(app.news).toEqual(['me OLD'])
    expect(await app.stored.read()).toMatchObject({ refresh_token: 'OLD', user: { id: 'me' } })
    net.online = true
    await pass(120)
    expect(app.news).toEqual(['me OLD', 'me RENEWED'])
    app.close()
  })
  it('a sign-in that the server no longer accepts ends with the first answer', async () => {
    const { entries, net } = await signedIn(5 * HOUR)
    net.rejected = true
    const app = open(entries, net)
    await pass(1)
    expect(app.news).toEqual(['me OLD', 'signed out'])
    expect(await app.stored.read()).toBeNull()
    app.close()
  })
  it('nobody: that is certain, with or without a connection', async () => {
    for (const online of [true, false]) {
      const app = open(new Map(), { online, asked: [] })
      await pass(1)
      expect(app.news).toEqual(['signed out'])
      app.close()
    }
  })
  it('signing in and out while the app is open', async () => {
    const app = open(new Map(), { online: true, asked: [] })
    await pass(1)
    const { access_token, refresh_token } = signIn(secs() + HOUR, 'NEXT')
    await app.client.auth.setSession({ access_token, refresh_token })
    await app.auth.signOut()
    expect(app.news).toEqual(['signed out', 'me NEXT', 'signed out'])
    app.close()
  })
})

describe('the order of the news', () => {
  const session = (name: string) => ({ ...signIn(1, name) }) as unknown as Session
  function source() {
    let cb: (event: string, s: Session | null) => void = () => {}
    let answer: (s: Session | null) => void = () => {}
    let fail: (e: Error) => void = () => {}
    let read: (s: Session | null) => void = () => {}
    const off = vi.fn()
    const news: [string | undefined, boolean][] = []
    const stop = watchSignIn({
      stored: () => new Promise((r) => { read = r }), getSession: () => new Promise((r, j) => { answer = r; fail = j }), onChange: (f) => { cb = f; return off },
    }, (s, signedOut) => news.push([s?.refresh_token, signedOut]))
    return { news, stop, off, event: (e: string, s: Session | null) => cb(e, s), read: async (s: Session | null) => { read(s); await pass(0) }, answer: async (s: Session | null) => { answer(s); await pass(0) }, fail: async () => { fail(new Error('Network request failed')); await pass(0) } }
  }
  it('what the library says is newer than what was kept', async () => {
    const s = source()
    s.event('TOKEN_REFRESHED', session('NEW'))
    await s.read(session('OLD'))
    expect(s.news).toEqual([['NEW', false]])
  })
  it('also when it comes while the library is still being asked', async () => {
    const s = source()
    await s.read(null)
    s.event('SIGNED_IN', session('NEW'))
    await s.answer(null)
    expect(s.news).toEqual([['NEW', false]])
  })
  it('nothing kept and no answer: nobody is known, which is not the same as signed out', async () => {
    const s = source()
    await s.read(null)
    await s.fail()
    expect(s.news).toEqual([[undefined, false]])
  })
  it('nothing is told after stopping', async () => {
    const s = source()
    s.stop()
    await s.read(session('OLD'))
    expect(s.news).toEqual([])
    expect(s.off).toHaveBeenCalledTimes(1)
  })
})

describe('the sign-in on this phone', () => {
  it('is nothing when it is damaged or not complete', async () => {
    const whole = { access_token: 'A', refresh_token: 'R', user: { id: 'me' } }
    const read = (text: string | null | Error) => createStoredSession({ auth: { storageKey: 'here' } } as any, {
      getItem: async (key) => { if (text instanceof Error) throw text; return key === 'here' ? text : null }, removeItem: async () => {},
    }).read()
    expect(await read(JSON.stringify(whole))).toEqual(whole)
    const parts = [{ access_token: undefined }, { refresh_token: undefined }, { user: undefined }, { user: {} }].map((o) => JSON.stringify({ ...whole, ...o }))
    for (const text of [null, '', '{', 'null', '7', '{}', ...parts, new Error('the key store does not answer')]) expect(await read(text), String(text)).toBeNull()
  })
  it('signing out without a connection: once it is removed, the library says so at once, without asking anybody', async () => {
    const { entries, net } = await signedIn(5 * HOUR)
    net.online = false
    const app = open(entries, net)
    await pass(60) // the first attempts to renew it are over
    await app.stored.remove()
    net.asked = []
    let done = false
    void app.auth.signOut().then(() => { done = true })
    await pass(0)
    expect(done).toBe(true)
    expect(app.news).toEqual(['me OLD', 'signed out'])
    expect(net.asked).toEqual([])
    expect(entries.size).toBe(0)
    app.close()
  })
  it('the same while the library is trying to renew it: a renewal that arrives afterwards does not sign in again', async () => {
    const { entries, net } = await signedIn(5 * HOUR)
    net.online = false
    const app = open(entries, net)
    await pass(1)
    await app.stored.remove()
    void app.auth.signOut()
    net.online = true
    await pass(120)
    expect(app.news.at(-1)).toBe('signed out')
    expect(await app.stored.read()).toBeNull()
    app.close()
  })
  it.each([
    ['breaks off', async () => { throw new TypeError('Network request failed') }],
    ['goes quiet', () => new Promise<Response>(() => {})],
  ])('deleting the account takes it off the phone, also when the connection %s right after that', async (_, then) => {
    const { entries, net } = await signedIn(60)
    const app = open(entries, net)
    await pass(1)
    Object.assign(net, { last: '/rest/v1/rpc/delete_my_account', then })
    void app.auth.deleteAccount()
    await pass(1)
    expect(net.asked).toContain('/rest/v1/rpc/delete_my_account')
    expect(app.news.at(-1)).toBe('signed out')
    expect(entries.size).toBe(0)
    app.close()
  })
  it('after a failed renewal the library waits a minute; "renew again" ends that', async () => {
    const { entries, net } = await signedIn(5 * HOUR)
    net.online = false
    const app = open(entries, net)
    app.client.auth.stopAutoRefresh()
    await pass(40)
    net.online = true
    net.asked = []
    await expect(app.auth.getSession()).rejects.toMatchObject({ isNetwork: true })
    expect(net.asked).toEqual([])
    app.stored.renewAgain()
    expect(await app.auth.getSession()).toMatchObject({ refresh_token: 'RENEWED' })
    expect(app.news).toEqual(['me OLD', 'me RENEWED'])
    app.close()
  })
})

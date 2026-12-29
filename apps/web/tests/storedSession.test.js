import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSupabaseAuth, createSupabaseClient } from '@lifetrack/data'
import { createStoredSession } from '@/services/storedSession'

// With the real sign-in library: it must go on keeping the sign-in where, and as, storedSession.js reads it.
const HOUR = 3600
const b64 = (o) => btoa(JSON.stringify(o)).replaceAll('=', '')
const secs = () => Math.floor(Date.now() / 1000)
const signIn = (exp, name) => ({
  access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: 'me', exp })}.${name}`,
  refresh_token: name,
  token_type: 'bearer',
  expires_in: HOUR,
  expires_at: exp,
  user: { id: 'me', email: 'a@b.c' },
})
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
const pass = (seconds) => vi.advanceTimersByTimeAsync(seconds * 1000)
const clients = []
function open(net) {
  const client = createSupabaseClient({
    url: 'https://abc.supabase.co',
    anonKey: 'PUBLIC',
    auth: { detectSessionInUrl: false, flowType: 'pkce' },
    global: {
      fetch: async (url) => {
        if (!net.online) throw new TypeError('Failed to fetch')
        const path = new URL(String(url)).pathname
        net.asked.push(path)
        return path === '/auth/v1/token' ? json(signIn(secs() + HOUR, 'RENEWED')) : json(signIn(0, '').user)
      },
    },
  })
  clients.push(client)
  const news = []
  createSupabaseAuth(client).onChange((event, s) => news.push(`${event} ${s?.user.id ?? 'nobody'}`))
  return { client, news, stored: createStoredSession(client.auth) }
}
/** Signed in five hours ago; the page is opened now, without a connection. */
async function later() {
  const net = { online: true, asked: [] }
  const first = open(net)
  await pass(0.1)
  const { access_token, refresh_token } = signIn(secs() + HOUR, 'OLD')
  await first.client.auth.setSession({ access_token, refresh_token })
  first.client.auth.stopAutoRefresh()
  vi.setSystemTime(Date.now() + 5 * HOUR * 1000)
  net.online = false
  return { net, ...open(net) }
}

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
})
afterEach(() => {
  clients.splice(0).forEach((c) => c.auth.stopAutoRefresh())
  vi.useRealTimers()
})

it('a sign-in that has run out is read at once, and stays while it cannot be renewed', async () => {
  const { stored, client } = await later()
  expect(stored.read()).toMatchObject({ refresh_token: 'OLD', user: { id: 'me' } })
  const asked = client.auth.getSession()
  await pass(60)
  expect((await asked).data.session).toBeNull() // the reason this file exists
  expect(stored.read()).toMatchObject({ user: { id: 'me' } })
})
it('it is renewed as soon as the connection is back, not a minute after the last failure', async () => {
  const { stored, client, net } = await later()
  const asked = client.auth.getSession()
  await pass(40)
  await asked
  client.auth.stopAutoRefresh()
  net.online = true
  stored.renewAgain()
  expect((await client.auth.getSession()).data.session.refresh_token).toBe('RENEWED')
})
it('signing out without a connection works at once', async () => {
  const { stored, client, news } = await later()
  stored.remove()
  const out = createSupabaseAuth(client).signOut()
  await pass(30)
  await out
  expect(news).toContain('SIGNED_OUT nobody')
  expect(stored.read()).toBeNull()
})
it('nothing, or something else, is nobody', () => {
  const { stored, client } = open({ online: false, asked: [] })
  expect(stored.read()).toBeNull()
  for (const junk of ['{', 'null', '{"access_token":"a"}']) {
    localStorage.setItem(client.auth.storageKey, junk)
    expect(stored.read()).toBeNull()
  }
})

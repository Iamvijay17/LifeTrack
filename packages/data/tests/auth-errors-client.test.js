import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSupabaseAuth } from '../src/auth'
import { createSupabaseClient, hasCredentials } from '../src/client'
import { AppError, toAppError } from '../src/errors'
import { createSupabaseAdapter } from '../src/supabaseAdapter'
import { setUserId } from '../src/session'
import { classifyError } from '@lifetrack/core/offlineSync'

const ok = { error: null }
const mkClient = (over = {}) => {
  const unsub = vi.fn()
  const auth = {
    getSession: vi.fn(async () => ({ data: { session: { user: { id: 'u' } } }, error: null })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: unsub } } })),
    signUp: vi.fn(async () => ({ data: { session: null }, error: null })),
    signInWithPassword: vi.fn(async () => ok),
    signOut: vi.fn(async () => ok),
    resetPasswordForEmail: vi.fn(async () => ok),
    updateUser: vi.fn(async () => ok),
    ...over.auth,
  }
  return { auth, rpc: vi.fn(async () => ok), unsub, ...over.top }
}

describe('createSupabaseAuth', () => {
  it('getSession returns the session or throws a friendly error', async () => {
    expect((await createSupabaseAuth(mkClient()).getSession()).user.id).toBe('u')
    const bad = mkClient({ auth: { getSession: async () => ({ data: { session: null }, error: { message: 'Failed to fetch' } }) } })
    await expect(createSupabaseAuth(bad).getSession()).rejects.toMatchObject({ isNetwork: true })
  })
  it('onChange forwards events and returns an unsubscribe', () => {
    const c = mkClient(); const cb = vi.fn()
    const off = createSupabaseAuth(c).onChange(cb)
    c.auth.onAuthStateChange.mock.calls[0][0]('SIGNED_IN', { x: 1 })
    expect(cb).toHaveBeenCalledWith('SIGNED_IN', { x: 1 })
    off(); expect(c.unsub).toHaveBeenCalled()
  })
  it('signUp passes the platform redirect and reports whether email confirmation is needed', async () => {
    const c = mkClient()
    expect(await createSupabaseAuth(c, { signUp: 'lifetrack://auth-callback' }).signUp('a@b.c', 'pw', 'Ann')).toEqual({ needsConfirmation: true })
    expect(c.auth.signUp.mock.calls[0][0]).toMatchObject({ email: 'a@b.c', options: { data: { display_name: 'Ann' }, emailRedirectTo: 'lifetrack://auth-callback' } })
    const instant = mkClient({ auth: { signUp: async () => ({ data: { session: { user: {} } }, error: null }) } })
    expect(await createSupabaseAuth(instant).signUp('a@b.c', 'pw', 'Ann')).toEqual({ needsConfirmation: false })
    const dup = mkClient({ auth: { signUp: async () => ({ data: {}, error: { message: 'User already registered' } }) } })
    await expect(createSupabaseAuth(dup).signUp('a@b.c', 'pw', 'Ann')).rejects.toThrow('User already registered')
  })
  it('signIn maps bad credentials to a friendly message and keeps other errors', async () => {
    await expect(createSupabaseAuth(mkClient()).signIn('a@b.c', 'pw')).resolves.toBeUndefined()
    const bad = mkClient({ auth: { signInWithPassword: async () => ({ error: { message: 'Invalid login credentials' } }) } })
    await expect(createSupabaseAuth(bad).signIn('a@b.c', 'x')).rejects.toThrow('Incorrect email or password.')
    const down = mkClient({ auth: { signInWithPassword: async () => ({ error: { message: 'Email not confirmed' } }) } })
    await expect(createSupabaseAuth(down).signIn('a@b.c', 'x')).rejects.toThrow('Email not confirmed')
  })
  it('signOut, reset, password and name updates surface errors', async () => {
    const c = mkClient(); const auth = createSupabaseAuth(c, { passwordReset: () => 'lifetrack://reset-password' })
    await auth.signOut(); await auth.sendPasswordReset('a@b.c'); await auth.updatePassword('newpass12'); await auth.updateDisplayName('Ann')
    expect(c.auth.resetPasswordForEmail).toHaveBeenCalledWith('a@b.c', { redirectTo: 'lifetrack://reset-password' })
    expect(c.auth.updateUser.mock.calls.map((x) => x[0])).toEqual([{ password: 'newpass12' }, { data: { display_name: 'Ann' } }])
    const e = { error: { message: 'boom' } }
    const failing = mkClient({ auth: { signOut: async () => e, resetPasswordForEmail: async () => e, updateUser: async () => e } })
    const f = createSupabaseAuth(failing)
    for (const fn of [() => f.signOut(), () => f.sendPasswordReset('a@b.c'), () => f.updatePassword('x'), () => f.updateDisplayName('x')]) await expect(fn()).rejects.toThrow('boom')
  })
  it('signOut that cannot reach the server still signs this device out (local scope)', async () => {
    const calls = []
    const offline = mkClient({ auth: { signOut: async (o) => (calls.push(o?.scope ?? 'global'), o?.scope === 'local' ? { error: null } : { error: { message: 'Failed to fetch' } }) } })
    await expect(createSupabaseAuth(offline).signOut()).resolves.toBeUndefined()
    expect(calls).toEqual(['global', 'local'])
  })
  it('deleteAccount calls the RPC, then signs this device out (even if that fails); an RPC error stops before signing out', async () => {
    const signOut = vi.fn(async () => { throw new Error('already gone') })
    const c = mkClient({ auth: { signOut } })
    await expect(createSupabaseAuth(c).deleteAccount()).resolves.toBeUndefined()
    expect(c.rpc).toHaveBeenCalledWith('delete_my_account')
    expect(signOut.mock.calls).toEqual([[{ scope: 'local' }]]) // the one that does not need the server
    const failing = mkClient({ top: { rpc: async () => ({ error: { message: 'not authenticated' } }) } })
    await expect(createSupabaseAuth(failing).deleteAccount()).rejects.toThrow('not authenticated')
    expect(failing.auth.signOut).not.toHaveBeenCalled()
  })
})

describe('toAppError', () => {
  it('passes AppErrors through and maps known database codes to friendly text', () => {
    const e = new AppError('x'); expect(toAppError(e)).toBe(e)
    const map = { '23505': /already exists/, '23503': /linked/, '23514': /not allowed/, '23502': /required/, '42501': /permission/, PGRST301: /expired/, PGRST116: /not be found/ }
    for (const [code, re] of Object.entries(map)) { const r = toAppError({ code, message: 'raw db text' }); expect(r.message).toMatch(re); expect(r.code).toBe(code); expect(r.message).not.toContain('raw db text') }
  })
  it('detects network failures, expired tokens, and hides long internal messages', () => {
    for (const m of ['Failed to fetch', 'NetworkError when attempting', 'Load failed', 'Network request failed']) expect(toAppError(new Error(m)).isNetwork).toBe(true)
    expect(toAppError(new TypeError('fetch failed')).isNetwork).toBe(true)
    expect(toAppError(new Error('JWT expired')).code).toBe('jwt')
    expect(toAppError({ message: 'token has expired' }).message).toMatch(/session has expired/)
    expect(toAppError(new Error('x'.repeat(500))).message).toBe('Something went wrong. Please try again.')
    expect(toAppError(null).message).toBe('Something went wrong. Please try again.')
    expect(toAppError({ userMessage: 'Custom' }).message).toBe('Custom')
    expect(toAppError('plain string').message).toBe('plain string')
  })
  it('names the migration to run when a Sleep & Health column or table is missing', () => {
    const column = (name) => toAppError({ code: 'PGRST204', message: `Could not find the '${name}' column of 'health_logs' in the schema cache` })
    expect(column('sleep_quality').message).toMatch(/0033_sleep_quality\.sql/)
    expect(column('mood_tags').message).toMatch(/0034_health_wellness\.sql/)
    expect(column('something_else').message).not.toMatch(/0033|0034/)
    expect(toAppError({ code: 'PGRST205', message: "Could not find the table 'public.sleep_sessions'" }).message).toMatch(/0034_health_wellness\.sql/)
  })
})

describe('client factory', () => {
  it('rejects placeholder or missing credentials and accepts real-looking ones', () => {
    expect(hasCredentials(undefined, 'k')).toBe(false)
    expect(hasCredentials('https://x.supabase.co', undefined)).toBe(false)
    expect(hasCredentials('https://YOUR-PROJECT-REF.supabase.co', 'k')).toBe(false)
    expect(hasCredentials('https://x.supabase.co', 'YOUR-ANON-KEY')).toBe(false)
    expect(hasCredentials('https://x.supabase.co', 'anon')).toBe(true)
  })
  it('creates a client with the platform auth options (storage, redirect handling)', () => {
    const storage = { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} }
    const c = createSupabaseClient({ url: 'https://abc.supabase.co', anonKey: 'anon', auth: { storage, detectSessionInUrl: false, flowType: 'pkce' } })
    expect(typeof c.from).toBe('function'); expect(typeof c.auth.signInWithPassword).toBe('function')
    c.auth.stopAutoRefresh()
  })
})

describe('requests to the database', () => {
  const b64 = (o) => btoa(JSON.stringify(o)).replaceAll('=', '')
  const secs = () => Math.floor(Date.now() / 1000)
  const signIn = (exp, name) => ({ access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: 'me', exp })}.${name}`, refresh_token: name, token_type: 'bearer', expires_in: 3600, expires_at: exp, user: { id: 'me' } })
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  /** The real library with a stored sign-in; `net.answer` is what the database says. */
  const setup = async (stored) => {
    const kept = new Map(stored ? [['k', JSON.stringify(stored)]] : [])
    const net = { online: true, sent: [], answer: () => json([{ id: 't1' }]) }
    const client = createSupabaseClient({
      url: 'https://abc.supabase.co',
      anonKey: 'PUBLIC',
      auth: { storageKey: 'k', autoRefreshToken: false, storage: { getItem: async (k) => kept.get(k) ?? null, setItem: async (k, v) => void kept.set(k, v), removeItem: async (k) => void kept.delete(k) } },
      global: {
        headers: { 'x-app': 'test' },
        fetch: async (url, init) => {
          if (!net.online) throw new TypeError('Failed to fetch')
          if (String(url).includes('/auth/v1/')) return json(signIn(secs() + 3600, 'NEW'))
          net.sent.push([init?.method, new Headers(init?.headers).get('Authorization')?.split('.').at(-1), new Headers(init?.headers).get('x-app')])
          return net.answer()
        },
      },
    })
    return { net, client, db: createSupabaseAdapter(client) }
  }
  beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 })) // the library waits seconds between its own tries
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    setUserId(null)
  })

  it('are sent with the sign-in, and never as nobody while somebody is signed in: that counts as no connection', async () => {
    const { net, client, db } = await setup(signIn(secs() - 60, 'OLD'))
    setUserId('me')
    net.online = false
    await client.auth.getSession() // more than an hour without a connection: the library tries to renew the sign-in, and then waits a minute before the next try
    net.online = true
    const e = await db.update('tasks', 't1', { title: 'b' }).catch((x) => x)
    expect([e.isNetwork, classifyError(e), net.sent]).toEqual([true, 'network', []])
    vi.setSystemTime(Date.now() + 61_000)
    await db.insert('tasks', [{ id: 't1' }])
    expect(net.sent).toEqual([['POST', 'NEW', 'test']])
  }, 60_000)
  it('go out as nobody when nobody is signed in, and to other addresses as they are', async () => {
    const { net, client, db } = await setup(null)
    await db.insert('tasks', [{ id: 't1' }])
    setUserId('me')
    await client.functions.invoke('health')
    expect(net.sent.map(([method, as]) => [method, as])).toEqual([['POST', 'Bearer PUBLIC'], ['POST', 'Bearer PUBLIC']])
  })
  it('use the platform\'s fetch as it is by then, when the app names none', async () => {
    const seen = vi.fn(async () => json([{ id: 't1' }]))
    const client = createSupabaseClient({ url: 'https://abc.supabase.co', anonKey: 'PUBLIC', auth: { persistSession: false, autoRefreshToken: false } })
    vi.stubGlobal('fetch', seen)
    await client.from('tasks').select()
    expect(seen).toHaveBeenCalledTimes(1)
  })
  it('a gateway\'s error page is a hiccup, not a refusal; what the database refuses is one', async () => {
    const { net, db } = await setup(signIn(secs() + 3600, 'GOOD'))
    setUserId('me')
    net.answer = () => new Response(`<html>502 Bad Gateway ${'x'.repeat(300)}</html>`, { status: 502 })
    expect(classifyError(await db.insert('tasks', [{ id: 'a' }]).catch((x) => x))).toBe('transient')
    net.answer = () => json({ code: '23514', message: 'violates check constraint' }, 400)
    expect(classifyError(await db.insert('tasks', [{ id: 'a' }]).catch((x) => x))).toBe('permanent')
    net.answer = () => json({ code: '42501', message: 'permission denied for table tasks' }, 401)
    expect(classifyError(await db.insert('tasks', [{ id: 'a' }]).catch((x) => x))).toBe('auth')
  })
})

describe('audit: missing tables and schemas', () => {
  it('a missing table names the migration that creates it, or the base one when the table is unknown', async () => {
    const { toAppError } = await import('../src/errors')
    expect(toAppError({ code: '42P01', message: 'relation "public.habit_pauses" does not exist' }).message).toMatch(/habit_pauses.*0018_consistency\.sql/)
    expect(toAppError({ code: 'PGRST205', message: 'Could not find the table in the schema cache' }).message).toMatch(/0003_focus_notes_goals_reminders\.sql/)
    expect(toAppError({ code: 'PGRST205' }).message).toMatch(/missing the latest LifeTrack tables\. In Supabase/)
  })
  it('an unknown error shows its own short message, a custom one, or a generic line, never a long internal dump', async () => {
    const { toAppError } = await import('../src/errors')
    expect(toAppError({ message: 'Short and clear' }).message).toBe('Short and clear')
    expect(toAppError({ userMessage: 'Try the other button', message: 'x' }).message).toBe('Try the other button')
    expect(toAppError({ message: 'x'.repeat(200) }).message).toBe('Something went wrong. Please try again.')
  })
  it('the validating adapter refuses a table it has no schema for', async () => {
    const { withSchemaValidation } = await import('../src/validatingAdapter')
    const inner = { insert: async (t, rows) => rows, update: async () => ({}), upsert: async (t, rows) => rows }
    const v = withSchemaValidation(inner, { insertSchemas: {}, updateSchemas: {} })
    expect(() => v.insert('nope', [{ a: 1 }])).toThrow('No schema for table "nope"') // refused before any request
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

// services/mcp.js is the browser's side of MCP access (migration 0040). The screen tests mock the whole module, so this drives the real one against
// a recording stand-in for the Supabase client: what each call asks the database for, how it pages and filters, what it does with an error or with no
// database at all, and which addresses it will send a browser back to.

const h = vi.hoisted(() => {
  const state = { sb: null, demo: false, log: [], tables: {}, rpcResult: { data: null, error: null } }
  // A query builder for one table: every method records itself and returns the builder; awaiting it gives that table's queued answer.
  state.builder = (table) => {
    const b = new Proxy(function () {}, {
      get(_, prop) {
        if (prop === 'then')
          return (res, rej) => Promise.resolve(state.tables[table]?.shift() ?? { data: [], error: null, count: null }).then(res, rej)
        return (...args) => (state.log.push([table, String(prop), ...args]), b)
      },
    })
    return b
  }
  return state
})
vi.mock('@/lib/supabase', () => ({
  get supabase() {
    return h.sb
  },
  isSupabaseConfigured: true,
  createVerifierClient: () => null,
}))
vi.mock('@/services/demo', () => ({ isDemo: () => h.demo }))

const mcp = await import('@/services/mcp')
const { toAppError } = await import('@/services/errors')
const { PlatformUnavailable } = await import('@/services/platform')

const ID = '0b8f6b1e-2c3d-4e5f-8a9b-0c1d2e3f4a5b'
const rpcs = () => h.log.filter((c) => c[0] === 'rpc').map((c) => c.slice(1))
const calls = (table, method) => h.log.filter((c) => c[0] === table && c[1] === method).map((c) => c.slice(2))
const ok = (data, extra) => ({ data, error: null, ...extra })
const boom = (error) => ({ data: null, error })

beforeEach(() => {
  h.demo = false
  h.log = []
  h.tables = {}
  h.rpcResult = { data: null, error: null }
  h.sb = {
    from: (table) => h.builder(table),
    rpc: async (name, args) => (h.log.push(['rpc', name, args]), h.rpcResult),
  }
})

// Every call that reaches for the database.
const everyCall = () => [
  () => mcp.getMcpOverview(),
  () => mcp.listMcpActivity(),
  () => mcp.setMcpEnabled(true),
  () => mcp.setConnectionTools('c1', []),
  () => mcp.revokeConnection('c1'),
  () => mcp.revokeAllConnections(),
  () => mcp.createMcpToken({ name: 'n', tools: [], days: 7 }),
  () => mcp.rotateMcpToken('c1'),
  () => mcp.clearMcpActivity(),
  () => mcp.getAuthRequest(ID),
  () => mcp.approveAuthRequest(ID, ['get_goals']),
  () => mcp.denyAuthRequest(ID),
]

describe('when there is no database to talk to', () => {
  it.each([
    ['demo', () => (h.demo = true), /demo mode/],
    ['local', () => (h.sb = null), /Supabase project/],
  ])('refuses every call in %s mode, saying why, without asking anything', async (reason, arrange, message) => {
    arrange()
    expect(mcp.platformAvailable()).toBe(false)
    for (const call of everyCall()) {
      const err = await call().catch((e) => e)
      expect(err).toBeInstanceOf(PlatformUnavailable)
      expect(err.reason).toBe(reason)
      expect(err.message).toMatch(message)
    }
    expect(h.log).toEqual([])
  })

  it('is available with a database outside demo mode', () => {
    expect(mcp.platformAvailable()).toBe(true)
  })
})

describe('server state and endpoint', () => {
  const now = Date.parse('2026-12-17T10:00:00Z')
  const seen = (msAgo) => ({ last_seen_at: new Date(now - msAgo).toISOString() })

  it('is never, online up to three missed check-ins, and offline after that', () => {
    expect(mcp.serverState(null, now)).toBe('never')
    expect(mcp.serverState(undefined)).toBe('never')
    expect(mcp.serverState(seen(0), now)).toBe('online')
    expect(mcp.serverState(seen(mcp.HEARTBEAT_STALE_MS), now)).toBe('online')
    expect(mcp.serverState(seen(mcp.HEARTBEAT_STALE_MS + 1), now)).toBe('offline')
  })

  it('uses the current time when none is given', () => {
    expect(mcp.serverState({ last_seen_at: new Date().toISOString() })).toBe('online')
    expect(mcp.serverState({ last_seen_at: '2020-01-01T00:00:00Z' })).toBe('offline')
  })

  it('builds the endpoint from the public address, and invents none without one', () => {
    expect(mcp.endpointOf({ public_url: 'https://mcp.example.com' })).toBe('https://mcp.example.com/mcp')
    expect(mcp.endpointOf({ public_url: 'https://mcp.example.com///' })).toBe('https://mcp.example.com/mcp')
    expect(mcp.endpointOf({ public_url: '' })).toBeNull()
    expect(mcp.endpointOf(null)).toBeNull()
    expect(mcp.endpointOf(undefined)).toBeNull()
  })
})

describe('connection state', () => {
  const now = Date.parse('2026-12-17T10:00:00Z')
  const c = (o) => ({ kind: 'token', revoked_at: null, expires_at: null, authorized_at: null, ...o })

  it('reads revoked, expired, pending and active, in that order of precedence', () => {
    expect(mcp.connectionState(c({ revoked_at: '2026-12-01T00:00:00Z', expires_at: '2020-01-01T00:00:00Z' }), now)).toBe('revoked')
    expect(mcp.connectionState(c({ expires_at: '2026-12-17T10:00:00Z' }), now)).toBe('expired')
    expect(mcp.connectionState(c({ kind: 'oauth', expires_at: '2020-01-01T00:00:00Z' }), now)).toBe('expired')
    expect(mcp.connectionState(c({ kind: 'oauth' }), now)).toBe('pending')
    expect(mcp.connectionState(c({ kind: 'oauth', authorized_at: '2026-12-01T00:00:00Z' }), now)).toBe('active')
    expect(mcp.connectionState(c({ expires_at: '2027-01-01T00:00:00Z' }), now)).toBe('active')
  })

  it('uses the current time when none is given', () => {
    expect(mcp.connectionState(c({ expires_at: '2020-01-01T00:00:00Z' }))).toBe('expired')
  })
})

describe('the overview', () => {
  it('asks for the switch, the server, live connections, the last use and the last activity', async () => {
    const status = { public_url: 'https://mcp.example.com', version: '1', transport: 'streamable-http', last_seen_at: 'x' }
    h.tables = {
      mcp_settings: [ok({ enabled: true })],
      mcp_server_status: [ok(status)],
      mcp_connections: [ok([{ id: 'c1' }]), ok([{ name: 'Old app', last_used_at: 'y' }])],
      mcp_activity: [ok([{ name: 'get_goals', status: 'ok' }])],
    }
    expect(await mcp.getMcpOverview()).toEqual({
      enabled: true,
      status,
      connections: [{ id: 'c1' }],
      lastConnection: { name: 'Old app', last_used_at: 'y' },
      lastActivity: { name: 'get_goals', status: 'ok' },
    })
    // Only live connections are listed; the "last used" question still looks at revoked ones.
    expect(calls('mcp_connections', 'is')).toEqual([['revoked_at', null]])
    expect(calls('mcp_connections', 'not')).toEqual([['last_used_at', 'is', null]])
    expect(calls('mcp_connections', 'order')).toEqual([
      ['created_at', { ascending: false }],
      ['last_used_at', { ascending: false }],
    ])
    expect(calls('mcp_connections', 'limit')).toEqual([[1]])
    expect(calls('mcp_activity', 'limit')).toEqual([[1]])
    // No token material or client id is ever selected.
    expect(calls('mcp_connections', 'select')[0][0]).not.toMatch(/hash|token|client_id/)
  })

  it('reports off, no server and nothing yet for a new account', async () => {
    h.tables = { mcp_settings: [ok(null)], mcp_server_status: [ok(null)] }
    expect(await mcp.getMcpOverview()).toEqual({
      enabled: false,
      status: null,
      connections: [],
      lastConnection: null,
      lastActivity: null,
    })
  })

  it.each(['mcp_settings', 'mcp_server_status', 'mcp_connections', 'mcp_activity'])(
    'names the migration to run when %s is missing',
    async (table) => {
      h.tables = { mcp_settings: [ok(null)], mcp_server_status: [ok(null)] }
      h.tables[table] = [boom({ code: 'PGRST205', message: `Could not find the table 'public.${table}'` })]
      await expect(mcp.getMcpOverview()).rejects.toMatchObject({
        code: 'PGRST205',
        message: expect.stringMatching(/0040_mcp_server\.sql/),
      })
    },
  )

  it('fails when the "last used" question fails too', async () => {
    h.tables = {
      mcp_settings: [ok(null)],
      mcp_server_status: [ok(null)],
      mcp_connections: [ok([]), boom({ code: '42501', message: 'denied' })],
    }
    await expect(mcp.getMcpOverview()).rejects.toThrow(/permission/)
  })
})

describe('activity', () => {
  it('asks for the first page newest first, unfiltered by default', async () => {
    h.tables = { mcp_activity: [ok([{ id: 2 }, { id: 1 }], { count: 51 })] }
    expect(await mcp.listMcpActivity()).toEqual({ rows: [{ id: 2 }, { id: 1 }], total: 51 })
    expect(calls('mcp_activity', 'eq')).toEqual([])
    expect(calls('mcp_activity', 'order')).toEqual([
      ['created_at', { ascending: false }],
      ['id', { ascending: false }],
    ])
    expect(calls('mcp_activity', 'range')).toEqual([[0, mcp.ACTIVITY_PAGE - 1]])
    expect(calls('mcp_activity', 'select')[0][1]).toEqual({ count: 'exact' })
  })

  it('filters by outcome, pages, and counts the rows when the database gives no total', async () => {
    h.tables = { mcp_activity: [ok([{ id: 1 }])] }
    expect(await mcp.listMcpActivity({ page: 2, status: 'denied' })).toEqual({ rows: [{ id: 1 }], total: 1 })
    expect(calls('mcp_activity', 'eq')).toEqual([['status', 'denied']])
    expect(calls('mcp_activity', 'range')).toEqual([[50, 74]])
  })

  it('names the migration when the table is missing, and passes other errors on readably', async () => {
    h.tables = { mcp_activity: [boom({ code: '42P01', message: 'relation does not exist' })] }
    await expect(mcp.listMcpActivity()).rejects.toThrow(/0040_mcp_server\.sql/)
    h.tables = { mcp_activity: [boom({ message: 'boom' })] }
    await expect(mcp.listMcpActivity()).rejects.toThrow('boom')
  })
})

describe('changes go through the database functions', () => {
  it('sends each one under its own name and arguments, and gives back the answer', async () => {
    h.rpcResult = ok('done')
    expect(await mcp.setMcpEnabled(true)).toBe('done')
    await mcp.setMcpEnabled(false)
    await mcp.setConnectionTools('c1', ['get_goals'])
    await mcp.revokeConnection('c1')
    await mcp.revokeAllConnections()
    await mcp.createMcpToken({ name: 'Inspector', tools: ['get_goals'], days: 30 })
    await mcp.rotateMcpToken('c2')
    await mcp.clearMcpActivity()
    expect(rpcs()).toEqual([
      ['mcp_set_enabled', { p_enabled: true }],
      ['mcp_set_enabled', { p_enabled: false }],
      ['mcp_set_tools', { p_connection: 'c1', p_tools: ['get_goals'] }],
      ['mcp_revoke_connection', { p_connection: 'c1' }],
      ['mcp_revoke_all', undefined],
      ['mcp_create_token', { p_name: 'Inspector', p_tools: ['get_goals'], p_expires_days: 30 }],
      ['mcp_rotate_token', { p_connection: 'c2' }],
      ['mcp_clear_activity', undefined],
    ])
  })

  it.each(['PGRST202', 'PGRST205', '42P01'])('turns %s into "run migration 0040", keeping the code', async (code) => {
    h.rpcResult = boom({ code, message: 'Could not find it' })
    for (const call of everyCall().slice(2)) {
      await expect(call()).rejects.toMatchObject({ code, message: expect.stringMatching(/0040_mcp_server\.sql/) })
      // The screens show errors through toAppError: it must not swap this for its own guess at the missing migration.
      const thrown = await call().catch((e) => e)
      expect(toAppError(thrown).message).toBe(thrown.message)
    }
  })

  it('passes every other refusal on in the database’s own words or a readable version of them', async () => {
    h.rpcResult = boom({ code: '55000', message: 'Turn on MCP access first.' })
    await expect(mcp.createMcpToken({ name: 'n', tools: ['get_goals'], days: 7 })).rejects.toThrow('Turn on MCP access first.')
    h.rpcResult = boom({ code: '42501', message: 'denied' })
    await expect(mcp.revokeAllConnections()).rejects.toThrow(/permission/)
  })
})

describe('the address the browser is sent back to', () => {
  it.each([
    'https://chat.example.com/callback',
    'http://localhost:6274/oauth/callback',
    'http://127.0.0.1:5000/cb',
    'http://[::1]:5000/cb',
  ])('accepts %s', (uri) => {
    const url = new URL(mcp.returnUrl(uri, { code: 'abc' }))
    expect(url.origin).toBe(new URL(uri).origin)
    expect(url.pathname).toBe(new URL(uri).pathname)
    expect(url.searchParams.get('code')).toBe('abc')
  })

  it.each([
    'http://example.com/cb',
    'http://localhost.example.com/cb',
    'http://127.0.0.1.example.com/cb',
    'http://localhost@example.com/cb',
    'http://192.168.1.10/cb',
    'javascript:alert(1)',
    'data:text/html,hi',
    'file:///etc/passwd',
    'ftp://localhost/cb',
    'myapp://callback',
  ])('refuses %s', (uri) => {
    expect(() => mcp.returnUrl(uri, { code: 'abc' })).toThrow(/not allowed/)
  })

  it('refuses something that is not an address at all', () => {
    expect(() => mcp.returnUrl('not an address', {})).toThrow()
  })

  it('keeps the address’s own parameters, escapes what it adds, and leaves out what is empty', () => {
    const url = new URL(mcp.returnUrl('https://app.test/cb?keep=1', { state: 'a&code=evil', iss: null, extra: undefined, code: 'c' }))
    expect(url.searchParams.get('keep')).toBe('1')
    expect(url.searchParams.get('state')).toBe('a&code=evil')
    expect(url.searchParams.getAll('code')).toEqual(['c'])
    expect(url.searchParams.has('iss')).toBe(false)
    expect(url.searchParams.has('extra')).toBe(false)
  })
})

describe('the consent step', () => {
  it('asks about a well-formed request id', async () => {
    h.rpcResult = ok({ id: ID, client_name: 'ChatGPT' })
    expect(await mcp.getAuthRequest(ID)).toEqual({ id: ID, client_name: 'ChatGPT' })
    await mcp.getAuthRequest(ID.toUpperCase())
    expect(rpcs()).toEqual([
      ['mcp_auth_request', { p_id: ID }],
      ['mcp_auth_request', { p_id: ID.toUpperCase() }],
    ])
  })

  it.each([null, undefined, '', 'abc', `${ID}x`, `x${ID}`, "1' or '1'='1", ID.replace(/-/g, '')])(
    'treats the request id %j as no request, without asking the database',
    async (id) => {
      expect(await mcp.getAuthRequest(id)).toBeNull()
      expect(h.log).toEqual([])
    },
  )

  it('approves with the chosen tools and returns the address carrying code, state and issuer', async () => {
    h.rpcResult = ok({ redirect_uri: 'https://app.test/cb', code: 'lt_mcp_code_1', state: 's1', iss: 'https://mcp.test' })
    const url = new URL(await mcp.approveAuthRequest(ID, ['get_goals']))
    expect(rpcs()).toEqual([['mcp_approve', { p_id: ID, p_tools: ['get_goals'] }]])
    expect(Object.fromEntries(url.searchParams)).toEqual({ code: 'lt_mcp_code_1', state: 's1', iss: 'https://mcp.test' })
  })

  it('never sends a code to an address that is not allowed', async () => {
    h.rpcResult = ok({ redirect_uri: 'http://evil.example/cb', code: 'secret', state: null, iss: 'i' })
    await expect(mcp.approveAuthRequest(ID, ['get_goals'])).rejects.toThrow(/not allowed/)
    await expect(mcp.denyAuthRequest(ID)).rejects.toThrow(/not allowed/)
  })

  it('cancels with access_denied, and with nowhere to go when the request is already gone', async () => {
    h.rpcResult = ok({ redirect_uri: 'https://app.test/cb', state: null, iss: 'https://mcp.test' })
    const url = new URL(await mcp.denyAuthRequest(ID))
    expect(rpcs()).toEqual([['mcp_deny', { p_id: ID }]])
    expect(Object.fromEntries(url.searchParams)).toEqual({ error: 'access_denied', iss: 'https://mcp.test' })
    h.rpcResult = ok(null)
    expect(await mcp.denyAuthRequest(ID)).toBeNull()
  })
})

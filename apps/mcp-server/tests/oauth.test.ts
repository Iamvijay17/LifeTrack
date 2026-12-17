// The OAuth 2.1 flow: first with the MCP SDK's own OAuth client (discovery, registration, PKCE, consent, token, refresh), then the ways it must fail.
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/client'
import { startHarness, type Harness } from './harness'

let h: Harness
beforeAll(async () => { h = await startHarness() })
afterAll(async () => { await h.close() })

const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect'
type Person = Awaited<ReturnType<Harness['person']>>

const register = async (body: Record<string, unknown> = {}) => {
  const res = await fetch(`${h.url}/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: [REDIRECT], ...body }),
  })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}
const pkce = () => {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}
const authorizeUrl = (clientId: string, challenge: string, extra: Record<string, string> = {}) =>
  `${h.url}/authorize?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1', resource: `${h.url}/mcp`, ...extra })}`
const tokenRequest = async (params: Record<string, string>, path = 'token') => {
  const res = await fetch(`${h.url}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) })
  const text = await res.text()
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as Record<string, any> }
}
const mcpStatus = async (token: string) =>
  (await fetch(`${h.url}/mcp`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  })).status

/** What the consent page does: approve as the signed-in person and send the browser back. */
async function approve(person: Person, consentLocation: string, tools: string[] = ['get_goals']) {
  const request = new URL(consentLocation).searchParams.get('request')!
  const grant = await person.rpc<{ redirect_uri: string; code: string; state: string | null; iss: string }>('select public.mcp_approve($1, $2) as r', [request, tools])
  const back = new URL(grant.redirect_uri)
  back.searchParams.set('code', grant.code)
  if (grant.state) back.searchParams.set('state', grant.state)
  back.searchParams.set('iss', grant.iss)
  return back
}

/** Register and authorize, stopping with the code in hand. */
async function codeFor(person: Person, tools?: string[]) {
  const { body } = await register()
  const { verifier, challenge } = pkce()
  const res = await fetch(authorizeUrl(body.client_id, challenge), { redirect: 'manual' })
  expect(res.status).toBe(302)
  const back = await approve(person, res.headers.get('location')!, tools)
  return { clientId: body.client_id as string, verifier, code: back.searchParams.get('code')!, back }
}
const exchange = (x: { clientId: string; verifier: string; code: string }, override: Record<string, string> = {}) =>
  tokenRequest({ grant_type: 'authorization_code', client_id: x.clientId, code: x.code, code_verifier: x.verifier, redirect_uri: REDIRECT, resource: `${h.url}/mcp`, ...override })

describe('discovery', () => {
  it('publishes authorization server metadata', async () => {
    const meta = await (await fetch(`${h.url}/.well-known/oauth-authorization-server`)).json()
    expect(meta).toMatchObject({
      issuer: h.url, code_challenge_methods_supported: ['S256'], registration_endpoint: `${h.url}/register`,
      authorization_response_iss_parameter_supported: true, token_endpoint_auth_methods_supported: ['none'],
    })
  })
})

describe('the MCP SDK client signs in', () => {
  it('discovers, registers, gets consent, connects and calls a tool', async () => {
    const person = await h.person()
    await person.insert('goals', { title: 'Seen through OAuth' })
    let consentUrl = ''
    const saved: Record<string, any> = {}
    const provider: OAuthClientProvider = {
      redirectUrl: REDIRECT,
      clientMetadata: { client_name: 'SDK client', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
      clientInformation: () => saved.client,
      saveClientInformation: (c) => void (saved.client = c),
      tokens: () => saved.tokens,
      saveTokens: (t) => void (saved.tokens = t),
      redirectToAuthorization: async (url) => {
        const res = await fetch(url, { redirect: 'manual' })
        consentUrl = res.headers.get('location')!
      },
      saveCodeVerifier: (v) => void (saved.verifier = v),
      codeVerifier: () => saved.verifier,
    }
    const connect = () => new StreamableHTTPClientTransport(new URL(`${h.url}/mcp`), { authProvider: provider })
    const first = connect()
    const client = new Client({ name: 'oauth-test', version: '1.0.0' })
    await expect(client.connect(first)).rejects.toThrow(UnauthorizedError)
    expect(consentUrl).toMatch(/^http:\/\/localhost:5173\/mcp\/authorize\?request=/)

    const shown = await person.rpc<any>('select public.mcp_auth_request($1) as r', [new URL(consentUrl).searchParams.get('request')])
    expect(shown).toMatchObject({ client_name: 'SDK client', redirect_uri: REDIRECT, enabled: true })

    const back = await approve(person, consentUrl)
    await first.finishAuth(back.searchParams)
    expect(saved.tokens.access_token).toMatch(/^lt_mcp_at_/)
    expect(saved.tokens.scope).toBe('lifetrack.read')

    const again = new Client({ name: 'oauth-test', version: '1.0.0' })
    await again.connect(connect())
    const result = await again.callTool({ name: 'get_goals', arguments: {} })
    expect(JSON.stringify(result.structuredContent)).toContain('Seen through OAuth')
    await again.close()

    const [connection] = await person.rows('select kind, name, redirect_host, tools, authorized_at is not null as done, last_used_at is not null as used from mcp_connections')
    expect(connection).toEqual({ kind: 'oauth', name: 'SDK client', redirect_host: 'chatgpt.com', tools: ['get_goals'], done: true, used: true })
    const [lapse] = await person.rows('select round(extract(epoch from expires_at - now()) / 86400)::int as days from mcp_connections')
    expect(lapse.days).toBe(30)
  })
})

describe('tokens', () => {
  it('rotates refresh tokens and cuts off a replayed one', async () => {
    const person = await h.person()
    const x = await codeFor(person)
    const first = await exchange(x)
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'lifetrack.read' })
    const refresh = (token: string) => tokenRequest({ grant_type: 'refresh_token', client_id: x.clientId, refresh_token: token })

    const second = await refresh(first.body.refresh_token)
    expect(second.status).toBe(200)
    expect(second.body.refresh_token).not.toBe(first.body.refresh_token)
    expect(await mcpStatus(second.body.access_token)).not.toBe(401)

    const replay = await refresh(first.body.refresh_token)
    expect(replay.body.error).toBe('invalid_grant')
    expect(await mcpStatus(second.body.access_token)).toBe(401)
    expect((await refresh(second.body.refresh_token)).body.error).toBe('invalid_grant')
  })

  it('accepts a code once; a second use revokes what the first one got', async () => {
    const person = await h.person()
    const x = await codeFor(person)
    const first = await exchange(x)
    const second = await exchange(x)
    expect(second.status).toBe(400)
    expect(second.body.error).toBe('invalid_grant')
    expect(await mcpStatus(first.body.access_token)).toBe(401)
  })

  it.each([
    ['the wrong PKCE verifier', { code_verifier: 'z'.repeat(43) }, 'invalid_grant'],
    ['another return address', { redirect_uri: 'https://evil.example/cb' }, 'invalid_grant'],
    ['another client', { client_id: 'mcp_client_' + 'A'.repeat(43) }, 'invalid_grant'],
    ['another resource', { resource: 'https://elsewhere.example/mcp' }, 'invalid_target'],
    ['no verifier', { code_verifier: '' }, 'invalid_request'],
  ])('refuses %s', async (_label, override, error) => {
    const x = await codeFor(await h.person())
    expect((await exchange(x, override)).body.error).toBe(error)
  })

  it('refuses an expired code', async () => {
    const x = await codeFor(await h.person())
    await h.db.db.exec("update public.mcp_auth_requests set code_expires_at = now() - interval '1 second' where code_used_at is null")
    expect((await exchange(x)).body.error).toBe('invalid_grant')
  })

  it('revokes on request (RFC 7009)', async () => {
    const x = await codeFor(await h.person())
    const t = (await exchange(x)).body
    // Another client cannot revoke it.
    expect((await tokenRequest({ token: t.refresh_token, client_id: 'mcp_client_' + 'B'.repeat(43) }, 'revoke')).status).toBe(200)
    expect(await mcpStatus(t.access_token)).not.toBe(401)
    expect((await tokenRequest({ token: t.refresh_token, client_id: x.clientId }, 'revoke')).status).toBe(200)
    expect(await mcpStatus(t.access_token)).toBe(401)
  })
})

describe('registration and consent', () => {
  // A fresh server: the sign-in endpoints are limited per address, and the tests above have used much of this minute's allowance.
  beforeAll(async () => { await h.close(); h = await startHarness() }, 120_000)

  it.each([
    ['plain http elsewhere', ['http://evil.example/cb']],
    ['a script address', ['javascript:alert(1)']],
    ['a custom scheme', ['myapp://cb']],
    ['a fragment', ['https://ok.example/cb#x']],
    ['nothing', []],
  ])('will not register %s', async (_label, redirect_uris) => {
    expect((await register({ redirect_uris })).status).toBe(400)
  })

  it('never redirects to an address the client did not register', async () => {
    const { body } = await register()
    const res = await fetch(authorizeUrl(body.client_id, pkce().challenge, { redirect_uri: 'https://evil.example/cb' }), { redirect: 'manual' })
    expect(res.status).toBe(400)
    expect(res.headers.get('location')).toBeNull()
  })

  it('allows any port on a loopback address', async () => {
    const { body } = await register({ redirect_uris: ['http://127.0.0.1/callback'] })
    const res = await fetch(authorizeUrl(body.client_id, pkce().challenge, { redirect_uri: 'http://127.0.0.1:51234/callback' }), { redirect: 'manual' })
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toContain('/mcp/authorize?request=')
  })

  it('requires PKCE with S256', async () => {
    const { body } = await register()
    const res = await fetch(authorizeUrl(body.client_id, 'plain-challenge', { code_challenge_method: 'plain' }), { redirect: 'manual' })
    const to = new URL(res.headers.get('location')!)
    expect(to.origin).toBe('https://chatgpt.com')
    expect(to.searchParams.get('error')).toBe('invalid_request')
    expect(to.searchParams.get('iss')).toBe(h.url)
  })

  it('shows the name a client gave as plain text', async () => {
    const { body } = await register({ client_name: 'Evil‮ name\n\n<script>' })
    expect(body.client_name).toBe('Evil name <script>')
  })

  const pending = async () => {
    const { body } = await register()
    const res = await fetch(authorizeUrl(body.client_id, pkce().challenge), { redirect: 'manual' })
    return res.headers.get('location')!
  }

  it('needs MCP access turned on before anyone can approve', async () => {
    const person = await h.person({ enable: false })
    await expect(approve(person, await pending())).rejects.toThrow(/Turn on MCP access/)
    await expect(person.token()).rejects.toThrow(/Turn on MCP access/)
  })

  it('needs an unlocked session and at least one real permission', async () => {
    const person = await h.person()
    const where = await pending()
    await expect(approve(person, where, [])).rejects.toThrow(/at least one/)
    await expect(approve(person, where, ['DROP TABLE'])).rejects.toThrow(/Invalid tool list/)
    const session = await h.db.newSession(person.id)
    await h.db.asUser(person.id, (q) => q(`select public.set_pin('824913', 300)`), session)
    await expect(approve(person, where)).rejects.toThrow(/locked/i)
  })

  it('can be refused, and an answered request cannot be answered again', async () => {
    const person = await h.person()
    const where = await pending()
    const id = new URL(where).searchParams.get('request')
    expect(await person.rpc('select public.mcp_deny($1) as r', [id])).toMatchObject({ redirect_uri: REDIRECT, state: 'st-1', iss: h.url })
    await expect(approve(person, where)).rejects.toThrow(/expired/)
  })

  it('keeps one live grant per client', async () => {
    const person = await h.person()
    const { body } = await register()
    const tokens = []
    for (let i = 0; i < 2; i++) {
      const { verifier, challenge } = pkce()
      const res = await fetch(authorizeUrl(body.client_id, challenge), { redirect: 'manual' })
      const code = (await approve(person, res.headers.get('location')!)).searchParams.get('code')!
      tokens.push((await exchange({ clientId: body.client_id, verifier, code })).body.access_token)
    }
    expect(await mcpStatus(tokens[0])).toBe(401)
    expect(await mcpStatus(tokens[1])).not.toBe(401)
  })
})

describe('sign-in endpoints are rate limited', () => {
  beforeAll(async () => { await h.close(); h = await startHarness() }, 120_000)

  it('answers 429 after too many registrations from one address', async () => {
    const statuses = []
    for (let i = 0; i < 24; i++) statuses.push((await register()).status)
    expect(statuses.filter((x) => x === 201)).toHaveLength(20)
    expect(statuses.at(-1)).toBe(429)
  })
})

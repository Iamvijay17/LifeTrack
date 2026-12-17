// The OAuth 2.1 authorization server for this MCP server: discovery (RFC 8414 / 9728), dynamic client registration (RFC 7591), authorization code
// with PKCE S256, refresh rotation, revocation (RFC 7009), issuer identification (RFC 9207) and resource indicators (RFC 8707). Clients are public:
// no client secrets. Signing in and consenting happen in the LifeTrack web app, with the person's existing session.
import { z } from 'zod'
import { MCP_SCOPES, mcpScopeFor } from '@lifetrack/core/mcpCatalog'
import type { Config } from '../config/env'
import { newSecret, StoreError, type RegisteredClient, type Store } from './store'

const NO_STORE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' }
// These endpoints use no cookies, so any web origin may call them (browser-based MCP clients need to).
export const OPEN_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
  'Access-Control-Max-Age': '600',
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...OPEN_CORS, ...headers } })
const oauthError = (error: string, description: string, status = 400) => json(status, { error, error_description: description }, NO_STORE)

export function protectedResourceMetadata(config: Config) {
  return json(200, {
    resource: config.resource,
    authorization_servers: [config.publicUrl],
    scopes_supported: MCP_SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'LifeTrack',
  })
}

export function authorizationServerMetadata(config: Config) {
  return json(200, {
    issuer: config.publicUrl,
    authorization_endpoint: `${config.publicUrl}/authorize`,
    token_endpoint: `${config.publicUrl}/token`,
    registration_endpoint: `${config.publicUrl}/register`,
    revocation_endpoint: `${config.publicUrl}/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [...MCP_SCOPES, 'offline_access'],
    authorization_response_iss_parameter_supported: true,
  })
}

const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost'])
/** https, or http to this computer (native apps). No fragments, no credentials in the address. */
export function isAllowedRedirect(value: string): boolean {
  let u: URL
  try {
    u = new URL(value)
  } catch {
    return false
  }
  if (u.hash || u.username || u.password || value.length > 2000) return false
  return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname))
}

/** Exact match, except that a loopback address may use any port (RFC 8252). */
export function redirectMatches(registered: string[], requested: string): boolean {
  if (!isAllowedRedirect(requested)) return false
  if (registered.includes(requested)) return true
  const r = new URL(requested)
  if (r.protocol !== 'http:') return false
  return registered.some((value) => {
    const u = new URL(value)
    return u.protocol === 'http:' && u.hostname === r.hostname && u.pathname === r.pathname && u.search === r.search
  })
}

const registration = z.object({
  redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  client_name: z.string().max(500).optional(),
  grant_types: z.array(z.string()).max(10).optional(),
  response_types: z.array(z.string()).max(10).optional(),
})

const clean = (name: string | undefined) =>
  (name ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Unnamed MCP client'

export async function register(request: Request, store: Store): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return oauthError('invalid_client_metadata', 'The body must be JSON.')
  }
  const parsed = registration.safeParse(body)
  if (!parsed.success) return oauthError('invalid_client_metadata', 'redirect_uris (1 to 10 addresses) is required.')
  const { redirect_uris } = parsed.data
  if (!redirect_uris.every(isAllowedRedirect)) return oauthError('invalid_redirect_uri', 'Redirect addresses must use https, or http on localhost.')
  const name = clean(parsed.data.client_name)
  try {
    const clientId = await store.registerClient(name, redirect_uris)
    return json(201, {
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }, NO_STORE)
  } catch (e) {
    if (e instanceof StoreError && e.rateLimited) return oauthError('temporarily_unavailable', 'Too many registrations. Try again shortly.', 429)
    throw e
  }
}

const page = (status: number, title: string, detail: string) => {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>` +
      `<body style="font:16px/1.5 system-ui;max-width:32rem;margin:15vh auto;padding:0 1rem;background:#0b0b12;color:#e8e8f0"><h1 style="font-size:1.25rem">${esc(title)}</h1><p>${esc(detail)}</p>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", ...NO_STORE } },
  )
}

export const sameResource = (value: string | null, config: Config) => !value || value.replace(/\/$/, '') === config.resource || value.replace(/\/$/, '') === config.publicUrl

export async function authorize(url: URL, config: Config, store: Store): Promise<Response> {
  const q = url.searchParams
  const clientId = q.get('client_id') ?? ''
  const redirectUri = q.get('redirect_uri') ?? ''
  const state = q.get('state')
  // Until the client and its address are known to be genuine, errors are shown here and never sent anywhere.
  const client: RegisteredClient | null = /^mcp_client_[A-Za-z0-9_-]{22,64}$/.test(clientId) ? await store.getClient(clientId) : null
  if (!client) return page(400, 'Unknown application', 'This application is not registered with this server. Remove the connection in the app and add it again.')
  if (!redirectMatches(client.redirect_uris, redirectUri)) return page(400, 'Unrecognised return address', 'The return address does not match the one this application registered.')

  const back = (params: Record<string, string>) => {
    const to = new URL(redirectUri)
    for (const [k, v] of Object.entries({ ...params, ...(state ? { state } : {}), iss: config.publicUrl })) to.searchParams.set(k, v)
    return new Response(null, { status: 302, headers: { Location: to.href, ...NO_STORE } })
  }
  if (q.get('response_type') !== 'code') return back({ error: 'unsupported_response_type' })
  const challenge = q.get('code_challenge') ?? ''
  if (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return back({ error: 'invalid_request', error_description: 'PKCE with S256 is required.' })
  if (!sameResource(q.get('resource'), config)) return back({ error: 'invalid_target', error_description: 'Unknown resource.' })
  if (state && state.length > 2000) return back({ error: 'invalid_request' })

  try {
    const id = await store.createAuthRequest({ clientId, redirectUri, state, challenge, issuer: config.publicUrl })
    const consent = new URL(`${config.appUrl}/mcp/authorize`)
    consent.searchParams.set('request', id)
    return new Response(null, { status: 302, headers: { Location: consent.href, ...NO_STORE } })
  } catch (e) {
    if (e instanceof StoreError && e.rateLimited) return back({ error: 'temporarily_unavailable' })
    throw e
  }
}

const form = async (request: Request): Promise<URLSearchParams | null> => {
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/x-www-form-urlencoded')) return null
  return new URLSearchParams(await request.text())
}

export async function token(request: Request, config: Config, store: Store): Promise<Response> {
  const p = await form(request)
  if (!p) return oauthError('invalid_request', 'Send application/x-www-form-urlencoded.')
  const grantType = p.get('grant_type')
  const clientId = p.get('client_id') ?? ''
  if (!clientId) return oauthError('invalid_client', 'client_id is required.', 401)
  if (!sameResource(p.get('resource'), config)) return oauthError('invalid_target', 'Unknown resource.')
  const access = newSecret('lt_mcp_at_')
  const refresh = newSecret('lt_mcp_rt_')

  let grant
  if (grantType === 'authorization_code') {
    const code = p.get('code') ?? ''
    const redirectUri = p.get('redirect_uri') ?? ''
    const verifier = p.get('code_verifier') ?? ''
    if (!code || !redirectUri || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return oauthError('invalid_request', 'code, redirect_uri and code_verifier are required.')
    grant = await store.exchangeCode({ code, clientId, redirectUri, verifier, access, refresh })
  } else if (grantType === 'refresh_token') {
    const refreshToken = p.get('refresh_token') ?? ''
    if (!refreshToken) return oauthError('invalid_request', 'refresh_token is required.')
    grant = await store.refresh({ refreshToken, clientId, access, refresh })
  } else {
    return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token.')
  }
  // One answer for every reason (wrong, used, expired, revoked): nothing to probe.
  if (!grant.ok) return oauthError('invalid_grant', 'The code or refresh token is not valid any more. Connect again.')
  return json(200, { access_token: access, token_type: 'Bearer', expires_in: grant.expires_in, refresh_token: refresh, scope: mcpScopeFor(grant.tools) }, NO_STORE)
}

export async function revoke(request: Request, store: Store): Promise<Response> {
  const p = await form(request)
  const value = p?.get('token')
  const clientId = p?.get('client_id')
  if (!value || !clientId) return oauthError('invalid_request', 'token and client_id are required.')
  await store.revokeToken(value, clientId)
  return new Response(null, { status: 200, headers: { ...OPEN_CORS, ...NO_STORE } })
}

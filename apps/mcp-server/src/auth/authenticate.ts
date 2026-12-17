// Bearer authentication for the MCP endpoint. Every request is checked against the database, so revoking access takes effect on the next call.
import type { Config } from '../config/env'
import type { Store } from './store'
import type { Principal } from './authorization'

export type Authentication =
  | { ok: true; principal: Principal }
  | { ok: false; status: 401 | 429; reason: string; headers: Record<string, string>; body: { error: string; error_description: string } }

const MESSAGES = {
  missing: 'Sign in to LifeTrack to use this server.',
  invalid: 'The token is not valid.',
  expired: 'The token has expired.',
  revoked: 'Access for this connection was revoked.',
  disabled: 'MCP access is turned off for this account.',
}

export const resourceMetadataUrl = (config: Config) => `${config.publicUrl}/.well-known/oauth-protected-resource/mcp`

export async function authenticate(header: string | null, store: Store, config: Config): Promise<Authentication> {
  const challenge = (reason: keyof typeof MESSAGES): Authentication => {
    const parts = [`resource_metadata="${resourceMetadataUrl(config)}"`, 'scope="lifetrack.read lifetrack.write"']
    if (reason !== 'missing') parts.unshift('error="invalid_token"', `error_description="${MESSAGES[reason]}"`)
    return {
      ok: false, status: 401, reason,
      headers: { 'WWW-Authenticate': `Bearer ${parts.join(', ')}` },
      body: { error: reason === 'missing' ? 'unauthorized' : 'invalid_token', error_description: MESSAGES[reason] },
    }
  }

  const token = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '')?.[1]
  if (!token) return challenge('missing')
  // Only tokens this server issued for itself are accepted: a Supabase token, or anything else, is turned away without a database call.
  if (!/^lt_mcp_(at|pt)_[A-Za-z0-9_-]{40,60}$/.test(token)) return challenge('invalid')

  const result = await store.authenticate(token, config.rateLimitPerMin)
  if (!result.ok) {
    if (result.reason !== 'rate_limited') return challenge(result.reason)
    const wait = result.reset_at ? Math.max(1, Math.ceil((Date.parse(result.reset_at) - Date.now()) / 1000)) : 60
    return {
      ok: false, status: 429, reason: 'rate_limited', headers: { 'Retry-After': String(wait) },
      body: { error: 'rate_limited', error_description: `Too many requests. Try again in ${wait} seconds.` },
    }
  }
  return {
    ok: true,
    principal: {
      userId: result.user_id, connectionId: result.connection_id, clientId: result.client_id, clientName: result.name, tools: result.tools ?? [],
      expiresAt: result.expires_at,
    },
  }
}

// Connections, tokens and activity, through the functions of migration 0040. Only hashes of tokens and codes are ever sent to the database.
import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseService } from '../services/supabase.service'

export const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex')
export const s256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')
export const newSecret = (prefix: string) => prefix + randomBytes(32).toString('base64url')

export class StoreError extends Error {
  readonly code: string | undefined
  readonly rateLimited: boolean
  constructor(fn: string, error: { message?: string; code?: string }) {
    super(`${fn} failed: ${error.message ?? 'unknown database error'}`)
    this.name = 'StoreError'
    this.code = error.code
    this.rateLimited = /mcp_rate_limited|mcp_registration_full/.test(error.message ?? '')
  }
}

export interface RegisteredClient {
  client_id: string
  name: string
  redirect_uris: string[]
}
export type TokenGrant = { ok: true; expires_in: number; tools: string[] } | { ok: false }
export type AuthResult =
  | { ok: true; user_id: string; connection_id: string; client_id: string | null; name: string; tools: string[]; expires_at: number }
  | { ok: false; reason: 'invalid' | 'expired' | 'revoked' | 'disabled' | 'rate_limited'; reset_at?: string }

export interface ActivityEntry {
  userId: string
  connectionId: string
  clientName: string
  name: string
  kind: 'tool' | 'resource'
  operation: 'read' | 'write'
  status: 'ok' | 'denied' | 'error' | 'preview'
  errorCode?: string | null
  detail?: string
  durationMs: number
  requestId: string
}

export function createStore(supabase: SupabaseService) {
  const call = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await (await supabase.forServer()).rpc(fn, args)
    if (error) throw new StoreError(fn, error)
    return data as T
  }
  return {
    registerClient: (name: string, redirectUris: string[]) => call<string>('mcp_srv_register_client', { p_name: name, p_redirect_uris: redirectUris }),
    getClient: (clientId: string) => call<RegisteredClient | null>('mcp_srv_client', { p_client_id: clientId }),
    createAuthRequest: (r: { clientId: string; redirectUri: string; state: string | null; challenge: string; issuer: string }) =>
      call<string>('mcp_srv_auth_request', {
        p_client_id: r.clientId, p_redirect_uri: r.redirectUri, p_state: r.state, p_challenge: r.challenge, p_issuer: r.issuer,
      }),
    exchangeCode: (r: { code: string; clientId: string; redirectUri: string; verifier: string; access: string; refresh: string }) =>
      call<TokenGrant>('mcp_srv_exchange_code', {
        p_code_hash: sha256Hex(r.code), p_client_id: r.clientId, p_redirect_uri: r.redirectUri, p_challenge: s256(r.verifier),
        p_access_hash: sha256Hex(r.access), p_refresh_hash: sha256Hex(r.refresh),
      }),
    refresh: (r: { refreshToken: string; clientId: string; access: string; refresh: string }) =>
      call<TokenGrant>('mcp_srv_refresh', {
        p_refresh_hash: sha256Hex(r.refreshToken), p_client_id: r.clientId, p_access_hash: sha256Hex(r.access), p_new_refresh_hash: sha256Hex(r.refresh),
      }),
    revokeToken: (token: string, clientId: string) => call<null>('mcp_srv_revoke_token', { p_hash: sha256Hex(token), p_client_id: clientId }),
    authenticate: (token: string, limit: number) => call<AuthResult>('mcp_srv_authenticate', { p_hash: sha256Hex(token), p_limit: limit }),
    log: (e: ActivityEntry) =>
      call<null>('mcp_srv_log', {
        p_user: e.userId, p_connection: e.connectionId, p_client_name: e.clientName, p_name: e.name, p_kind: e.kind, p_operation: e.operation,
        p_status: e.status, p_error_code: e.errorCode ?? null, p_detail: e.detail ?? '', p_duration_ms: Math.round(e.durationMs), p_request_id: e.requestId,
      }),
    heartbeat: (publicUrl: string, version: string) => call<null>('mcp_srv_heartbeat', { p_public_url: publicUrl, p_version: version }),
  }
}
export type Store = ReturnType<typeof createStore>

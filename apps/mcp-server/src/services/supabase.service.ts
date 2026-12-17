// The two ways this server talks to the existing Supabase backend. Both go through PostgREST with a token made in auth/jwt.ts; there is no service-role key.
import { PostgrestClient } from '@supabase/postgrest-js'
import type { Config } from '../config/env'
import type { TokenSigner } from '../auth/jwt'

export interface ClientOptions {
  fetch?: typeof fetch
}

export interface SupabaseService {
  /** Acts as the person. `requestId` lands in their change history next to the source `api`. */
  forUser(userId: string, connectionId: string, requestId: string): Promise<PostgrestClient>
  /** Acts as `mcp_server`: may call the MCP bookkeeping functions, nothing else. */
  forServer(): Promise<PostgrestClient>
}

export function createSupabaseService(config: Config, signer: TokenSigner, options: ClientOptions = {}): SupabaseService {
  const baseFetch = options.fetch ?? fetch
  // Every call to the database gets the same deadline, so a stuck connection cannot hold a request open.
  const timedFetch: typeof fetch = (input, init) =>
    baseFetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(config.requestTimeoutMs)]) : AbortSignal.timeout(config.requestTimeoutMs) })

  const client = (token: string, extra: Record<string, string> = {}) =>
    new PostgrestClient(`${config.supabaseUrl}/rest/v1`, {
      headers: { apikey: config.anonKey, Authorization: `Bearer ${token}`, ...extra },
      fetch: timedFetch,
    })

  return {
    forUser: async (userId, connectionId, requestId) =>
      client(await signer.userToken(userId, connectionId), { 'x-lifetrack-source': 'api', 'x-request-id': requestId }),
    forServer: async () => client(await signer.serverToken()),
  }
}

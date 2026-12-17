// Short-lived Supabase tokens, made and used inside this server only. A client never sees one.
//  * userToken: `authenticated` with the person's id, so every read and write is checked by row-level security exactly like the web app's. It carries
//    no session id, so data behind the app lock or a module lock stays closed.
//  * serverToken: the `mcp_server` role (0040), which can run the MCP bookkeeping functions and cannot touch a table.
import { importJWK, SignJWT, type JWK } from 'jose'
import type { Config } from '../config/env'

const TTL_SECONDS = 120

export interface TokenSigner {
  userToken(userId: string, connectionId: string): Promise<string>
  serverToken(): Promise<string>
}

export function createSigner(config: Pick<Config, 'supabaseUrl' | 'jwtSecret' | 'jwtPrivateKey'>): TokenSigner {
  let key: Promise<{ key: Parameters<SignJWT['sign']>[0]; alg: string; kid?: string }> | null = null
  const load = async () => {
    if (config.jwtPrivateKey) {
      let jwk: JWK
      try {
        jwk = JSON.parse(config.jwtPrivateKey) as JWK
      } catch {
        throw new Error('SUPABASE_JWT_PRIVATE_KEY is not valid JSON (expected a private JWK).')
      }
      const alg = jwk.alg ?? (jwk.kty === 'RSA' ? 'RS256' : 'ES256')
      if (!jwk.kid) throw new Error('SUPABASE_JWT_PRIVATE_KEY needs a "kid" that matches the signing key in Supabase.')
      return { key: await importJWK(jwk, alg), alg, kid: jwk.kid }
    }
    return { key: new TextEncoder().encode(config.jwtSecret), alg: 'HS256' }
  }

  const sign = async (claims: Record<string, unknown>) => {
    key ??= load()
    const k = await key
    const now = Math.floor(Date.now() / 1000)
    return new SignJWT(claims)
      .setProtectedHeader({ alg: k.alg, typ: 'JWT', ...(k.kid ? { kid: k.kid } : {}) })
      .setIssuer(`${config.supabaseUrl}/auth/v1`)
      .setAudience('authenticated')
      .setIssuedAt(now)
      .setExpirationTime(now + TTL_SECONDS)
      .sign(k.key)
  }

  return {
    userToken: (userId, connectionId) => sign({ sub: userId, role: 'authenticated', lt_mcp: connectionId }),
    serverToken: () => sign({ role: 'mcp_server' }),
  }
}

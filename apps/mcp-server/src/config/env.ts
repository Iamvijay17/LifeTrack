// Configuration comes from the environment only, is validated once at start-up, and fails loudly: a server that is half configured must not start.
import { z } from 'zod'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
export const isLoopback = (url: URL) => LOOPBACK.has(url.hostname) || url.hostname.endsWith('.localhost')

/** https everywhere, plain http only on this computer. */
const secureUrl = z
  .url()
  .transform((s) => new URL(s))
  .refine((u) => u.protocol === 'https:' || (u.protocol === 'http:' && isLoopback(u)), 'must use https (http is allowed for localhost only)')

const list = z
  .string()
  .optional()
  .transform((s) => (s ?? '').split(',').map((v) => v.trim()).filter(Boolean))

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1')

const schema = z
  .object({
    SUPABASE_URL: secureUrl,
    SUPABASE_ANON_KEY: z.string().min(20, 'is missing or too short'),
    SUPABASE_JWT_SECRET: z.string().min(32, 'is too short').optional(),
    SUPABASE_JWT_PRIVATE_KEY: z.string().optional(),
    MCP_PUBLIC_URL: secureUrl.refine((u) => u.pathname === '/' && !u.search && !u.hash, 'must be an origin only, without a path (https://mcp.example.com)'),
    APP_URL: secureUrl,
    PORT: z.coerce.number().int().min(0).max(65535).default(8787),
    HOST: z.string().default('127.0.0.1'),
    MCP_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(600).default(60),
    MCP_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
    MCP_ALLOWED_ORIGINS: list,
    TRUST_PROXY: bool,
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  .refine((e) => e.SUPABASE_JWT_SECRET || e.SUPABASE_JWT_PRIVATE_KEY, {
    message: 'set SUPABASE_JWT_SECRET or SUPABASE_JWT_PRIVATE_KEY (needed to act as the signed-in person, under row-level security)',
    path: ['SUPABASE_JWT_SECRET'],
  })

export interface Config {
  supabaseUrl: string
  anonKey: string
  jwtSecret?: string
  jwtPrivateKey?: string
  /** Origin of this server as clients reach it, without a trailing slash. */
  publicUrl: string
  /** The MCP endpoint, which is also the OAuth resource identifier. */
  resource: string
  /** The LifeTrack web app, without a trailing slash (it may live under a path). */
  appUrl: string
  port: number
  host: string
  rateLimitPerMin: number
  requestTimeoutMs: number
  allowedOrigins: string[]
  trustProxy: boolean
  logLevel: 'debug' | 'info' | 'warn' | 'error'
}

const trim = (u: URL) => u.href.replace(/\/+$/, '')
// ChatGPT and Claude are the web clients people connect; server-to-server requests send no Origin at all.
const DEFAULT_ORIGINS = ['https://chatgpt.com', 'https://claude.ai']

/** Fail at startup, not on the first request. The key itself is never repeated in the message. */
function checkPrivateKey(value: string) {
  let jwk: { kty?: unknown; kid?: unknown; d?: unknown }
  try {
    jwk = JSON.parse(value)
  } catch {
    throw new Error('Invalid MCP server configuration:\n  SUPABASE_JWT_PRIVATE_KEY: not valid JSON (expected a private JWK)')
  }
  if (typeof jwk?.kty !== 'string' || typeof jwk.kid !== 'string' || typeof jwk.d !== 'string')
    throw new Error('Invalid MCP server configuration:\n  SUPABASE_JWT_PRIVATE_KEY: needs "kty", "kid" and the private part "d"')
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // An empty line in a .env file ("KEY=") means "not set".
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''))
  const parsed = schema.safeParse(present)
  if (!parsed.success) {
    // Names and reasons only: a rejected value may be a secret.
    throw new Error('Invalid MCP server configuration:\n' + parsed.error.issues.map((i) => `  ${i.path.join('.') || '(env)'}: ${i.message}`).join('\n'))
  }
  const e = parsed.data
  if (e.SUPABASE_JWT_PRIVATE_KEY) checkPrivateKey(e.SUPABASE_JWT_PRIVATE_KEY)
  return {
    supabaseUrl: trim(e.SUPABASE_URL),
    anonKey: e.SUPABASE_ANON_KEY,
    jwtSecret: e.SUPABASE_JWT_SECRET,
    jwtPrivateKey: e.SUPABASE_JWT_PRIVATE_KEY,
    publicUrl: e.MCP_PUBLIC_URL.origin,
    resource: `${e.MCP_PUBLIC_URL.origin}/mcp`,
    appUrl: trim(e.APP_URL),
    port: e.PORT,
    host: e.HOST,
    rateLimitPerMin: e.MCP_RATE_LIMIT_PER_MIN,
    requestTimeoutMs: e.MCP_REQUEST_TIMEOUT_MS,
    allowedOrigins: [...new Set([e.MCP_PUBLIC_URL.origin, e.APP_URL.origin, ...(e.MCP_ALLOWED_ORIGINS.length ? e.MCP_ALLOWED_ORIGINS : DEFAULT_ORIGINS)])],
    trustProxy: e.TRUST_PROXY,
    logLevel: e.LOG_LEVEL,
  }
}

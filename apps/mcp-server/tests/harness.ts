// The real server, the real MCP client and the real migrations; only PostgREST is stood in for (tests/postgrest.ts). Nothing leaves this process
// except loopback HTTP, and no real project is involved.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { AddressInfo } from 'node:net'
import { createDb } from '../../../supabase/tests/pglite/helpers'
import { MCP_TOOL_NAMES } from '@lifetrack/core/mcpCatalog'
import { loadConfig } from '../src/config/env'
import { createApp, type App } from '../src/server'
import { serve } from '../src/http/node'
import { createLogger } from '../src/utils/logger'
import { postgrestEmulator } from './postgrest'

export const SECRET = 'test-only-jwt-secret-0123456789abcdef0123456789'
export const ALL_TOOLS = MCP_TOOL_NAMES
export type Era = 'legacy' | 'modern'

export async function startHarness(env: Record<string, string> = {}) {
  const db = await createDb()
  const emulator = postgrestEmulator(db.db, SECRET)
  const logs: string[] = []

  let app: App
  const holder = { fetch: (r: Request, o?: { ip?: string }) => app.fetch(r, o) } as App
  // Listen first to learn the port, then build the app for that address.
  let config = loadConfig({
    SUPABASE_URL: 'http://localhost:54321', SUPABASE_ANON_KEY: 'test-anon-key-000000000000', SUPABASE_JWT_SECRET: SECRET,
    MCP_PUBLIC_URL: 'http://127.0.0.1:1', APP_URL: 'http://localhost:5173',
  })
  const logger = createLogger('debug', (line) => logs.push(line))
  const server = serve(holder, config, logger)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  Object.assign(config, loadConfig({
    SUPABASE_URL: 'http://localhost:54321', SUPABASE_ANON_KEY: 'test-anon-key-000000000000', SUPABASE_JWT_SECRET: SECRET,
    MCP_PUBLIC_URL: url, APP_URL: 'http://localhost:5173', MCP_RATE_LIMIT_PER_MIN: '600', ...env,
  }))
  app = createApp(config, { fetch: emulator.fetch, logger })

  let people = 0
  const clients: Client[] = []

  async function person(options: { enable?: boolean } = {}) {
    const id = await db.newUser(`person${++people}-${Math.random().toString(36).slice(2, 8)}@example.com`)
    const rpc = async <T>(sql: string, params: unknown[] = []): Promise<T> => db.asUser(id, async (q) => (await q(sql, params)).rows[0].r as T)
    if (options.enable !== false) await rpc('select public.mcp_set_enabled(true) as r')
    return {
      id,
      rpc,
      /** A personal access token allowing `tools`. */
      token: async (tools: string[] = ALL_TOOLS, name = 'Test client') =>
        (await rpc<{ token: string; id: string }>('select public.mcp_create_token($1, $2, 30) as r', [name, tools])),
      insert: async (table: string, row: Record<string, unknown>) =>
        db.asUser(id, async (q) => {
          const columns = Object.keys(row)
          const result = await q(`insert into public.${table} (${columns.join(',')}) values (${columns.map((_, i) => `$${i + 1}`).join(',')}) returning *`, Object.values(row))
          return result.rows[0]
        }),
      rows: async (sql: string, params: unknown[] = []) => db.asUser(id, async (q) => (await q(sql, params)).rows),
    }
  }

  async function connect(token: string, era: Era = 'modern') {
    const client = new Client(
      { name: 'lifetrack-tests', version: '1.0.0' },
      era === 'modern' ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : {},
    )
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
    clients.push(client)
    return client
  }

  /** Call a tool and unpack the answer. */
  async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args })
    const text = (result.content as { type: string; text: string }[])[0]?.text ?? ''
    return { error: result.isError === true, text, data: (result.structuredContent ?? {}) as Record<string, any> }
  }

  return {
    db, app, config, url, logs, emulator, person, connect, call,
    close: async () => {
      await Promise.all(clients.map((c) => c.close().catch(() => {})))
      await app.close()
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      await db.db.close()
    },
  }
}
export type Harness = Awaited<ReturnType<typeof startHarness>>

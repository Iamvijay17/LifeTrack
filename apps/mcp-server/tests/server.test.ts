import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MCP_TOOL_NAMES } from '@lifetrack/core/mcpCatalog'
import { loadConfig } from '../src/config/env'
import { VERSION } from '../src/version'
import { PROMPT_NAMES } from '../src/prompts/productivity.prompts'
import { RESOURCES } from '../src/resources/lifetrack.resources'
import { startHarness, type Harness } from './harness'

let h: Harness
beforeAll(async () => { h = await startHarness() })
afterAll(async () => { await h.close() })

describe('startup and configuration', () => {
  const good = {
    SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'a'.repeat(30), SUPABASE_JWT_SECRET: 's'.repeat(40),
    MCP_PUBLIC_URL: 'https://mcp.example.com', APP_URL: 'https://app.example.com/',
  }
  it('loads a complete configuration and derives the resource address', () => {
    const c = loadConfig(good)
    expect(c.resource).toBe('https://mcp.example.com/mcp')
    expect(c.appUrl).toBe('https://app.example.com')
    expect(c.host).toBe('127.0.0.1')
    expect(c.allowedOrigins).toContain('https://chatgpt.com')
  })
  it.each([
    ['plain http on a public address', { MCP_PUBLIC_URL: 'http://mcp.example.com' }],
    ['a path on the public address', { MCP_PUBLIC_URL: 'https://example.com/mcp' }],
    ['no signing key', { SUPABASE_JWT_SECRET: '' }],
    ['no anon key', { SUPABASE_ANON_KEY: '' }],
  ])('refuses %s', (_name, override) => {
    expect(() => loadConfig({ ...good, ...override })).toThrow(/Invalid MCP server configuration/)
  })
  it('never repeats a rejected value in the error', () => {
    try {
      loadConfig({ ...good, SUPABASE_JWT_SECRET: 'short-secret-value' })
    } catch (e) {
      expect((e as Error).message).not.toContain('short-secret-value')
    }
  })
  it('keeps the version in step with package.json', () => {
    expect(VERSION).toBe(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
  })
  it('answers the health check', async () => {
    const res = await fetch(`${h.url}/health`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ status: 'ok', transport: 'streamable-http' })
  })
  it('answers a monitor that asks with HEAD', async () => {
    const res = await fetch(`${h.url}/health`, { method: 'HEAD' })
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('')
  })
  it('serves the logo without a sign-in', async () => {
    for (const path of ['/favicon.ico', '/icon.png']) {
      const res = await fetch(`${h.url}${path}`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
      const bytes = new Uint8Array(await res.arrayBuffer())
      expect([...bytes.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47])
    }
    const svg = await fetch(`${h.url}/icon.svg`)
    expect(svg.headers.get('content-type')).toBe('image/svg+xml')
    expect(await svg.text()).toContain('<svg')
  })
  it('records a heartbeat the app can read', async () => {
    await h.app.store.heartbeat(h.url, VERSION)
    const me = await h.person()
    const rows = await me.rows('select public_url, transport from public.mcp_server_status')
    expect(rows).toEqual([{ public_url: h.url, transport: 'streamable-http' }])
  })
  it('refuses oversized bodies and unknown paths', async () => {
    const big = await fetch(`${h.url}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'x'.repeat(70_000) })
    expect(big.status).toBe(413)
    expect((await fetch(`${h.url}/nope`)).status).toBe(404)
  })
})

describe.each(['modern', 'legacy'] as const)('MCP over Streamable HTTP (%s protocol)', (era) => {
  it('initialises and lists tools, resources and prompts', async () => {
    const me = await h.person()
    const client = await h.connect((await me.token()).token, era)
    expect(client.getServerVersion()).toMatchObject({ name: 'lifetrack', version: VERSION })

    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual([...MCP_TOOL_NAMES].sort())
    for (const tool of tools) {
      expect(tool.inputSchema.type, tool.name).toBe('object')
      expect(typeof tool.annotations?.readOnlyHint, tool.name).toBe('boolean')
    }
    expect(tools.find((t) => t.name === 'get_goals')?.annotations?.readOnlyHint).toBe(true)
    expect(tools.find((t) => t.name === 'add_expense')?.annotations?.readOnlyHint).toBe(false)

    const { resources } = await client.listResources()
    expect(resources.map((r) => r.uri).sort()).toEqual(RESOURCES.map((r) => r.uri).sort())
    const { prompts } = await client.listPrompts()
    expect(prompts.map((p) => p.name).sort()).toEqual([...PROMPT_NAMES].sort())
  })

  it('returns prompts that name real tools', async () => {
    const me = await h.person()
    const client = await h.connect((await me.token()).token, era)
    for (const name of PROMPT_NAMES) {
      const prompt = await client.getPrompt({ name, arguments: {} })
      const text = (prompt.messages[0].content as { text: string }).text
      const mentioned = text.match(/\b(get|add|create|update|log|complete)_[a-z_]+/g) ?? []
      expect(mentioned.length, name).toBeGreaterThan(0)
      for (const tool of mentioned) expect(MCP_TOOL_NAMES, `${name} mentions ${tool}`).toContain(tool)
    }
  })

  it('reads every resource with the person’s own data', async () => {
    const me = await h.person()
    await me.insert('goals', { title: `Mine ${era}` })
    const client = await h.connect((await me.token()).token, era)
    for (const r of RESOURCES) {
      const result = await client.readResource({ uri: r.uri })
      const body = JSON.parse((result.contents[0] as { text: string }).text)
      expect(body, r.uri).toBeTypeOf('object')
      if (r.uri === 'lifetrack://goals/active') expect(body.goals.map((g: any) => g.title)).toEqual([`Mine ${era}`])
    }
  })
})

# LifeTrack MCP server

A [Model Context Protocol](https://modelcontextprotocol.io) server that lets an external AI client read and, when you allow it, change **your own** LifeTrack data. It is an integration layer only: it calls no AI model or AI service.

The full guide, including Supabase setup, deployment, ChatGPT, the tool reference, security and troubleshooting, is in **[docs/MCP.md](../../docs/MCP.md)**.

- Transport: Streamable HTTP at `/mcp`
- Sign-in: its own OAuth 2.1 server (consent happens in the LifeTrack web app), or a personal access token
- 38 tools (28 read, 10 write), 6 resources, 6 prompts
- Runs as one long-lived Node process (Node 20 or newer). **Run one instance.**
- Not yet proven against a real Supabase project or a real ChatGPT workspace

## Quick start

Before starting, run `supabase/migrations/0040_mcp_server.sql` in the Supabase SQL editor (**never** `supabase db push` on this project). Use a test project for local work.

From the repository root:

```bash
npx --yes pnpm@10.28.0 install
```

```bash
cp apps/mcp-server/.env.example apps/mcp-server/.env
```

Fill in `apps/mcp-server/.env`, then:

```bash
npx --yes pnpm@10.28.0 --filter @lifetrack/mcp-server dev
```

```bash
curl http://localhost:8787/health
```

## Scripts

| Script | Does |
| --- | --- |
| `dev` | Runs `src/index.ts` with reload, reading `apps/mcp-server/.env` |
| `build` | Bundles the server and the shared packages into `dist/server.mjs` |
| `start` | Runs `dist/server.mjs`. It does **not** read `.env`: set the variables in the environment |
| `typecheck` | `tsc --noEmit` |
| `test` / `test:coverage` | Vitest: the real server, MCP client and migrations, with an in-memory Postgres |

Run one with `npx --yes pnpm@10.28.0 --filter @lifetrack/mcp-server <script>`.

## Layout

| Path | What is there |
| --- | --- |
| `src/index.ts`, `src/server.ts`, `src/http/` | Start-up, heartbeat, routes, Node HTTP |
| `src/config/env.ts` | Environment variables, validated at start |
| `src/auth/` | OAuth endpoints, bearer authentication, database tokens |
| `src/tools/` | The tools; `registry.ts` is the one path every call goes through |
| `src/resources/`, `src/prompts/` | Resources and prompts |
| `src/services/` | Data access, confirmations, Supabase clients |
| `../../packages/core/src/mcpCatalog.js` | Tool list shared with the web app's permission screens |

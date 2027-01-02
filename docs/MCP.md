# LifeTrack MCP server

`apps/mcp-server` lets an external AI client (ChatGPT, Claude, MCP Inspector and other [Model Context Protocol](https://modelcontextprotocol.io) clients) read a person's **own** LifeTrack data and, when they allow it, change it. It is an integration layer, not a chatbot: LifeTrack calls no AI model and no AI service.

**Status.** The code is tested against the real database migrations in an in-memory Postgres, with a stand-in for Supabase's REST layer and the official MCP client. On 2026-12-17 it was hosted on Render from the Docker image, with migration `0040_mcp_server.sql` on the production Supabase project, and used from a personal ChatGPT account: read tools, and one write (`log_water`) checked in the database. A Claude account, MCP Inspector and a ChatGPT Business or Enterprise workspace have **not** been tried.

Contents: [Architecture](#architecture) · [Installation](#installation) · [Environment variables](#environment-variables) · [Supabase](#supabase-configuration) · [OAuth](#oauth-configuration) · [Local development](#local-development) · [Inspector](#testing-with-mcp-inspector) · [Deployment](#deployment-and-https) · [ChatGPT and other clients](#connecting-chatgpt-and-other-clients) · [Reference](#reference) · [Security](#security) · [Troubleshooting](#troubleshooting) · [Remaining manual setup](#remaining-manual-setup)

## Architecture

```
AI client ──https──▶ MCP server (Node, one instance) ──https──▶ Supabase REST (PostgREST) ──▶ Postgres + row-level security
    │                        │                                          ▲
    │                        └─ redirects to consent ─┐                 │
    └──────────── browser ────────────────────────────▶ LifeTrack web app (Vercel) ── signed-in, unlocked session
```

- **Separate process.** The web app stays on Vercel. The MCP server is a long-running Node process that you host yourself. The two do not call each other: they meet in the database.
- **Transport.** Streamable HTTP at `/mcp`. Each request is authenticated on its own; nothing about a person is kept between requests.
- **Sign-in.** The server is its own OAuth 2.1 authorization server. Signing in and approving happen in the web app at `/mcp/authorize`. Its tokens are random strings that work only at this server.
- **Data access.** For each request the server signs a 2-minute database token for that person (role `authenticated`), so row-level security applies as it does in the web app. Bookkeeping (clients, tokens, activity) uses the role `mcp_server`, which can run a fixed set of functions and has no table access. No service-role key is used.
- **Same rules as the app.** Reads and writes go through the shared packages (`@lifetrack/data`, `core`, `schemas`), so figures match the dashboards and writes are validated the same way.
- **Web app.** **Settings → Integrations → MCP Server** (`/integrations/mcp`): an off-by-default switch, connections and tokens, per-tool permissions, an activity log and a connection guide.

## Installation

You need Node 20 or newer, a Supabase project with LifeTrack's migrations, and the LifeTrack web app pointed at the same project. Commands run from the repository root.

```bash
npx --yes pnpm@10.28.0 install
```

```bash
npx --yes pnpm@10.28.0 --filter @lifetrack/mcp-server build
```

The build produces `apps/mcp-server/dist/server.mjs`, one file that runs without `node_modules`.

## Environment variables

Start from [`apps/mcp-server/.env.example`](../apps/mcp-server/.env.example). The server validates these once at start and exits if something is wrong. An empty value means "not set".

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `SUPABASE_URL` | yes | | Project URL. `https`, or `http` on localhost |
| `SUPABASE_ANON_KEY` | yes | | Anon / publishable key (at least 20 characters) |
| `SUPABASE_JWT_SECRET` | one of these two | | The project's legacy JWT secret (at least 32 characters) |
| `SUPABASE_JWT_PRIVATE_KEY` | one of these two | | Private signing key as JWK JSON with a `kid`. Used if both are set |
| `MCP_PUBLIC_URL` | yes | | Origin where clients reach this server, without a path. `https`, or `http` on localhost |
| `APP_URL` | yes | | Address of the LifeTrack web app (may include a path). `https`, or `http` on localhost |
| `PORT` | no | `8787` | Listening port |
| `HOST` | no | `127.0.0.1` | Listening address. `0.0.0.0` in a container |
| `MCP_RATE_LIMIT_PER_MIN` | no | `60` | Requests per minute per connection (1–600) |
| `MCP_REQUEST_TIMEOUT_MS` | no | `20000` | Time limit for a tool call and each database request (1000–120000) |
| `MCP_ALLOWED_ORIGINS` | no | `https://chatgpt.com,https://claude.ai` | Browser origins allowed on `/mcp`, comma separated. Replaces the default. `MCP_PUBLIC_URL` and `APP_URL` are always allowed |
| `TRUST_PROXY` | no | `false` | `true`/`false`/`1`/`0`. Take the caller's address from the last `X-Forwarded-For` entry |
| `LOG_LEVEL` | no | `info` | `debug`, `info`, `warn`, `error` |

`localhost` here means `localhost`, `127.0.0.1`, `[::1]` or a name ending in `.localhost`.

## Supabase configuration

### 1. Run the migration

Open **SQL Editor** in the Supabase dashboard, paste [`supabase/migrations/0040_mcp_server.sql`](../supabase/migrations/0040_mcp_server.sql) and run it once.

> **Never run `supabase db push` on this project.** Use the SQL editor.

- It needs `0012_security.sql` and `0027_platform.sql` first and stops with a message if they are missing. The tools read tables from later migrations too, so the database should have **every** migration up to `0040`.
- It only adds things (the `mcp_server` role, `mcp_*` tables and functions) and can be run again.
- A brand-new project can run `supabase/setup-all.sql` instead, which includes it.

To check it ran (expect one row, then nine):

```sql
select rolname from pg_roles where rolname = 'mcp_server';
select proname from pg_proc where proname like 'mcp\_srv\_%' order by 1;
```

### 2. Get the keys

- `SUPABASE_URL` and `SUPABASE_ANON_KEY`: the project URL and the **anon / publishable** key, as used by the web app.
- A signing key, **one** of:
  - **Legacy JWT secret** (`SUPABASE_JWT_SECRET`), from the project's [JWT settings](https://supabase.com/dashboard/project/_/settings/jwt). It works only while Supabase still accepts it: if you revoke it, switch to the next option.
  - **Your own signing key** (`SUPABASE_JWT_PRIVATE_KEY`). Supabase does not let you export a key it generated, so create one with `supabase gen signing-key --algorithm ES256`, import it as a standby key on the JWT signing keys page, then **Rotate key** to make it current. Keep the private JSON, on one line, for the server. Rotating changes how your whole project signs sign-ins: read [Supabase's signing keys guide](https://supabase.com/docs/guides/auth/signing-keys) first.

Do **not** give this server the service-role key; it has no setting for it. Note that the JWT secret or private key is just as powerful (see [Security](#security)).

## OAuth configuration

There is nothing to configure in Supabase Auth and no OAuth app to create. Set these two correctly:

- `MCP_PUBLIC_URL`: the issuer, and `MCP_PUBLIC_URL/mcp` is the protected resource.
- `APP_URL`: where `/authorize` sends the browser (`APP_URL/mcp/authorize`). That web app must use the same Supabase project.

What the server supports:

| | |
| --- | --- |
| Grant | Authorization code with PKCE (S256 required), and refresh token |
| Clients | Public only, no client secret. Dynamic client registration (RFC 7591). Client ID Metadata Documents are **not** supported |
| Redirect URIs | `https`, or `http` on `localhost`/`127.0.0.1`/`[::1]` (any port). Custom schemes such as `myapp://` are refused |
| Discovery | `/.well-known/oauth-protected-resource[/mcp]`, `/.well-known/oauth-authorization-server[/mcp]` |
| Other | Revocation (RFC 7009), issuer in the response (RFC 9207), resource indicators (RFC 8707) |
| Scopes | `lifetrack.read`, `lifetrack.write`, `offline_access` advertised. **Permissions come from what the person ticks**, not from requested scopes |

Flow: the client registers → opens `/authorize` → LifeTrack shows the app's name and return host → the person, signed in and unlocked, chooses tools (all read tools are pre-ticked, no write tool) → a one-time code goes back → `/token` issues tokens.

| Item | Lifetime |
| --- | --- |
| Consent request | 10 minutes |
| Authorization code | 2 minutes, single use |
| Access token | 1 hour |
| Refresh token | 30 days, rotated on each use; reusing one cuts the connection's tokens |
| Personal access token | 1–365 days (the app offers 7, 30, 90, 365), at most 10 active |

**Personal access tokens** are for clients that take a bearer header. Create one under **MCP Server → Connections → New token**. It is shown once; only its hash is stored.

## Local development

1. Use a **separate test Supabase project**. A server writes its address into the database it points at (the heartbeat the app shows). One on a `localhost` address does not do this against a hosted project (it logs a warning), so its **Running** badge stays off there.
2. Run migrations on that project, then `cp apps/mcp-server/.env.example apps/mcp-server/.env` and fill it in (`MCP_PUBLIC_URL=http://localhost:8787`, `APP_URL=http://localhost:5173`).
3. Start the web app against the same test project (`apps/web/.env.local`):

   ```bash
   npx --yes pnpm@10.28.0 dev
   ```

4. In another terminal, start the server:

   ```bash
   npx --yes pnpm@10.28.0 --filter @lifetrack/mcp-server dev
   ```

5. Check it, then turn on **Settings → Integrations → MCP Server** in the web app:

   ```bash
   curl http://localhost:8787/health
   ```

Use the same spelling (`localhost` or `127.0.0.1`) in `MCP_PUBLIC_URL` and in the client.

Tests and types (no Supabase project needed):

```bash
npx --yes pnpm@10.28.0 --filter @lifetrack/mcp-server test
```

```bash
npx --yes pnpm@10.28.0 --filter @lifetrack/mcp-server typecheck
```

**Never expose a local development server to the internet without protection.** A tunnel makes it public. If you must use one, point it at a test project with test data only, set `MCP_PUBLIC_URL` to the tunnel's `https` origin, and stop it when you are done.

## Testing with MCP Inspector

These commands follow the [Inspector documentation](https://modelcontextprotocol.io/docs/tools/inspector/web); they have not been run against this server. The Inspector may need a newer Node than the server does.

**Web UI.** Start it, then open the URL it prints:

```bash
npx @modelcontextprotocol/inspector
```

Add a server with transport **Streamable HTTP** and URL `http://localhost:8787/mcp`. Then either:

- **Token:** add the header `Authorization: Bearer <your token>`, or
- **OAuth:** connect without a header and follow the sign-in. The Inspector's loopback callback address is accepted.

**Command line**, with a personal access token in `LT_TOKEN`:

```bash
npx @modelcontextprotocol/inspector --cli --server-url http://localhost:8787/mcp --transport http --header "Authorization: Bearer $LT_TOKEN" --method tools/list
```

If a browser-side request gets `403 forbidden_origin`, add the Inspector's origin to `MCP_ALLOWED_ORIGINS` (keeping the defaults you want).

## Deployment and HTTPS

Host it anywhere that runs a **long-lived** Node process or a container. It is not a serverless function: it keeps a heartbeat and some limits in memory.

- **Run exactly one instance.** Single-use of confirmation tokens and the per-IP limits are held in memory. A restart clears them. (The per-connection limit is in the database.)
- **HTTPS is required.** The server speaks plain HTTP, so put a reverse proxy or a platform with TLS in front. It refuses to start with a public `http` address.
- **Its own host name.** `MCP_PUBLIC_URL` cannot have a path, so give it a domain or subdomain of its own, for example `https://mcp.example.com`.
- Set `HOST=0.0.0.0` when the proxy is not on the same machine or the server is in a container. Set `PORT` if your platform requires one.
- The `Host` header that reaches the server must be the public host name (pass the original through) or `localhost`; anything else gets `403` on every route except `/health`. The proxy should not buffer or cache `/mcp`.
- Set `TRUST_PROXY=true` only behind **one** proxy that appends to `X-Forwarded-For`. Without it behind a proxy, all callers share one address and one set of per-IP limits.
- Health check: `GET /health` (`HEAD` answers too, for uptime monitors). It shows that the process is up, not that the database is reachable. The app's **Running** badge is the database check (heartbeat every minute; "Not responding" after 3).
- One server per Supabase project: the status shown in the app is a single row.

Without a container (`start` does not read `.env`; set the variables in the host's environment):

```bash
node apps/mcp-server/dist/server.mjs
```

With the [Dockerfile](../apps/mcp-server/Dockerfile), from the repository root. Render built and ran this image on 2026-12-17. Every pull request builds it, starts it with
made-up settings and asks `/health` (*MCP server image* in `ci.yml`).

```bash
docker build -f apps/mcp-server/Dockerfile -t lifetrack-mcp .
```

```bash
docker run --env-file /path/to/mcp.env -p 127.0.0.1:8787:8787 lifetrack-mcp
```

Docker's `--env-file` does not remove quotes, so write `SUPABASE_JWT_PRIVATE_KEY` without them there. Keep that file outside the repository.

The web app needs no new environment variable; deploy it so that `/integrations/mcp` and `/mcp/authorize` exist.

## Connecting ChatGPT and other clients

First turn on **MCP Server** in LifeTrack. The server must be at a public `https` address: **ChatGPT cannot reach localhost.**

### ChatGPT

OpenAI [documents custom MCP servers](https://help.openai.com/en/articles/12584461) for **ChatGPT Business and Enterprise/Edu workspaces on the web**. A personal account shown as Free also offered **Add custom MCP server** and completed the connection on 2026-12-17; do not count on it for every account. A workspace admin may need to grant permission (Enterprise/Edu: **Create plugins with MCPs**), and only admins and owners publish to the workspace. OpenAI changes these screens; the steps below are as documented in December 2026 and the connection (steps 1–5) has been tried with this server.

1. Open <https://chatgpt.com/plugins>, select the plus button, then **Add custom MCP server**.
2. Name it. Under **Connection**, enter `https://<your server>/mcp` (include `/mcp`).
3. Choose **OAuth**. If asked how to register the client, use dynamic client registration.
4. Read the risk warning, accept it and create the plugin.
5. Sign in to LifeTrack when asked, choose what it may do, and approve.
6. Install the plugin, start a new chat and mention it with `@`.

### Claude Code (token)

```bash
claude mcp add --transport http lifetrack https://mcp.example.com/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

### Other clients

Any client with Streamable HTTP can use the same URL, with OAuth (redirect rules above) or a bearer token.

## Reference

### Permissions

Each tool is allowed or not, per connection; changes apply from the next request. Overviews and trends include a module's figures only if the connection has at least one **read** tool of that module, and list what was left out in `not_included`. Allowing any one Finance read tool therefore also puts finance totals into the dashboard overview. The daily score appears only when Goals, Habits, Career and Health can all be read.

`*` marks a required argument. Dates are `YYYY-MM-DD` in the person's time zone, months `YYYY-MM`, times 24-hour `HH:MM`, amounts in major units (at most 2 decimals) in their currency. Unknown arguments are refused. **W** marks a tool that changes data.

### Dashboard

| Tool | | Arguments |
| --- | --- | --- |
| `get_dashboard_summary` | | none |
| `get_today_overview` | | none |
| `get_weekly_overview` | | `week_of`, `weeks_ago` (0–104) |
| `get_monthly_overview` | | `month` |

### Career & Learning

| Tool | | Arguments |
| --- | --- | --- |
| `get_career_progress` | | none |
| `get_study_history` | | `from`, `to` (default 30 days), `subject`, `limit` (1–200, default 50) |
| `add_study_session` | W | `minutes`* (0–1440; 0 only with `problems_solved`), `date` (not future), `subject`, `category` (needs `subject`), `goal`, `notes`, `problems_solved` |
| `get_learning_goals` | | none |
| `update_learning_goal_progress` | W | `goal_id`*, `progress`* (0–100). Only for goals measured by hand |
| `get_dsa_progress` | | none |
| `get_revision_topics` | | `days` (1–90, default 7) |
| `add_job_application` | W | `company`*, `job_title`*, `status` (default `interested`), `jd_url`, `location`, `salary_lpa`, `applied_date`, `followup_date`, `source`, `contact_person`, `resume_version`, `notes`, `add_another`. Needs Job Switch unlocked |

### Finance

All need Finance to be unlocked.

| Tool | | Arguments |
| --- | --- | --- |
| `get_finance_summary` | | `month` |
| `get_monthly_expenses` | | `month` |
| `get_transactions` | | `from`, `to` (default 30 days), `type` (`expense`, `income`, `savings`), `category`, `search`, `limit` (1–100, default 50) |
| `add_expense` | W, confirm | `amount`*, `category`* (an existing one), `date`, `payment_method`, `note`, `confirmation_token` |
| `update_transaction` | W, confirm | `transaction_id`*, `amount`, `category`, `date`, `payment_method`, `note`, `confirmation_token` |
| `get_budget_status` | | `month` |

`payment_method`: `Cash`, `UPI`, `Credit card`, `Debit card`, `Bank transfer`, `Other`.

**Money writes take two calls.** The first saves nothing and returns a preview and a `confirmation_token`. The second, with exactly the same arguments plus the token, saves. The token lasts 5 minutes, works once, and is bound to the person, the tool and the change (for an update, also to the record not having changed since).

### Sleep & Health

All need Sleep & Health to be unlocked. Answers carry a note that this is self-recorded data, not medical advice.

| Tool | | Arguments |
| --- | --- | --- |
| `get_sleep_history` | | `from`, `to` (default 14 days) |
| `get_sleep_summary` | | `days` (1–366, default 7) |
| `get_daily_health_log` | | `date` |
| `add_sleep_log` | W | `bedtime`*, `wake_time`*, `date` (wake-up date, not future), `quality` (1–5), `note` (added to the day's note), `overwrite` (required to replace logged sleep) |
| `get_activity_summary` | | `from`, `to` (default 7 days, at most 92). Workouts are left out if Gym & Fitness is locked |
| `update_sleep_log` | W | `date`* (wake-up date of a logged night), `bedtime`, `wake_time`, `quality`, `note` |
| `log_water` | W | `ml`* (1–5000, added to the day), `date`, `time`. Needs Nutrition unlocked |
| `update_water_entry` | W | `entry_id`* (from `water_entries` in `get_daily_health_log`), `ml`*, `time` |
| `update_daily_health` | W | `date`, `steps`, `weight_kg`, `mood`, `stress`, `motivation`, `wellbeing`, `energy` (1–5), `note`. Replaces only what is named |
| `log_workout` | W | `name`*, `date`, `kind`, `duration_minutes`, `cardio_minutes`, `cardio_distance_km`, `exercises` (`name`, `sets` of `reps` and `weight_kg`), `notes`, `add_another`. Needs Gym & Fitness unlocked |

### Habits & Routine

| Tool | | Arguments |
| --- | --- | --- |
| `get_habits` | | none |
| `get_habit_streaks` | | none |
| `get_daily_routine` | | `date` |
| `log_habit_completion` | W | `habit`* (name or id), `date` (not future), `status` (`done` default, `skipped`, `rest`) |
| `get_habit_history` | | `habit`, `days` (1–366, default 30) |
| `create_habit` | W | `name`*, `description`, `frequency` (`daily` default, `weekly`, `custom`), `days_of_week` (0 = Sunday), `weekly_target`, `start_date` |
| `update_habit` | W | `habit`* (name or id), `name`, `description`, `frequency`, `days_of_week`, `weekly_target` |

### Goals & Tasks

| Tool | | Arguments |
| --- | --- | --- |
| `get_goals` | | `status` (`active` default, `completed`, `archived`, `all`) |
| `create_goal` | W | `title`*, `category` (`Learning`, `Career`, `Fitness`, `Health`, `Finance`, `Personal`), `period` (`daily`, `weekly`, `monthly`, `yearly`), `due_date`, `start_date`, `target_hours`, `notes` |
| `update_goal_progress` | W | `goal_id`*, `progress` (0–100, hand-measured goals only), `status` (`active`, `completed`) |
| `get_pending_tasks` | | `due` (`all`, `today`, `overdue`, `upcoming`), `limit` (1–100, default 50) |
| `create_task` | W | `title`*, `due_date`, `priority` (`low`, `medium`, `high`, `urgent`), `category` (`Learning`, `Job Search`, `Gym`, `Health`, `Personal`, `Finance`, `Routine`, `Custom`), `notes`, `recurrence` (`none`, `daily`, `weekdays`, `weekly`, `monthly`, `yearly`), `recurrence_until`, `start_time`, `end_time`. Repeating and timed tasks need `due_date` |
| `complete_task` | W | `task_id`* |
| `update_task` | W | `task_id`*, `title`, `due_date`, `start_time`, `end_time`, `remove_time`, `priority`, `category`, `notes`. Open tasks only |

### Analytics & Time Audit

| Tool | | Arguments |
| --- | --- | --- |
| `get_time_audit` | | `from`, `to` (default 7 days, at most 92) |
| `get_productivity_trends` | | `days` (3–62, default 14) |
| `get_weekly_comparison` | | `week_of` |
| `get_monthly_comparison` | | `month` |
| `get_goal_completion_rate` | | none |

There are no delete tools. The daily routine is what these records add up to: rearrange it with `update_task`, `create_habit` and `update_habit`. Calendar events and the weekly workout plan cannot be edited.

### Resources

Each is one tool called with its default arguments and needs that tool's permission. All are `application/json`.

| URI | Tool |
| --- | --- |
| `lifetrack://dashboard/today` | `get_today_overview` |
| `lifetrack://career/progress` | `get_career_progress` |
| `lifetrack://finance/monthly` | `get_finance_summary` |
| `lifetrack://habits/today` | `get_habits` |
| `lifetrack://sleep/summary` | `get_sleep_summary` |
| `lifetrack://goals/active` | `get_goals` |

### Prompts

Instructions for the client's own model. They grant nothing: the tools they name still need permission.

| Prompt | Argument |
| --- | --- |
| `daily_productivity_review` | none |
| `weekly_progress_review` | `week_of` |
| `monthly_finance_review` | `month` |
| `career_growth_review` | none |
| `habit_consistency_review` | none |
| `study_performance_review` | none |

### HTTP routes

| Route | Purpose |
| --- | --- |
| `/mcp` | MCP endpoint (bearer token) |
| `GET /health` | `{"status":"ok","version":…,"transport":"streamable-http"}` |
| `GET /` | One line of text |
| `GET /.well-known/oauth-protected-resource`, `…/mcp` | Resource metadata |
| `GET /.well-known/oauth-authorization-server`, `…/mcp` | Authorization server metadata |
| `POST /register` · `GET /authorize` · `POST /token` · `POST /revoke` | OAuth |

### Limits

| Limit | Value |
| --- | --- |
| Request body | 64 KiB |
| Per connection | `MCP_RATE_LIMIT_PER_MIN` (60) per minute |
| Per IP, per minute | registration 20, authorize 30, token and revoke 60, 30 rejections of the same token (that token waits), 600 rejected tokens in all (then every `/mcp` call from the address waits) |
| Whole server | 30 registrations per minute, 2000 registered clients (unused ones are cleared after a day) |
| Waiting consent requests per client | 50 |

## Security

**What an app can reach**

- Only the signed-in person's records (row-level security), and only the tools they ticked. Identity and permissions come from the token, never from tool arguments.
- MCP access is off until the person turns it on. Turning it off, revoking a connection or changing its tools takes effect on the next request. Turning it on, approving, creating or regenerating a token and changing permissions need an unlocked session; turning it off and revoking do not.
- **Locks.** A connected app never unlocks anything, and there is no override (by design).
  - **App lock** (whole app): of the data these tools reach, it closes **Finance**. Tasks, goals, habits, study, job search, sleep, health and time records **stay readable**.
  - **Module locks**: a locked Finance, Sleep & Health, Gym & Fitness or Job Switch module is closed. With Nutrition locked, drink entries are not read and the answer says so; the water total saved on a day's health log still is (unless Sleep & Health is locked too). Tasks, goals, habits, study and time records cannot be locked.
  - A tool about a locked module says so; an overview lists `locked_modules` so a gap is not read as "nothing there".
  - To cut off everything, turn MCP access off or revoke the connection.

**Data leaves LifeTrack.** Whatever a connected app reads is sent to that app's provider and handled under their terms. Give each app only what it needs.

> **For the owner to decide before release:** [`docs/legal/PRIVACY_POLICY.md`](legal/PRIVACY_POLICY.md) does not yet say that data a person lets a connected app read goes to that app's provider.

**Writes**

- Money changes need the two-step confirmation. It guarantees that what is saved is what was previewed. It **cannot prove a person saw the preview**: a client could make both calls itself.
- All other writes save on the first call. Grant write tools only to apps you trust to ask you first.
- Writes appear in the app's change history with source `api`.

**Prompt injection.** Titles and notes are returned as they are. The server tells clients to treat them as data, but it cannot make a model obey. A read-only connection limits the damage.

**The server itself**

- **Guard the JWT secret or private key like a service-role key.** Anyone holding it can sign a token for any user of the project. The server has no service-role setting, but this key is the thing to protect. Keep it in the host's secret store.
- Access, refresh and personal tokens and codes are stored only as SHA-256 hashes. No Supabase token is given to a client, and Supabase tokens are refused as bearer tokens.
- `/mcp` refuses other browser origins and unexpected `Host` headers. HSTS is sent when the public address is `https`.
- Logs go to stderr as JSON, without query strings, with token-like text redacted. Database details are not returned to clients.
- The **activity log** records the tool, client, read or write, outcome, duration and a request id. It never records arguments or results. Calls turned away before a tool runs (bad token, rate limit, arguments that fail the schema) are not listed. It is kept 90 days (pruned while the server runs) and can be cleared in the app.
- Anyone who can reach the server can register a client. Registration grants nothing. On the consent page, check the **return host**: the app chooses its own name.
- All signed-in users of the same Supabase project can read the server's public address and version (the status row).

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| `Invalid MCP server configuration` and the process exits | The named variables. A public address must be `https`; `MCP_PUBLIC_URL` must have no path |
| Log: `cannot reach the database…` | `SUPABASE_URL`, anon key, signing secret or key, and that `0040` ran. The detail follows in `error.message`. A bad private key shows up here, not at start |
| `dev` fails saying `.env` is not found | Create `apps/mcp-server/.env` |
| App shows **Not detected** / **Not responding** | The server is not running, cannot reach the database, or points at another project |
| App says the database has no MCP tables | Run `0040` in the SQL editor, then reload |
| `401` | No, expired or revoked token, or MCP access is off. Reconnect or make a new token |
| `403 forbidden_origin` | A browser origin not in the allow list: `MCP_ALLOWED_ORIGINS` |
| `403 Invalid Host` | The `Host` header does not match `MCP_PUBLIC_URL`: fix the variable or the proxy |
| `429` | Rate limit; wait for `Retry-After`. Behind a proxy, check `TRUST_PROXY` |
| `413` | Request body over 64 KiB |
| "This connection is not allowed to use …" | Tick the tool under **Permissions** |
| "… is locked in LifeTrack" | Expected while the lock is on |
| "That confirmation is not valid any more" | Expired, used, the arguments changed, or the server restarted. Ask for a new preview |
| Sign-in page: **Unknown application** / **Unrecognised return address** | Remove the connection in the client and add it again |
| Consent page: request no longer valid | Older than 10 minutes or already answered. Start again from the client |
| Turning access on, approving or creating a token says you do not have permission | With module locks on, the session must be unlocked. The consent page asks for the PIN, and the MCP Server page has an **Unlock** button |
| A connection shows **Authorised** but the client must sign in again | Refresh tokens expire after 30 days without use. Connect again |
| ChatGPT cannot connect | Public `https`, URL ends in `/mcp`, a Business or Enterprise/Edu workspace on the web |
| A client cannot register | Its redirect URI must be `https` or loopback `http` |

Every response has an `X-Request-Id`; it appears in the server log. `LOG_LEVEL=debug` logs one line per request.

## Remaining manual setup

1. Run `0040_mcp_server.sql` in the SQL editor of each Supabase project that will use it.
2. Deploy the web app with the MCP pages.
3. Choose a host and domain, set the environment variables (including the signing secret or key), and run one instance behind HTTPS.
4. Check `/health`, then that the app shows **Running** with the right endpoint.
5. Turn on MCP access, connect one client with read-only permissions, and try a locked module and a money write with test data.
6. Decide on the privacy policy wording (above) before others use it.
7. After an update that adds tools, redeploy the server and refresh the tool list in the client (ChatGPT: the plugin's settings, **Refresh tools**).
8. Verify what is still unproven if you rely on it: a ChatGPT Business or Enterprise workspace, a Claude account and MCP Inspector.

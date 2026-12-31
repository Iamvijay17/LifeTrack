# CI/CD map

| Workflow | Starts | What it proves | Run it locally |
|---|---|---|---|
| `ci.yml` (PR gate) | every PR, pushes to main | typecheck and lint of the whole repository, secrets scan, `setup-all.sql` and migration checks; all unit/component tests with coverage gates (the web's in a job of its own); RLS + real-PostgreSQL tests; Deno tests of the reminders and a `deno check` of every Edge Function; the MCP server's image, built and started; web build and bundle checks; Playwright in four parts; mobile bundle; which pages look different from `main` (see *The look*) | `pnpm verify` (+ `pnpm test:e2e`, `pnpm --filter @lifetrack/mobile export`) |
| `ci-backend.yml` | nightly, manual, PRs touching `supabase/**` / data layer | migrations on a real Supabase stack, RLS through the HTTP API, two-device Realtime sync | `supabase start`, then see *API-level RLS* in SETUP.md |
| `phone.yml` | nightly, manual, PRs touching `apps/mobile/**` | the phone app, built like a release, used on Android 11 and 14 (emulators) beside a local Supabase: signing in, every page, habits, tasks, reminders with the app closed, no connection; the home screen widget and a restart of the phone in jobs of their own. Not one of the checks a PR waits for: it takes about 40 minutes | see [`apps/mobile/e2e`](../apps/mobile/e2e/README.md) |
| `db-migrate.yml` | manual only | dry run, safety check, then apply to staging/production | docs/DEPLOY.md |
| `deploy-functions.yml` | manual only | runs the reminder Deno tests, then deploys all eight Edge Functions (`send-reminders`, `api`, `webhook-dispatch`, `run-automations`, `webauthn`, `device-key`, `google-integration`, `google-oauth-callback`) | docs/DEPLOY.md |

## Required status checks
Require one job of `ci.yml` in *Settings > Branches > Branch protection*: **`All checks passed`**. It waits for all the others and fails when one of them does, so the
list there does not have to follow when a job is split or renamed. Do **not** require *Backend (real Supabase stack)*
until it has been green for a while; it is slower and depends on the Supabase CLI image.

## How long it takes
A pull request waits for the slowest job. A test that waits for something that never comes costs every pull request its whole timeout: never `.catch(() => {})` a `findBy…` (nine of
these in one file took six minutes until December 2026). The log lists every test slower than 300 ms, and the time of each file.

## The look
On every pull request that can change the web app, the job *The look, compared with main* tells which pages look different.

- **What it does.** `scripts/look.sh` builds `main` and your change on one machine. It takes the same pictures of both (`apps/web/e2e/visual.spec.js`): nearly every
  page with the demo's data, on a laptop and a phone, dark and some in light, and also sign-in, an empty dashboard, a form and the command palette. Then it compares
  them pixel by pixel.
- **How to read it.** Open the job's *Summary*. It says "Every page looks the same" or lists the names, for example `phone-dark-health`. Below the list is a link to
  the pictures, three for each name: `1-before`, `2-after`, `3-difference` (what changed is red). They are kept for 7 days.
- **It never blocks.** A new look is no failure, and *All checks passed* does not wait for this job. It is red only when the pictures could not be taken, for example
  when a button that the tour clicks has a new name. The tour runs on `main` too, so a renamed button makes it red once, until the change is merged.
- **Run it yourself.** `scripts/look.sh origin/main`, with your change committed or not. It builds the app twice and takes some minutes, so a laptop gets warm. Port
  4173 has to be free. The pictures are then in `apps/web/test-results/look`.
- **What it does not see.** Dialogs and menus other than the ones above are not opened, and what moves is standing still. Every page is in the picture from top to bottom.
- **When it lists a page you did not touch.** Something on that page changes by itself: a clock, a random number, something still loading. Make it stand still in the
  spec. Do not make the comparison less strict.

## Secrets and variables
Only `android-release.yml` gets the Supabase service-role key, in the two steps that talk to Storage. Per-Environment values are listed in DEPLOY.md; `EXPO_TOKEN` in NATIVE.md.
Workflows request `contents: read` only, except `version-bump.yml`, which commits the new version.

## Dependencies
Dependabot opens grouped weekly PRs. Expo SDK packages and React are deliberately **ignored**: they must move together
(`npx expo install --check`, then the mobile tests and `expo export`). Upgrade them as one planned change.

## Pinning actions
A tag like `v7` can be moved to other code by whoever owns it. So a workflow that gets a secret or may write (`android-release`, `db-migrate`, `deploy-functions`, `version-bump`) names
each action by its full commit SHA, with the version behind it: `actions/checkout@3d3c42e… # v7.0.1`. `apps/web/tests/workflows.test.js` checks this, and that no pull request starts such a
workflow. Dependabot raises SHA and comment together. The other workflows have no secrets, may only read, and use major tags. The Supabase CLI is always the newest one: it comes from the
company that holds the database anyway.

## When CI fails
- *Typecheck / unit*: run the same command locally; the log names the file.
- *SQL drift*: run `pnpm sql:build` and commit `supabase/setup-all.sql`.
- *Function drift*: run `node scripts/sync-function-core.mjs` and commit `supabase/functions/_shared`.
- *Every function typechecks*: in the function's folder, `deno check --config deno.json index.ts`.
- *MCP server image*: `apps/mcp-server/Dockerfile` copies each package by name. A package the server has begun to use needs its `package.json` there, and its `src` if
  code from it runs (not for types).
- *Migration safety*: the migration drops or rewrites data. Make it additive, or review and add the allow marker (see DEPLOY.md).
- *RLS suite "has no ownership test"*: a new table or foreign key needs a fixture in `supabase/tests/pglite/fixtures.ts`.
- *Playwright*: download the `playwright-traces-<part>` artifact of the part that failed and open it with `npx playwright show-trace`.
  To run the same part here: `pnpm test:e2e --shard=<part>/4`.

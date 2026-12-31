# LifeTrack setup

## 1. Install

```bash
pnpm install
cp apps/web/.env.example apps/web/.env.local
cp apps/mobile/.env.example apps/mobile/.env.local   # only for the phone app
```

## 2. Supabase (free tier)

1. Create a project at supabase.com. Region: closest to you (e.g. Mumbai).
2. **SQL Editor** → run, in order, the whole contents of:
   - `supabase/migrations/0001_schema.sql`
   - `supabase/migrations/0002_rls_realtime.sql`
   - `supabase/migrations/0003_focus_notes_goals_reminders.sql`
   - `supabase/migrations/0004_hardening.sql`
   - `supabase/migrations/0005_history_owner_guard_and_user_indexes.sql`
   - `supabase/migrations/0006_push_tokens.sql`
   - `supabase/migrations/0007_savings_atomic.sql`
   - `supabase/migrations/0008_recurring_rules.sql`
   - then every later file, `0009` onward, in numeric order (nutrition, food database, calendar, **security**, notification center, **device keys**, and so on up to the newest); see [DATABASE.md §7](DATABASE.md)

   (or paste `supabase/setup-all.sql`, which contains all of them)

   (Or with the CLI: `supabase link --project-ref <ref> && supabase db push`.)

3. **Project Settings → API**: copy the _Project URL_ and the **anon / publishable** key into `.env.local`:
   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   ```
   Never use the `service_role` key in this app.
4. **Authentication → Providers → Email**: keep enabled. For personal use you may turn off "Confirm email"
   so sign-up logs you in immediately; otherwise you must click the emailed link first.
5. **Authentication → URL Configuration**: set _Site URL_ to your deployed URL and add
   `https://<your-domain>/reset-password` and `http://localhost:5173/reset-password` to _Redirect URLs_
   (needed for password-reset emails).
6. **Database → Replication** (Realtime): migration 0002 already adds all tables to `supabase_realtime`.
   Verify the tables show as enabled.
7. **Security & Privacy** (optional, recommended): after `0012_security.sql`, deploy the passkey function and set its two secrets
   (`supabase functions deploy webauthn`, `supabase secrets set WEBAUTHN_RP_ID=… WEBAUTHN_ORIGINS=…`), enable the *Password verification attempt* hook, and turn on *Secure password change*.
   For fingerprint / face unlock on **phones**: run `0014_device_keys.sql` and `supabase functions deploy device-key` (no secrets), and build the mobile app again (new native modules).
   Details and what each one does: [APP_SECURITY.md §7](APP_SECURITY.md). Skip it and the app works as before, without an app lock.

Without these env vars `pnpm dev` runs in **DEV mode** (orange banner): data stays in that browser only and is
**not** synced. That mode exists purely for development and tests.

**Production builds without these variables refuse to run**: they show a "not connected to a database" screen and do not
include the in-browser backend at all (set `VITE_LOCAL_MODE=true` only for the hermetic E2E build).

## 3. Run

| Command | What |
|---|---|
| `pnpm dev` | dev server on :5173 |
| `pnpm build` / `pnpm preview` | production build / serve it on :4173 |
| `pnpm test` | unit + component-level logic tests (Vitest) |
| `pnpm test:sql` | applies the migrations to an in-memory Postgres and proves RLS isolation, history trigger, constraints |
| `pnpm test:rls` | table-driven RLS suite over every user-owned table and every cross-table foreign key (fails if a new table/FK has no isolation test) |
| `pnpm lint` / `pnpm format:check` | ESLint for the whole repository, Prettier for the web app |
| `pnpm audit:gate` | fails on a new production-dependency advisory not in `.audit-allowlist.json` |
| `pnpm verify:bundles` | proves production web bundles never contain the in-browser dev backend |
| `pnpm test:pg` | concurrency tests on a throwaway **real** PostgreSQL server (needs a local PostgreSQL install; skipped if absent) |
| Maestro flows (`apps/mobile/.maestro`) | device smoke tests: auth, habits, planner; see its README. A unit test keeps their texts in sync with the app |
| API-level RLS (`supabase/tests/api`) | the same isolation checks through the real HTTP API with real JWTs. Needs `supabase start`; run by the *Backend* workflow, skipped locally unless `SUPABASE_URL` / `SUPABASE_ANON_KEY` are set |
| `pnpm check:secrets` | fails if a service-role/secret key appears in client sources or build output |
| `pnpm test:e2e` | Playwright (desktop + Pixel 7). Uses DEV mode, hermetic |
| `E2E_CLOUD=1 pnpm test:e2e -- cloud-sync` | **real** two-device sync test (build with Supabase env first) |

## 4. Deploy (Vercel or Cloudflare Pages)
- Vercel: Root Directory `apps/web`, install `pnpm install --frozen-lockfile`, build `pnpm build`, output `dist`, framework: Vite.
- Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as environment variables **before** building (they are inlined at build time).
- SPA fallback is configured: `vercel.json` (Vercel) / `apps/web/public/_redirects` (Cloudflare Pages).
- HTTPS is required for PWA install and the service worker (both hosts provide it).

## 5. Use on Windows + Android

Open the deployed URL and sign in with the same account everywhere. Chrome/Edge: _Install app_;
Android Chrome: _Add to Home screen_. No shared Wi-Fi needed; everything goes through Supabase.

## Verifying cross-device sync yourself

1. Sign in on the laptop and on the phone with the same account.
2. Planner → add a task on the laptop. It appears on the phone within ~1s (Realtime), or on next focus/refocus.
3. The header dot shows green "Live sync on" when the Realtime channel is connected.

## Design notes

- Supabase is the only source of truth. The in-memory cache is refilled by Realtime events, window focus, reconnect and a 90 s poll.
- Every write shows Saving… / Saved / Save failed. Forms stay open on failure so nothing typed is lost; a leave-page prompt appears while a save is in flight.
- Dates are `yyyy-MM-dd` strings in your timezone setting (default Asia/Kolkata); money is integer paise.
- Habit/streak logic judges history against the habit's _current_ schedule. Editing never rewrites logs.

## Production safety

A production build **refuses to run without Supabase credentials** (it shows a "LifeTrack isn't configured" screen) so data can never be silently stored only in one browser. The local DEV mode exists for `pnpm dev`, unit tests and the e2e suite (which builds with `VITE_LOCAL_MODE=true`; `VITE_ALLOW_DEV_MODE=1` is accepted as an alias). Deploys on Vercel/Netlify also get security headers (CSP, frame, referrer, HSTS) from `vercel.json` / `public/_headers`; if you add another origin the app talks to, extend `connect-src`.

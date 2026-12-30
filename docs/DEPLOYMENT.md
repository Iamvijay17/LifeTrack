# Deployment

The step-by-step runbooks are [DEPLOY.md](DEPLOY.md) (workflows), [RELEASE.md](RELEASE.md) (release checklist and device matrix) and [NATIVE.md](NATIVE.md) (push, deep links, EAS). This document is the
overview and the verified facts behind them. **Nothing deploys automatically**: every release step is a manually started GitHub Actions workflow. None of these workflows has been run in a live environment
([README.md](../README.md) "Honest status").

## 1. Release architecture

```mermaid
flowchart LR
  Dev["Developer / PR"] --> CI["ci.yml (PR gate)"]
  CI --> Mig["db-migrate.yml<br/>dry run → apply<br/>(staging, production)"]
  Mig --> Fn["deploy-functions.yml<br/>send-reminders"]
  Fn --> Host["Web: push to main<br/>Vercel builds and publishes"]
  Fn --> Mob["eas build<br/>preview / production"]
  Mob --> Stores["TestFlight / Play internal testing"]
```

Suggested order: **migrations → Edge Function → web → mobile**. Migrations are additive and the apps tolerate an older schema except for features that need the new tables, so a partial rollout is safe.
Roll back application code by redeploying the previous build; roll back a migration only with a new forward migration.

## 2. Environment configuration

| Where | Variables |
| --- | --- |
| GitHub Environment `staging` / `production` — variables | `SUPABASE_PROJECT_REF`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (public values) |
| GitHub Environment secrets | `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`; `EXPO_TOKEN` for EAS builds |
| Supabase function secrets | `CRON_SECRET` (required), `EXPO_ACCESS_TOKEN` (only if Expo "enhanced push security" is on) |
| EAS environment variables per profile | `EAS_PROJECT_ID`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_WEB_URL`; file secret `GOOGLE_SERVICES_JSON` |
| Local Android release | `apps/mobile/.env.local` with the three `EXPO_PUBLIC_*` values; signing key stored **outside** the repo (`scripts/release-android.sh`) |

No workflow needs the Supabase service-role key. Put required reviewers on the `production` Environment.

## 3. Production build

| App | Command | Output | Guards |
| --- | --- | --- | --- |
| Web | `pnpm build` (runs `prebuild` = exercise-image verification, then `vite build`) | `apps/web/dist` (hashed assets, `sw.js`, `manifest.webmanifest`, `/exercises/`) | Refuses to build a usable app without credentials (`__BACKEND__ = 'none'`); `check-no-secrets` and `verify:bundles` in CI; `check-legal-ready.mjs` for production |
| Mobile (cloud) | `eas build --profile production --platform all` | Android App Bundle / iOS archive; `autoIncrement` build numbers; `appVersionSource: remote` | `app.config.ts` throws if `EAS_PROJECT_ID`, URL, anon key or `EXPO_PUBLIC_WEB_URL` is missing, or the "public" key looks secret |
| Mobile (local APK) | `scripts/release-android.sh [--upload]` | Signed APK; `--upload` puts it in the private Supabase bucket `app-releases` (never a public GitHub Release) | Needs the signing key and `.env.local` |
| Mobile (APK for the in-app update) | `.github/workflows/android-release.yml` (after `CI` passes on `main`) | Signed `LifeTrack-<version>.apk` + `latest.json` in the private bucket | The `android-release` environment secrets below |

Versions: `apps/mobile/app.config.ts` `version` (currently `2.3.0`, tagged `v2.3.0`); `apps/web/package.json` is still `1.0.0` and `CHANGELOG.md` has no per-version
sections after `1.0.0` ([KNOWN_ISSUES.md](KNOWN_ISSUES.md)). Over-the-air updates are **not** enabled (`expo-updates` not installed); every change ships through a store build.

## 4. Hosting requirements

- **Web:** any static host that (1) serves `/index.html` for unknown paths (`vercel.json` rewrite / `public/_redirects` `/* /index.html 200`), (2) serves the security headers (`vercel.json` or `public/_headers`),
  (3) does **not** cache `sw.js` or `manifest.webmanifest` (headers provided), (4) serves `/exercises/` (≈ 99 MB, also used by the mobile app), and (5) uses HTTPS (required for PWA install and the service worker).
- **Backend:** a Supabase project (Postgres, Auth, Realtime, Edge Functions, `pg_cron`, `pg_net`, Vault). The free tier suffices for personal use; enable Point-in-time recovery or backups on production.
- **Mobile:** Apple Developer and Google Play accounts, an Expo account, Firebase project (FCM v1) for Android push, APNs key via `eas credentials` for iOS push.

## 5. Database deployment

1. Take a backup (Dashboard → Database → Backups).
2. Run *Database migrations (manual)* with `apply` off and `first_pending` set to the first migration the target lacks (e.g. `0009`). It fails on destructive statements, shows local vs remote history and the plan.
3. Review, run again with `apply` on (production also needs `confirm = apply-production` and reviewer approval).
4. First use on a project created from `setup-all.sql`: `supabase migration repair --status applied 0001 … <last one really applied>` (list what is really applied), then dry-run again.
5. Verify: `select version from supabase_migrations.schema_migrations order by 1;` lists every file in `supabase/migrations` (`0001`–`0027` today).

A new project can simply run `supabase/setup-all.sql` once.

## 6. Backend (Edge Function) deployment

```bash
supabase secrets set CRON_SECRET=<long random string>
supabase functions deploy send-reminders --no-verify-jwt     # or the "Deploy Edge Functions (manual)" workflow
```

Then create the schedule in the SQL editor (not a migration, because it contains your URL and secret): `pg_cron` + `pg_net` + a Vault secret; full SQL in [NATIVE.md](NATIVE.md) step 6. Verify with
`select * from cron.job_run_details order by start_time desc limit 5;`. The function reads `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from Supabase itself.

## 7. Frontend deployment

Vercel (configured): Root Directory `apps/web`, install `pnpm install --frozen-lockfile`, build `pnpm build`, output `dist`, set the two `VITE_` variables **before** building. Cloudflare Pages: same build,
`public/_redirects` and `public/_headers` apply. Other hosts: replicate rewrites and headers from `vercel.json`. After publishing: open `/privacy`, `/terms`, a deep link such as `/finance`, and confirm `sw.js` is fresh.
A tab that is already open downloads the new version in the background and changes over at a quiet moment (hidden, or untouched for a minute, with nothing entered in a form, no save on its way and no floating companion): see `apps/web/src/lib/newVersion.js`.

### Versioning (automatic)

Every deploy shows a new version without editing a file by hand.

- **Every deploy:** each push or merge to `main` runs `.github/workflows/version-bump.yml`, which raises the last digit and commits it as
  `chore: version x.y.z`. The host deploys that commit too, so the new number is live a few minutes after the merge. Pull `main` before your next change.
- **Web:** each build stamps its UTC time and commit, shown in the sidebar as `LifeTrack v1.0.0 · build 261130.1609` (hover for the commit).
- **Android:** the APK carries the version that is in the tree. On `main` that is the number the workflow above just raised, so `android-release.yml` builds it after the bump.
- **Minor or major:** edit the `version` in `apps/mobile/app.config.ts` by hand.

### In-app update for the Android APK (private bucket)

The app updates itself from **More → App updates** (`apps/mobile/src/features/appUpdate/`). The APK is **not** published on GitHub: the repository is public and the APK holds this project's Supabase URL and anon key.
Instead CI uploads it to a **private Supabase Storage bucket** (`app-releases`, migration `0035_app_releases.sql`) and the app downloads it with the signed-in session.

How it fits together
- **Bucket:** private. Only a platform administrator (`public.platform_admins`, the same people as System Health) can read it, through one `select` policy on `storage.objects`. Nobody can write from a client; only the service role (CI) uploads. Who the administrator is lives in the database, never in this repository.
- **Files:** `LifeTrack-<version>.apk` (the three newest are kept) and `latest.json` = `{ version, apk, sha256, size, builtAt, commit }`, written last.
- **App:** signed in? → administrator? (`is_platform_admin()`) → a 2-minute signed URL for `latest.json` → compare versions → on "Download and install", a 15-minute signed URL for the APK → download with progress → size and **SHA-256 check** (a mismatch deletes the file and shows an error) → Android's installer. Android always asks the person to confirm; a silent install is not possible outside the Play Store.
  A signed-out or non-administrator account sees "Updates are not available for this account" (and the More row disappears); offline, "no release yet" and bad files have their own messages.
- **CI:** `.github/workflows/android-release.yml` runs when `CI` **passes** for a push to `main`, about 15 minutes after the merge, so an app that fails its tests is not uploaded. `Version bump` has raised the version by then. `scripts/release-tip.sh` checks that `main` is still the tested commit plus its bump; if something newer was merged, the run stops and that merge's CI starts the next one. This workflow pushes nothing to git, so there is no loop. The website is separate: Vercel deploys each push to `main` without waiting for CI. It never runs on `pull_request`. It builds only when `apps/mobile`, `packages/**` or `pnpm-lock.yaml` changed since the commit in `latest.json` (version-only edits, tests and `.md` files do not count), then builds like `scripts/release-android.sh`, signs, and uploads with `scripts/app-release.mjs`. Run it by hand from **Actions → Android release → Run workflow** (tick *force* to rebuild without a change).
  Version numbers: `main` is usually ahead of the last uploaded APK; the app compares with `latest.json`, never with `main`.

**One-time steps (the owner does these; nothing here can be done from the repo)**
1. Run `supabase/migrations/0035_app_releases.sql` on the Supabase project (SQL editor, or the manual `Database migrations` workflow). It is additive and can be run twice. Check: **Storage** shows a bucket `app-releases` marked *Private*.
2. Make the account an administrator if it is not yet (also needed for System Health): see `docs/SYSTEM_HEALTH.md`.
3. GitHub → **Settings → Environments → New environment** named `android-release`. Under *Deployment branches and tags* choose *Selected branches* → `main`. Add these **environment secrets**:

   | Secret | Value |
   |---|---|
   | `ANDROID_KEYSTORE_BASE64` | the SAME keystore you sign with today (`~/.lifetrack-release/release.keystore`, alias `lifetrack`), base64: `base64 -i ~/.lifetrack-release/release.keystore \| pbcopy`, then paste |
   | `ANDROID_KEYSTORE_PASSWORD` | the text in `~/.lifetrack-release/password.txt` (the script uses it for both the store and the key) |
   | `EXPO_PUBLIC_SUPABASE_URL` | the project URL (same as `apps/mobile/.env.local`) |
   | `EXPO_PUBLIC_SUPABASE_ANON_KEY` | the anon key (same file) |
   | `EXPO_PUBLIC_WEB_URL` | optional: the public web address (privacy and terms links in the app) |
   | `GOOGLE_SERVICES_JSON_BASE64` | optional but needed for push: the Firebase `google-services.json` for `com.iamvijay.lifetrack`, base64-encoded (`base64 -i google-services.json \| pbcopy`). Locally the script reads `~/.lifetrack-release/google-services.json` |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → `service_role` key. It is only used to upload to the bucket; the build step never sees it |

   A different keystore would make Android refuse every update ("App not installed"). Keep a backup of `~/.lifetrack-release`.
4. **File size:** the Supabase **Free plan allows 50 MB per file**. A two-architecture APK is about 54 MB, so CI builds `arm64-v8a` only (about 35 MB; every phone from the last several years). If you want 32-bit phones too, raise the limit in Project Settings → Storage (paid plan) and remove `ANDROID_ABIS` from the workflow.
5. Install the first APK that contains this feature **by hand once** (it adds the installer permission). Local build, without CI: `ANDROID_ABIS=arm64-v8a scripts/release-android.sh`, then copy `LifeTrack-<version>.apk` to the phone.

Uploading from your own Mac instead of CI: put the service key in `~/.lifetrack-release/supabase-service-key` (or export `SUPABASE_SERVICE_ROLE_KEY`) and run `ANDROID_ABIS=arm64-v8a scripts/release-android.sh --upload`. The script refuses to replace a newer `latest.json` with an older build. `--publish` (a public GitHub Release) is disabled on purpose.

## 8. Domain and HTTPS

The repository does not configure a domain. Choose the public web URL first because it is used in four places: Supabase Auth Site URL and redirect URLs, `EXPO_PUBLIC_WEB_URL` (mobile privacy/terms links and
exercise database), the store listings, and the CSP `connect-src` (which only allows `https://*.supabase.co` and `wss://*.supabase.co`; **extend it if you add another origin or use a custom Supabase domain**).
HTTPS and HSTS (`max-age=63072000; includeSubDomains`) come from the host. `lifetrack://` is the only mobile scheme; universal links are not configured.

## 9. Backup and recovery in production

Supabase backups/PITR for the database; user-level JSON export on web ([BACKUP_RECOVERY.md](BACKUP_RECOVERY.md)). The built-in foods and exercises are in git and rebuilt with each app build, so they need no backup.

## 10. Deployment checklist

- [ ] CI green (`ci.yml`) and, once, `ci-backend.yml`
- [ ] Hosted Auth hardened: confirmation on, leaked-password protection, minimum length ≥ 8, redirect URLs exact, sign-ups disabled if single-user
- [ ] Backup taken; every migration in `supabase/migrations` applied (dry run first)
- [ ] `CRON_SECRET` set; function deployed; cron job created and returning 200
- [ ] Legal documents finished (`check-legal-ready.mjs`), `LICENSE`/`SECURITY.md` placeholders filled
- [ ] Web built against the right project, secrets scan passed, artifact published, SPA fallback and headers verified
- [ ] `EXPO_PUBLIC_WEB_URL` points at the live web app and serves `/exercises/`
- [ ] EAS build `preview` tested on 2 iOS + 2 Android devices ([RELEASE.md](RELEASE.md) §7), then `production` → internal testing
- [ ] Smoke test on live: sign up, add data, sign out/in, second device sync, delete a test account
- [ ] Monitoring plan for the first week ([RELEASE.md](RELEASE.md) §9); previous build kept for rollback

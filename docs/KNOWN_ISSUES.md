# Known issues

Findings from this documentation audit (2026-11-10), merged with limitations the project already records ([README.md](../README.md), [RELEASE_AUDIT.md](RELEASE_AUDIT.md), [UX_AUDIT.md](UX_AUDIT.md), [PARITY.md](PARITY.md)).
Each item states how it was verified. Severity: **High** (can break a release or data), **Medium**, **Low**. Nothing here has been changed in code — this task was documentation only.

## 1. Documentation drift (code is right, documents are wrong or old)

| # | Where | Problem | Sev |
| --- | --- | --- | --- |
| D6 | `docs/RELEASE_AUDIT.md` | A report from November 2026 that is not kept up to date: it counts 5 `SECURITY DEFINER` functions and 12 modules, and there are more of both now | Low |
| D11 | `CHANGELOG.md` | Everything since `1.0.0` is still under `[Unreleased]`. Releases raise the version by themselves, so which one a change went out in can only be read from git | Low |

D1–D5, D7–D10 and D12–D14 were checked again on 24 December 2026 and are fixed (setup, quick start, release and native guides, code comments, the missing-table message, the versions).

## 2. Bugs and functional gaps

| # | Area | Issue | Sev | Status |
| --- | --- | --- | --- | --- |
| B1 | Global search | ~~Does not search foods, food logs, workouts or exercises; no "Log food" action~~ Both exist: `/search` and the command palette find the food log and workouts, and the palette logs food | – | ✅ closed |
| B2 | Analytics page | Has no food section (Reports and Insights do since Dec 2026); the daily score ignores food and water entries except through `health_logs.water_ml` | Low | 🟡 partly closed |
| B3 | Finance | ~~Only the overall monthly budget is editable~~ Category budgets can be set, edited and copied from last month on the web and the phone | Low | ✅ closed |
| B4 | Fitness | ~~No set types or supersets~~ Both exist on the web and the phone (migration 0043; without it workouts are saved as before, and only one with marks asks for it). Tempo, RPE and a plate calculator do not | Low | ✅ closed |
| B5 | Fitness data | Sets reference exercises by *name*; renaming a library exercise does not rename past sets; `exercise_id` is null for names that were never added to "My exercises" | Low | by design |
| B6 | Habits | Changing a habit's schedule re-judges past days against the new schedule | Low | documented limitation |
| B7 | Focus / study | A running timer's length uses the device clock at stop (can only be corrected downward); focus timer state is per device | Low | documented |
| B8 | Recurring transactions | Posted only by an open app, never by the server; nothing posts while no device is open (back-dated when one opens) | Low | by design |
| B9 | Backup | Restore only merges: items deleted since the backup return; no mobile export; sign-in, keys and logs are not exported (`NOT_IN_BACKUP`) | Medium | by design / gap |
| B10 | Favourite foods | One JSON list: simultaneous toggles on two devices keep the later write | Low | documented |
| B11 | Mobile exercise database | Depends on the web deployment (`EXPO_PUBLIC_WEB_URL`) being up and serving `/exercises/` | Medium | by design |
| B12 | Exercise catalog | 3 of 876 exercises have no photos | Low | upstream |
| B13 | Job Switch (mobile) | List instead of board; no month calendar | Low | deliberate |
| B15 | Calendar alerts | Built: the `send-reminders` Edge Function raises and pushes event and timed-task alerts to a closed app. Migration 0041 and the function are live since 23 Dec 2026; an alert reaching a closed phone is still unproven (U3). A push that Expo refuses is not retried (the alert is in the inbox) | Low | 🟡 live, unproven |
| B16 | Calendar | The phone has a month and day list only (no week view, search, filters or drag). Run on an Android 12 emulator, not on a real phone. The whole `calendar_events` table is loaded and expanded on the device | Medium | by design |
| B17 | Calendar | Repeating **tasks** keep the Planner's model (one open occurrence at a time): no "this and following", no custom schedules, no end-after-N | Low | by design |
| B18 | Calendar | Moving a repeating event "this and following" is several writes with a compensating undo, not one database transaction; the stale-version check is made on the device, not by the database | Low | documented |
| B19 | Calendar | Week start is Monday or Sunday only (the app-wide setting); not covered by a live Supabase run (verified on pglite, the in-memory test database and the local backend) | Low | documented |
| B20 | Notification Center | Built: the `send-reminders` Edge Function also makes the smart notifications (tasks, habits, fitness, finance, jobs, learning, goals, health) for people with a phone registered for push, so they reach a closed app. **Live only once the function is deployed again**; an arrival on a closed phone is unproven (U3). Without a phone they are still made only while LifeTrack is open. More than 15 minutes late (an outage) is left to the apps ([NOTIFICATIONS.md](NOTIFICATIONS.md) §7) | Low | 🟡 built, not deployed |
| B21 | Notification Center | Desktop notifications need an open browser tab (no Web Push: no service-worker handler, VAPID keys or sender) | Medium | by design |
| B22 | Notification Center | The phone's alert at the end of a snooze is planned on that phone: one dismissed, changed or snoozed on another device is only put right the next time the phone app is open ([NOTIFICATIONS.md](NOTIFICATIONS.md) §10). A notification deleted from History can be made again today by a device that never saw it, and a deleted budget warning at the next morning or evening while the budget is still over | Low | gap |
| B23 | Phone, saved copy | The encryption, files and key store work on an Android 12 emulator ([NATIVE.md](NATIVE.md)), not yet proven on a real phone; if they fail the app opens as before, without the copy. The changes that wait for a connection use the same kind of files and key; if those fail, a change made without a connection says that it was not saved. Without a connection the app opens only for an account without an app lock ([OFFLINE_SYNC.md](OFFLINE_SYNC.md#opening-without-a-connection)); that has not been tried on a device either | Low | emulator only |
| B24 | Phone, timers and reminders | ~~Reminders, snoozes and the ends of timers come late from Android 12 on~~ **Fixed Dec 31 2026**: the app has the permission for exact alarms ([NATIVE.md](NATIVE.md#permissions)). A phone whose maker holds back apps in the background can still delay them ([QUICK_LOG.md](QUICK_LOG.md)) | – | fixed |
| B25 | Fitness, older phone apps | An app from before set types keeps the marks of a workout it edits, but counts warm-ups in its own numbers, and changing a routine's exercises in it splits the routine's supersets. Taking one set out and adding another to the same exercise in one edit can move a mark to the next set | Low | documented |
| B14 | Seed data | New accounts get default learning topics oriented to a software career (Frontend, Backend, DSA, AI, Projects) | Low | product choice |

## 3. Incomplete / unproven (written, never run live)

| # | Item | Sev |
| --- | --- | --- |
| U1 | ~~The GitHub Actions workflows~~ `ci.yml`, the version bump and the Android release run on every push to `main` | ✅ |
| U2 | ~~`ci-backend.yml`: real-Supabase API-level RLS and two-device sync~~ runs every night and for pull requests, against a local Supabase | ✅ |
| U3 | `send-reminders` against a live project, `pg_cron` scheduling, Expo → APNs/FCM delivery | **High** for reminders, calendar alerts and smart notifications |
| U4 | The native parts on a **real phone**. On an emulator GitHub uses the released app every night and with every change of it ([`apps/mobile/e2e`](../apps/mobile/e2e/README.md)). The older Maestro flows have never run | Medium |
| U5 | TalkBack and VoiceOver used by a person. On Android every page is checked for buttons without a name and, with the largest text, for texts that lie on each other ([`apps/mobile/e2e`](../apps/mobile/e2e/README.md)) | Low |
| U6 | `npx expo install --check` SDK alignment | Medium |
| U7 | Hosted Supabase Auth hardening (confirmation, leaked-password protection, redirect list) | **High** before launch |
| U8 | Whether migrations `0009` and `0010` have been applied to any hosted project cannot be determined from the repository; the changelog marks them "run before releasing" | **High** until confirmed |
| U9 | Legal drafts: `[placeholder]` entity/contact/region/date remain in `docs/legal/*`, `LICENSE`, `SECURITY.md` | **High** for store release |
| U10 | Final app icon art is a placeholder (RELEASE_AUDIT) | Low |

## 4. Technical debt

| # | Debt | Sev |
| --- | --- | --- |
| T1 | ~~Duplicated domain layers~~ **Fixed Dec 30 2026**: `packages/core/src/web/*` is gone; web and phone use the same rules in `packages/core/src/*.js` | – |
| T2 | Two state/cache implementations: web `hooks/store.js` (custom) vs mobile TanStack Query | Medium |
| T3 | Whole-table loading on both apps (see [PERFORMANCE.md](PERFORMANCE.md)) | Medium |
| T4 | No central error reporting/crash analytics ([ERROR_HANDLING.md](ERROR_HANDLING.md)) | Medium |
| T5 | Lint covers both apps; the formatter `apps/web` only, and `packages/*` rely on `tsc` | Low |
| T6 | ~~Unused or odd dependencies~~ The phone's unused date picker is gone, and its test runner has the version Expo uses ([DEPENDENCIES.md](DEPENDENCIES.md)) | – |
| T7 | Actions of the CI workflows without secrets are pinned by major tag, not SHA (those with secrets are pinned: [CI.md](CI.md)) | Low |
| T8 | Dependabot ignores all majors: Tailwind 4, Recharts 3, TypeScript 7 await manual migration | Low |
| T9 | `supabase/setup-all.sql` and migrations must be kept in sync by `pnpm sql:build` (CI-checked) | Low |
| T10 | `apps/web/dist` and `apps/web/dist-perf` in the working tree are stale builds (git-ignored) | Low |
| T11 | The Edge Function's `_shared/` code is generated; forgetting `sync-function-core.mjs` fails CI | Low |
| T12 | 99 MB of exercise photos live in git | Low |

## 5. Performance concerns

See [PERFORMANCE.md §7](PERFORMANCE.md): full-table fetches, 30-table Realtime channel, 98 KB gzip chart chunk, no field metrics. The Phase 8A claim that the Planner is virtualised is incorrect.

## 6. Security concerns

See [SECURITY.md §9](SECURITY.md): unbounded free-text/JSON columns, client-writable `application_history`/`notifications`, localStorage session on web, `style-src 'unsafe-inline'`, Edge Function reachable with any method, no MFA, plaintext data and backups,
no external security review, placeholder `SECURITY.md` contact.

The Security & Privacy work (migration 0012, [APP_SECURITY.md](APP_SECURITY.md)) adds these, all by design and documented there:
- **The mobile app lock and its fingerprint / face unlock have not been run on a physical device** (nor the two Edge Functions under Deno or against a live Supabase project). The logic, the server rules and both Hermes bundles are tested here; the system prompts, the key store's behaviour, `AppState` and the native build are not ([APP_SECURITY.md §9.3](APP_SECURITY.md)). The PIN lock was checked on an Android 12 emulator on 24 Dec 2026; fingerprint and face were not. Walk through the smoke test in §7 on an Android phone and an iPhone before release.
- **Phone fingerprint / face unlock is inactive until `0014_device_keys.sql` is run and `supabase functions deploy device-key` is done.** Until then the phone's Security screen says so and only the PIN is offered. The phone also needs a new native build.
- **The phone's biometric key is not in secure hardware for its whole life:** it is released into the app's memory to sign, in JavaScript. It still cannot be read without a fingerprint or face check, and a server-verified signature is the only thing that unlocks anything; a hardware-resident key would need a native module ([APP_SECURITY.md §9.2](APP_SECURITY.md)).
- **After a phone unlocks, the app starts at the home tab,** and anything typed but not saved when it locked is gone: nothing is mounted behind the lock. The OS app-switcher snapshot of an unlocked app is not covered by a privacy screen.
- **The lock does not protect the account.** GoTrue lets any valid session change the password or email; enable *Secure password change* and keep sessions short.
- **The password lockout hook and the passkey function are inactive until you configure them** (dashboard hook; `supabase functions deploy webauthn` plus `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGINS`). Neither has run against a live Supabase project, and the function has not run under Deno (its logic is tested in Node).
- A signed-out device's access token stays valid until `jwt_expiry` (1 hour by default); with the lock on, the gated tables close at once.
- A 4 or 6 digit PIN is protected by the online lockout, not by the hash. Only six tables are closed on the server; the rest are hidden by the lock screen only.
- `supabase/tests` has pre-existing TypeScript errors in `pglite/calendar.test.ts` and `notifications.test.ts` (`unknown` row types); they do not affect the test run.

Found in the 25 Nov 2026 production-readiness pass ([PRODUCTION_READINESS_REPORT.md](../PRODUCTION_READINESS_REPORT.md) §3, §9):
- ~~Google OAuth state is not bound to the browser session~~ **Fixed in the same pass**: the signed-in app now finishes the connection and the server refuses a state that names another account. Needs `google-integration` and `google-oauth-callback` redeployed, and one check against real Google.
- **Webhook DNS rebinding** (Low). Every resolved address is checked, but `fetch` resolves again; pin the checked address or use an egress proxy.

## 7. Compatibility

- Android release APKs are ARM-only and crash on an x86_64 emulator (build a debug APK for x86_64).
- Expo Go is unsupported (native modules: SecureStore, dev client, notifications) — use a development build.
- iOS push cannot be tested in a simulator.
- Web: requires a browser with service workers for PWA install; production headers assume HTTPS. React 18 on web vs React 19 on mobile (shared packages are React-free).
- Tamil text in the food database uses system fallback fonts (Inter has no Tamil glyphs); not visually audited.
- Playwright 1.64 needs a matching browser build (`PW_CHROMIUM_PATH` or `playwright install`) — UX_AUDIT P4.

# Sleep & Health: audit and implementation plan

Audit date: 30 Nov 2026. Scope of this change: **P0 only**.

## Architecture as found

| Area | Where it lives |
| --- | --- |
| Daily record | `health_logs`, one row per user and wake-up date, unique `(user_id, log_date)` |
| Water entries | `water_logs` (0009). `log_water` / `delete_water_log` change the entry and `health_logs.water_ml` in one transaction. `add_water` (0004) changes only the total |
| Body | `body_measurements`, one row per day; weight itself is in `health_logs.weight_kg` |
| Access | RLS per user; module lock `health` covers `health_logs`, `body_measurements`; `nutrition` covers `water_logs` |
| Goals | `user_settings.water_goal_ml`, `steps_goal`, `habit_prefs.sleep_goal_minutes` |
| Shared logic | `core/sleep.js`, `core/health.js` (mobile), `core/web/health.js` (web), `core/score.js`, `core/progress.js`, `core/snapshots.js`, `core/fitness.js` (cardio steps) |
| Steps | typed total plus estimate from cardio workouts (`stepsForDay`) |
| Consumers | daily score and progress, dashboard widget, analytics, insights, PDF report, CSV, backup, developer API, nutrition water card, fitness body tab |
| Client reads | the store loads each table completely (pages of 1000), so every screen already holds the full history |

## Issues found

1. The Health water dialog used `add_water`, which keeps no entry: web undo only worked inside one dialog session, and mobile always removed 250 ml.
2. Sleep regularity looked at bedtime only, and averaged wake-up times linearly (23:30 and 00:30 averaged to noon).
3. Charts were fixed at 7 days and history at 14 records.
4. Form conversion is written twice (`core/web/health.js` and `schemas/forms.ts`), as are the series helpers (`core/health.js` and `core/web/health.js`). New logic goes into one shared place; the old duplicates are left alone.
5. The daily log's water field overwrites the day's total, so it can differ from the sum of water entries. `waterDay` already tolerates this.

## P0 plan (this change)

- Longer chart ranges: 7/14/30/90 days, 6 months, 1 year, custom. `core/healthTracking.js`.
- History: date search, quality / goal / metric filters, pagination. Client side, because the data is already loaded; a second server query path would duplicate it.
- Exact water undo through `log_water` / `delete_water_log`, falling back to `add_water` when water entries are unavailable.
- Target weight, target date, height and BMI. Stored in `user_settings.habit_prefs.body`; no new table. **This blob is not covered by the Health module lock on the server**; the screens that show it are.
- Regularity: circular mean and spread for both times, plus a 0 to 100 score.
- Sleep quality and optional detail fields: migration `0033_sleep_quality.sql` (additive).

## Later phases (as planned at the audit)

P1 mood, sessions and naps (new `sleep_sessions` table), sleep debt, water reminders, calendar. P2 HealthKit / Health Connect (needs a development build and native modules). P3 vitals, medication, symptoms, more measurements. P4 correlations, nudges, automation, reports.

## P0 status (30 Nov 2026)

Implemented on web and mobile. To use sleep quality on a real project, run `supabase/migrations/0033_sleep_quality.sql` first; until then the daily log still saves as long as the new fields are left empty.

Verified: core 1227, data 289, schemas 143, mobile 237 unit and 126 screen tests, database 583 (PGlite and static), web 1469 of 1471 in the full run (the other two passed when rerun alone), and the health, nutrition, accessibility and responsive browser tests on the local backend.

Not verified: a real Supabase project, and the mobile screens on a device or simulator.

Limits:

- History is filtered and paged on the device; there is no server-side query.
- The sleep quality fields are not in the developer API, and the PDF report and insights do not summarise them yet.
- Quality comparisons are tables of averages (shown from 5 rated nights), not correlations.
- The recorded sleep duration is still bedtime to wake-up; time awake is stored but not subtracted.
- On mobile, Undo uses water entries; it falls back to the total only when they cannot be read.

## P1 (30 Nov 2026)

Run `supabase/migrations/0034_health_wellness.sql` after 0033.

- Mood, stress, motivation and wellbeing ratings and tags on `health_logs`; weekly and monthly trends, energy consistency, mood and energy by sleep length, health calendar.
- Naps and other sleep in the new `sleep_sessions` table. The night's main sleep stays on `health_logs`, so existing data and the daily score are unchanged. Overlaps are refused by the apps, not by the database.
- Sleep debt estimate over 14 days (`core/healthWellness.js`): naps count, extra sleep repays half and at most 60 minutes a day, days without a logged night are skipped.
- Water: 30-day history, drinks by hour, editing an entry (`update_water_log`).
- Reminders (all off by default) for water, wind down, bedtime, morning log and weekly weigh-in, as `health` notifications. They are raised while the web or mobile app is open, and by the `send-reminders` job for a phone registered for push, also with the app closed.

Not built: beverage types, step and movement reminders.

## P4 (16 December 2026)

No migration. Rules in `core/healthInsights.js`, shown on the new Insights tab (web and mobile).

- Recap of 7 or 30 days beside the period before. A change needs three days on both sides.
- Plain observations about the last seven days.
- Comparisons of the person's own days over 30, 90 or 365 days. Five days on each side; differences under 0.3 rating points or 20 minutes are not listed.
- Optional weekly recap notification (`habit_prefs.health_recap`), raised while the web or mobile app is open, and by the `send-reminders` job for a phone registered for push.
- The PDF report's health section adds quality, mood, stress and comparisons (health records only, so no workout or steps comparisons there).

Not built: health triggers and conditions in the Automation Studio, sleep quality or mood in the developer API, the `/insights` page, and CSV.

Limits: comparisons are differences of averages, not statistical tests; with many comparisons some differences will be chance, which the screen says. Figures use the night's main sleep, not naps.

P3 is still pending.

## P2: Health Connect import (Android, 23 December 2026)

Run `supabase/migrations/0042_health_import.sql`. Not on iPhone (HealthKit is not built), and not yet tried on a real phone.

| Part | Where |
| --- | --- |
| Rules (what may be written, sleep, naps, weight, days) | `core/healthImport.js` |
| The same rule on the locked rows | `import_health()` in 0042 |
| Reading the phone, timing, connection state | `apps/mobile/src/features/healthconnect/` |
| Screen | `apps/mobile/app/(app)/module/health-connect.tsx` |
| The page Android shows for "why does this app want this" | `apps/mobile/modules/health-rationale` (native, works signed out and never opens the app behind its lock) |

**Who wins.** `health_logs.imported` remembers what the last import wrote. An import may write a value only if nothing is there and nothing was imported before, or if what is there is exactly what the last import wrote. Everything else was typed, changed or cleared by the person and stays. An import never erases a value. A day or nap the person deletes stays deleted on that phone.

| Topic | Rule |
| --- | --- |
| When | On opening the app or returning to it, at most every 30 minutes, and on Sync now. Never in the background |
| How far back | 30 days the first time per type (Health Connect shows an app no more than the 30 days before permission was given), then the last 7 days again, because watches deliver late |
| Days | The account's time zone, with real day limits (23 and 25 hour days included) |
| Steps | Health Connect's own daily total, which does not count two apps twice. Imported steps only go up. The cardio estimate is not added to them |
| Sleep | Filed under the day it ended. Where several apps recorded the same night, one is used: with sleep stages first, then the one that covers most. Breaks up to 60 minutes are joined. The length is the time that really passed, also when the clocks change |
| Main sleep or nap | Main: the longest of at least 3 hours, or 90 minutes at night. Everything else goes to `sleep_sessions` |
| Weight | The last weigh-in of the day, in kilograms with two decimals |
| Locks | Nothing is read or written while the app or the Health module is locked; the database refuses it too |
| On the phone | Dates, record ids and counts only, never the values themselves |

Limits:

- A correction downwards in Health Connect (fewer steps) is not followed.
- Once a person changes an imported value, that value is theirs; there is no button to go back to the imported one.
- After disconnecting, the phone forgets what was deleted, so connecting again can bring deleted days of the last 30 days back.
- Two phones with different sleep data for the same night take turns; hand-entered sleep is still safe.
- Sleep is placed on the account's time zone, not the one the person was in while travelling.
- Each sync that changes a day adds one entry to the audit history.
- Android 7 phones can no longer install the app: the Health Connect library needs Android 8.

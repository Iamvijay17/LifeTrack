# Routine Automation

Recurring routines (weekly goals, month-end reports, a daily checklist, a list of what was left unfinished) built **on top of** the
[Automation Studio](AUTOMATION_STUDIO.md): the same trigger → condition → action rules, the same claim-first runs, the same history. What is new:

* ready-made **Routines** templates and the actions/triggers they need,
* a **server job** (Edge Function `run-automations`) so a routine runs on schedule with the app closed,
* a per-routine **time zone**, a **notification preference**, and a "next run" time.

Migration `0036_time_audit_routines.sql` (shared with Time Audit) adds the three columns; no existing table changes shape.

## 1. What a person gets

| Brief | How it is done |
| --- | --- |
| Weekly goals template | Trigger **Every week**, action **Create goals** (`period: weekly`). Goals are the existing `goals` rows (period weekly, this week's dates), skipped if one with that title already exists for the week. Condition **This week has no goals yet** keeps it from piling on top of a plan you made yourself. |
| Reset weekly counters | There are none to reset: weekly counts (habit streaks, study hours, workouts) are **derived from logs** by date, so a new week starts at zero by itself. No fake "reset" action was added. New weekly goals start at 0%. |
| Weekly summary | Action **Write a report** → `weekly_progress`: a note (category *Reports*) comparing this week with last, plus a notification. |
| Monthly finance report | Trigger **Last day of the month**, report `monthly_finance`: income, expenses, savings, top categories, vs last month. |
| Monthly productivity summary | Report `monthly_productivity`: study, focus, habits, tasks, goals completed, tracked time. |
| Weight and fitness comparison | Report `monthly_body`: weight (neutral: down is not "good"), workouts, volume, sleep. |
| Archive completed monthly goals | Action **Archive completed goals** (`period: monthly`). Only status changes; `completed_at` is kept so history stays true. Nothing is deleted. |
| Daily routine checklist | Action **Add a daily checklist**: a task per line, due today, skipping ones that already exist. |
| Reminders | The existing reminders, plus a notification routine. |
| Identify incomplete tasks | Condition **Open tasks today** + action **Notify about open tasks** (count and the first few titles, linking to the planner). |

Every report is a **note**, so it is searchable, exports with the notes, and needs no new table. A report for a period with **no data is not
written** (the run is "skipped" with a reason) instead of producing a page of zeros.

### Builder features

Enable/disable, edit, duplicate, delete, history with step results, success/failure status, **safe retry** (continues from the failed step;
rows already created are found again, never duplicated), **next scheduled run**, **timezone** (per routine, default the account's),
**notification preference** per routine (*never / only when it fails / every run*), pause-all, and a run limit per day.

## 2. Running with the app closed

```
pg_cron (every minute) ──pg_net──▶ run-automations Edge Function ──▶ same executor as the apps ──▶ Postgres (service role)
```

* `supabase/functions/run-automations/index.ts` authenticates with `CRON_SECRET` (fails closed when unset), pages through every **enabled**
  workflow, and decides per person whether anything is due (`needsCheck`): event-driven routines always; a schedule only when a slot is due
  and not already claimed; people with a half-finished run so it can be picked up. In most minutes nothing is loaded for most people.
* Only then does it load that person's tables and call the **same** `createAutomationApi` the apps use (`source: 'server'` on the claim). Because
  the service role bypasses RLS, the server store sets `user_id` on every write and filters every read by it (`packages/data/src/serverAutomation.js`).
* **Idempotent**: a run is claimed by inserting `automation_executions` under `(user_id, workflow_id, dedupe_key)`. If the app is open at the same
  moment, if two invocations overlap, or if the minute is retried, the second claim fails with 23505 and does nothing. Created rows (goals, tasks,
  notes) are matched by title/period before inserting, so a retry after a crash never doubles them.
* **Time-boxed and fair**: concurrency 4, a 45 s deadline, and the starting person rotates every minute, so a slow minute never starves the same people.
* **Failure is isolated and visible**: one person's error is recorded and the rest continue; a failed run is `failed` + `retryable` in the history
  (3 attempts with back-off, then it stays failed). The function logs **counts only**, never what someone wrote.
* The shared code lives in `supabase/functions/_shared/auto/` and `_shared/utils/`, **generated** by `node scripts/sync-function-core.mjs` (a test and the
  deploy workflow fail when stale). Do not edit those files.

### Deploy steps

1. Run migration `0036_time_audit_routines.sql`.
2. `supabase secrets set CRON_SECRET=<long random value>` (the same secret `send-reminders` and `webhook-dispatch` use is fine).
3. `supabase functions deploy run-automations --no-verify-jwt` (or the *Deploy Edge Functions* workflow, which now includes it).
4. Schedule it (SQL editor, once):
   ```sql
   select vault.create_secret('<the same CRON_SECRET>', 'run_automations_secret');
   select cron.schedule('run-automations', '* * * * *', $$
     select net.http_post(
       url := 'https://<project-ref>.supabase.co/functions/v1/run-automations',
       headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'run_automations_secret')),
       body := '{}'::jsonb);
   $$);
   ```
5. Check: `select * from cron.job_run_details order by start_time desc limit 5;` and, in the app, the *Automation* page says
   "Routines run on schedule even when the app is closed (last server run …)". Until the first server run it says plainly that routines run
   **while the app is open**; it never implies otherwise.

No new environment variables beyond `CRON_SECRET`. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to Edge Functions by Supabase.

## 3. Rules worth knowing

* **Schedules are judged in the routine's time zone** (or the account's). A slot is the date + time (`slot:2026-12-14@08:00`); a missed slot is
  caught up for 12 hours, never later, so switching a routine on never replays the past.
* **Last day of the month** is computed per month (28–31), including leap years.
* **Notification preference** defaults to *never* for routines that existed before this change (no new noise) and to *only when it fails* for the
  new Routines templates. Notifications are keyed by run and outcome, so repeating a check never notifies twice; a failed run that is retried and succeeds can announce both (when set to *every run*).
* A routine whose data cannot be loaded is **skipped**, never treated as "nothing happened". Optional tables (time entries, budgets) missing on an
  un-migrated database make that part of a report read "not tracked", not zero.
* "Pause all" stops new runs everywhere (app and server).

### Health triggers

Two triggers in the builder's **Health** group (and two templates). They read the existing daily health log; no migration.

| Trigger | Starts when | Variables |
| --- | --- | --- |
| Last night's sleep was short (`sleep_short`, hours) | today's log (the night that ended today) has sleep under that many hours; once a day | `{{sleep.duration}}`, `{{sleep.hours}}` |
| Water is below target by a time (`water_below`, time, optional ml) | at or after that time, today's water is under the target (empty = the account's water goal); once a day | `{{water.ml}}`, `{{water.target}}`, `{{water.left}}` |

* **Not logged is unknown, never zero.** No sleep figure, no water logged, or no water goal: nothing starts. (So a day with no water logged at all
  gets no nudge; the Water reminders in Sleep & Health cover that.) Naps are not counted as last night's sleep.
* `water_below` follows the schedule rule: switching it on after the chosen time waits for tomorrow. Water logged late and still short starts it then.
* **Health lock.** The actions copy the figure into tasks, reminders and notifications, which no lock covers. While Health is locked the app leaves
  these routines unclaimed, and the server job does not list them, even when Journal & notes is locked too (`run-automations/locks.js`). What a
  routine already created stays visible after locking.

## 4. Where the code is

```
packages/core/src/automation.js          catalogue: month-end trigger, create_goals / generate_report / notify_open_tasks / create_daily_checklist /
                                         archive_completed_goals, Routines templates, validation of timezone/notify_on
packages/core/src/automationEngine.js    nextSlot, facts for the new conditions, planning of the new actions
packages/core/src/automationReports.js   report text from the shared Then vs Now engine (one set of numbers everywhere)
packages/data/src/automation.js          executor: insert_many / update_many / report effects, announce(), per-routine time zone, source
packages/data/src/serverAutomation.js    server store, needsCheck, runAll   |  serverDb.js: service-role access, always scoped by user_id
supabase/functions/run-automations/      Edge Function (auth, client, call runAll) + deno.json
apps/web/src/features/automation/        time zone + notification preference, next run, "ran on the server", honest notice
apps/mobile/app/(app)/module/routines.tsx  list, switch on/off, delete, history, retry, add a ready-made routine
```

## 5. Tests

* core: `tests/routines.test.js` (30), plus the existing automation suite (every template validates).
* data: `tests/routines.test.js` (weekly goals once from two devices, retry after a crash, month-end reports, archiving, notification preferences,
  time zones), `tests/serverAutomation.test.js` (idempotent overlapping invocations, per-person scoping, paused people, failure isolation, deadline).
* database (PGlite): `supabase/tests/pglite/automation.test.ts` (columns, constraints, the app/server duplicate lock, isolation).
* mobile: the Routines screen renders in `tests-rn/screens.test.tsx`.

## 6. Known limitations

* The **visual builder is web only**; the phone lists, switches, deletes, retries and adds ready-made routines but does not edit steps.
* The server job is **opt-in infrastructure** (`pg_cron` + `pg_net` + a secret). Until it is scheduled, routines run only while the app is open.
* Not exercised against a live Supabase project, a real `pg_cron` schedule, or Deno in this environment (Deno is not installed here): the
  generated `_shared` copies were loaded and run under Node, the function entry (`index.ts`) was not executed.
* Reports are plain Markdown notes, not PDFs; use the Reports/Insights export for PDF.
* "Topics completed" and "course progress" are not reported: there is no completion state to compare honestly (topics *studied* and milestones
  completed are).
* The budget figure in a mid-month report is pro-rated; weight is shown as a neutral change.

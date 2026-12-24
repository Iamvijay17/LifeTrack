# Migration and function status check

Migrations here are applied by hand in the Supabase SQL editor, so nothing records which ones ran. Paste the query below into the SQL editor
(read-only). Every row says `applied` or `MISSING`. Run each `MISSING` migration from `supabase/migrations/` in number order. All of
0021 onwards are additive and idempotent (`if not exists` / `create or replace`), so re-running one that already ran is safe.

```sql
select m.migration, case when m.ok then 'applied' else 'MISSING' end as status
from (values
  ('0021_audit_fixes',          to_regprocedure('public.delete_my_account()') is not null
                                 and to_regclass('public.task_reschedules_task_id_idx') is not null),
  ('0022_global_search',        exists (select 1 from pg_proc where proname = 'global_search' and pronamespace = 'public'::regnamespace)),
  ('0023_challenges',           to_regclass('public.challenges') is not null),
  ('0027_platform',             to_regprocedure('public._redact(jsonb)') is not null),
  ('0028_performance_flags',    to_regclass('public.tasks_user_created_idx') is not null),
  ('0029_reminder_anchor_day',  exists (select 1 from information_schema.columns
                                        where table_schema = 'public' and table_name = 'reminders' and column_name = 'anchor_day')),
  ('0030_flag_fk_indexes',      to_regclass('public.feature_flags_created_by_idx') is not null),
  ('0032_restore_webhook_guard',exists (select 1 from pg_proc where proname = '_emit_restored' and pronamespace = 'public'::regnamespace)),
  ('0033_sleep_quality',        exists (select 1 from information_schema.columns
                                        where table_schema = 'public' and table_name = 'health_logs' and column_name = 'sleep_quality')),
  ('0034_health_wellness',      to_regclass('public.sleep_sessions') is not null),
  ('0041_calendar_alert_claims', to_regclass('public.calendar_alert_claims') is not null),
  ('0042_health_import',        exists (select 1 from pg_proc where proname = 'import_health' and pronamespace = 'public'::regnamespace)),
  ('0043_set_types_supersets',  exists (select 1 from information_schema.columns
                                        where table_schema = 'public' and table_name = 'exercise_logs' and column_name = 'set_type')),
  ('0044_restore_newer_columns', exists (select 1 from pg_proc where proname = 'audit_restore' and pronamespace = 'public'::regnamespace
                                        and prosrc like '%v_known%'))
) as m(migration, ok)
order by m.migration;
```

`0031_function_grants` only changes who may execute two functions, so it has no object to look for. Run it once if `0027` was applied before it.

## Edge Functions to redeploy

Redeploy after the migrations above, and deploy the web app **before** `google-oauth-callback` (see `PRODUCTION_READINESS_REPORT.md`).

| Function | Why |
| --- | --- |
| `send-reminders` | Shared reminder and date code changed (0029 anchor day, health reminders, unknown time zones). Now also sends calendar alerts (0041) and the smart notifications of the other modules, which need no new migration. |
| `run-automations` | Its reports leave warm-up sets out of the training volume (0043). |
| `api` | REST gateway from 0027. |
| `webhook-dispatch` | Signed, retried webhooks from 0027. |
| `google-oauth-callback`, `google-integration` | Signed OAuth state fix (report item F3). Connect one real Google account afterwards to confirm. |

## Not covered

This page cannot see the live database: it is a checklist, not a verification. Nothing here was run against a Supabase project.

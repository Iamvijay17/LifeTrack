-- 0033: optional sleep quality and sleep detail fields on the daily health log. ADDITIVE and idempotent: new nullable (or defaulted) columns only,
-- so every existing row stays as it is. Row Level Security, the Health module lock, realtime and audit already cover health_logs.
-- "refreshed" is how rested the person felt on waking (1-5).

alter table public.health_logs
  add column if not exists sleep_quality smallint check (sleep_quality is null or sleep_quality between 1 and 5),
  add column if not exists sleep_latency_minutes smallint check (sleep_latency_minutes is null or sleep_latency_minutes between 0 and 600),
  add column if not exists awakenings smallint check (awakenings is null or awakenings between 0 and 50),
  add column if not exists awake_minutes smallint check (awake_minutes is null or awake_minutes between 0 and 1440),
  add column if not exists refreshed smallint check (refreshed is null or refreshed between 1 and 5),
  add column if not exists sleep_disturbances text[] not null default '{}' check (cardinality(sleep_disturbances) <= 10),
  add column if not exists sleep_environment text not null default '' check (char_length(sleep_environment) <= 200);

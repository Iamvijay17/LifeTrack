-- 0034: daily wellness ratings, extra sleep sessions (naps), editing a water entry, and a "health" notification category. ADDITIVE and idempotent:
-- new columns, one new table and one new function; existing rows are untouched. The night's main sleep stays on health_logs; sleep_sessions holds
-- every OTHER sleep of a day, filed under the date it ended on.

-- ------------------------------------------------------------------ wellness
alter table public.health_logs
  add column if not exists mood smallint check (mood is null or mood between 1 and 5),
  add column if not exists stress smallint check (stress is null or stress between 1 and 5),
  add column if not exists motivation smallint check (motivation is null or motivation between 1 and 5),
  add column if not exists wellbeing smallint check (wellbeing is null or wellbeing between 1 and 5),
  add column if not exists mood_tags text[] not null default '{}' check (cardinality(mood_tags) <= 10);

-- ------------------------------------------------------------ sleep_sessions
create table if not exists public.sleep_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  log_date date not null,                          -- the date the session ENDED
  kind text not null default 'nap' check (kind in ('nap', 'short_nap', 'custom')),
  start_time time not null,
  end_time time not null,                          -- earlier than start_time = it began the day before
  duration_minutes int not null check (duration_minutes between 1 and 1439),
  notes text not null default '' check (char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (start_time <> end_time),
  unique (user_id, log_date, start_time)
);

drop trigger if exists set_updated_at on public.sleep_sessions;
create trigger set_updated_at before update on public.sleep_sessions for each row execute function public.set_updated_at();
alter table public.sleep_sessions enable row level security;
alter table public.sleep_sessions force row level security;
revoke all on public.sleep_sessions from anon;
drop policy if exists "owner_all" on public.sleep_sessions;
create policy "owner_all" on public.sleep_sessions for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- the Health module lock (0015)
drop policy if exists "module_lock_gate" on public.sleep_sessions;
create policy "module_lock_gate" on public.sleep_sessions as restrictive for all to authenticated
  using ((select public.module_session_open('health', false))) with check ((select public.module_session_open('health', false)));
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sleep_sessions') then
    alter publication supabase_realtime add table public.sleep_sessions;
  end if;
end $$;

-- ----------------------------------------------------- audit history (0027)
create or replace function public._audit_gate(p_entity text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when p_entity in ('transactions', 'budgets', 'savings_goals', 'recurring_rules') then public.module_session_open('finance', true)
    when p_entity in ('notes', 'journal_entries') then public.module_session_open('notes', true)
    when p_entity in ('health_logs', 'body_measurements', 'sleep_sessions') then public.module_session_open('health', false)
    when p_entity in ('workouts', 'exercise_logs') then public.module_session_open('fitness', false)
    when p_entity in ('food_logs', 'nutrition_settings', 'water_logs') then public.module_session_open('nutrition', false)
    when p_entity in ('job_applications', 'application_history', 'interview_events') then public.module_session_open('jobs', false)
    else true end
$$;
create or replace function public._audit_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['learning_topics', 'goals', 'tasks', 'habits', 'habit_logs', 'study_sessions', 'job_applications', 'interview_events', 'exercises', 'routines',
    'workouts', 'exercise_logs', 'body_measurements', 'health_logs', 'foods', 'food_logs', 'recurring_rules', 'transactions', 'budgets', 'journal_entries',
    'milestones', 'notes', 'savings_goals', 'reminders', 'calendar_events', 'challenges', 'automation_workflows', 'user_settings', 'sleep_sessions']
$$;
drop trigger if exists audit_capture on public.sleep_sessions;
create trigger audit_capture after insert or update or delete on public.sleep_sessions for each row execute function public.audit_capture();

-- ------------------------------------------------------ editing a water drink
-- Like log_water / delete_water_log (0009): the entry and the day's total change together, as the caller, so RLS applies.
create or replace function public.update_water_log(p_id uuid, p_ml int, p_time time default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  before public.water_logs;
  w public.water_logs;
  h public.health_logs;
begin
  if p_ml is null or p_ml < 1 or p_ml > 5000 then raise exception 'Water amount must be between 1 and 5000 ml' using errcode = '23514'; end if;
  select * into before from public.water_logs where id = p_id for update;
  if not found then raise exception 'That water entry no longer exists' using errcode = 'P0002'; end if;
  update public.water_logs set amount_ml = p_ml, log_time = p_time where id = p_id returning * into w;
  insert into public.health_logs (log_date, water_ml) values (w.log_date, least(20000, p_ml))
    on conflict (user_id, log_date) do update set water_ml = greatest(0, least(20000, public.health_logs.water_ml + p_ml - before.amount_ml))
    returning * into h;
  return jsonb_build_object('entry', to_jsonb(w), 'health', to_jsonb(h));
end $$;
revoke all on function public.update_water_log(uuid, int, time) from public, anon;
grant execute on function public.update_water_log(uuid, int, time) to authenticated;

-- ----------------------------------------------------- notification category
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('task','study','workout','habit','bill','custom','system','event','job','goal','health'));

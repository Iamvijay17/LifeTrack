-- 0036: Time Audit + Routine Automation (server runs). ADDITIVE and idempotent: two new tables and a few new columns; nothing existing is
-- altered in meaning, renamed or dropped.
--
--  * time_categories      the person's OWN categories for the time log (the built-in ones - Work, Study, Sleep ... - live in code, see
--                         packages/core/src/timeAudit.js). `productive` says whether the time counts towards the productive hours.
--  * time_entries         one block of time: start_at .. end_at (absolute instants, so a block may cross midnight and the screens cut it
--                         per local day). end_at is null while a timer is running. A trigger refuses two blocks that overlap and a unique
--                         index allows one running timer per person, so neither device nor tab can double-book the clock.
--  * automation_workflows.timezone / notify_on   a routine's own time zone (null = the account's) and when it should tell the person
--                         about its runs ('always' | 'failure' | 'never').
--  * automation_executions.source   'app' (a screen ran it) or 'server' (the run-automations Edge Function ran it with the app closed).
--
-- Nothing here deletes user data. Time entries can only be read, written and removed by their owner (RLS, same as every other table).

-- ------------------------------------------------------------------------------------------------------ time categories
create table if not exists public.time_categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  color text not null default '#7c5cff' check (color ~ '^#[0-9a-fA-F]{6}$'),
  productive boolean not null default false,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists time_categories_name_uq on public.time_categories (user_id, lower(btrim(name)));

-- ---------------------------------------------------------------------------------------------------------- time entries
create table if not exists public.time_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category text not null default 'other' check (category ~ '^[a-z][a-z_]{0,29}$'),   -- a built-in key, or 'custom' with custom_category_id
  custom_category_id uuid references public.time_categories(id) on delete restrict,    -- archive a category that is in use instead of deleting it
  start_at timestamptz not null,
  end_at timestamptz,                                                                  -- null = the timer is still running
  note text not null default '' check (char_length(note) <= 500),
  source text not null default 'manual' check (source in ('manual', 'timer')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint time_entries_order check (end_at is null or end_at > start_at),
  constraint time_entries_max_len check (end_at is null or end_at - start_at <= interval '24 hours'),
  constraint time_entries_custom_ref check ((category = 'custom') = (custom_category_id is not null))
);
create index if not exists time_entries_user_start_idx on public.time_entries (user_id, start_at desc);
create index if not exists time_entries_category_idx on public.time_entries (custom_category_id) where custom_category_id is not null;
-- One running timer per person.
create unique index if not exists time_entries_one_running_uq on public.time_entries (user_id) where end_at is null;

-- Overlap guard. A running timer counts as "until now". The advisory lock serialises two writers of the same person, so two devices cannot
-- both slip a block into the same gap. SQLSTATE 23P01 (exclusion_violation) is what the apps turn into "that time is already taken".
create or replace function public.time_entries_no_overlap() returns trigger language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('time_entries:' || new.user_id::text, 0));
  if exists (
    select 1 from public.time_entries o
    where o.user_id = new.user_id and o.id <> new.id
      and o.start_at < coalesce(new.end_at, greatest(new.start_at, now()) + interval '1 microsecond')
      and new.start_at < coalesce(o.end_at, greatest(o.start_at, now()) + interval '1 microsecond')
  ) then
    raise exception 'time_entry_overlap' using errcode = '23P01', hint = 'That time is already taken by another entry.';
  end if;
  return new;
end $$;
revoke all on function public.time_entries_no_overlap() from public, anon, authenticated;

drop trigger if exists time_entries_no_overlap on public.time_entries;
create trigger time_entries_no_overlap before insert or update of start_at, end_at, user_id on public.time_entries
  for each row execute function public.time_entries_no_overlap();

-- ------------------------------------------------------------------------------------------ routines: new columns and an index
alter table public.automation_workflows
  -- 'never' keeps every existing routine exactly as it behaved before (no extra notifications); the new Routines templates start at 'failure'.
  add column if not exists timezone text check (timezone is null or char_length(timezone) between 1 and 64),
  add column if not exists notify_on text not null default 'never' check (notify_on in ('always', 'failure', 'never'));
alter table public.automation_executions
  add column if not exists source text not null default 'app' check (source in ('app', 'server'));
-- The server job scans every switched-on routine of every person once a minute.
create index if not exists automation_workflows_enabled_idx on public.automation_workflows (user_id) where enabled;

-- --------------------------------------------------------------------------------- triggers, RLS, realtime (like every other table)
do $$
declare t text;
begin
  foreach t in array array['time_categories', 'time_entries'] loop
    execute format('drop trigger if exists set_updated_at on public.%I', t);
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('drop policy if exists "owner_all" on public.%I', t);
    execute format('create policy "owner_all" on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- A block can only point at the person's own custom category (the same-owner guard from 0004).
drop trigger if exists fk_owner on public.time_entries;
create trigger fk_owner before insert or update on public.time_entries
  for each row execute function public.check_fk_owner('custom_category_id', 'time_categories');

-- ------------------------------------------------------------------------------------------------------------ feature flags
insert into public.feature_flags (key, name, description, kind, module, is_protected, default_value) values
  ('module.time_audit', 'Time Audit', 'The Time Audit pages and menu entry.', 'release', 'time', false, true),
  ('module.then_now', 'Then vs Now', 'The Then vs Now progress comparison page and menu entry.', 'release', 'thennow', false, true)
on conflict (key) do nothing;
insert into public.feature_flag_envs (flag_key, env, enabled, default_value)
  select f.key, e.env, true, true from public.feature_flags f cross join (values ('development'), ('staging'), ('production')) e(env)
  where f.key in ('module.time_audit', 'module.then_now')
on conflict do nothing;

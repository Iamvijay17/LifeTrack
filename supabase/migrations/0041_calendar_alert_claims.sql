-- 0041: a calendar alert is raised once, even if its notification is deleted. ADDITIVE and idempotent: one table, one trigger on notifications and four
-- partial indexes; no existing row changes. Needs 0011 and 0013.
--
-- The send-reminders job now raises the alerts of events and timed tasks every minute, next to the open apps, and an alert may still be raised up to 15
-- minutes after its time. notifications_dedupe_uq makes one of them win, but only while the notification exists: a person who reads an alert and deletes it
-- straight away would get it again a minute later. So every alert that is raised also leaves a claim here, which deleting the notification does not remove,
-- and raising the same alert again fails exactly like a duplicate key does (23505), which every version of the apps already treats as "someone else did it".
--
-- An alert's key is  cal:<event|task>:<id>:<occurrence>:<minutes>@<the time it is for>.  Web pages opened before this release leave out the "@…" part; for
-- the half hour in which the same alert could still be raised, a key with it and the same key without it count as one, so an old tab cannot repeat an alert.

create table if not exists public.calendar_alert_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  alert_key text not null check (char_length(alert_key) <= 300),
  claimed_at timestamptz not null default now(),
  primary key (user_id, alert_key)
);
create index if not exists calendar_alert_claims_age_idx on public.calendar_alert_claims (user_id, claimed_at);
alter table public.calendar_alert_claims enable row level security;
alter table public.calendar_alert_claims force row level security;
revoke all on public.calendar_alert_claims from public, anon, authenticated;
-- No policies on purpose: only the trigger below reads or writes it.

-- AFTER insert: the row's owner has been checked by row-level security and the unique dedupe key by then, and an upsert that only updates never gets here.
create or replace function public.claim_calendar_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_base text := split_part(new.dedupe_key, '@', 1);
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text || v_base, 0)); -- an old and a new key for one alert take turns
  if exists (
    select 1 from public.calendar_alert_claims c
     where c.user_id = new.user_id
       and c.claimed_at > now() - interval '30 minutes'
       and (c.alert_key = new.dedupe_key
            or (split_part(c.alert_key, '@', 1) = v_base and (c.alert_key = v_base or new.dedupe_key = v_base)))
  ) then
    raise exception 'This calendar alert was already raised.' using errcode = '23505';
  end if;
  insert into public.calendar_alert_claims (user_id, alert_key) values (new.user_id, new.dedupe_key)
    on conflict (user_id, alert_key) do update set claimed_at = now();
  delete from public.calendar_alert_claims where user_id = new.user_id and claimed_at < now() - interval '2 days'; -- keeps the table small
  return null;
end $$;
revoke all on function public.claim_calendar_alert() from public, anon, authenticated;

drop trigger if exists claim_calendar_alert on public.notifications;
create trigger claim_calendar_alert after insert on public.notifications
  for each row when (new.dedupe_key like 'cal:%') execute function public.claim_calendar_alert();

-- What the job looks up every minute: only rows that have an alert, or an occurrence that was changed.
create index if not exists calendar_events_alerts_idx on public.calendar_events (starts_at) where alert_minutes <> '{}';
create index if not exists tasks_alerts_idx on public.tasks (due_date) where alert_minutes <> '{}';
create index if not exists calendar_exceptions_date_idx on public.calendar_event_exceptions (occurrence_date);
create index if not exists calendar_exceptions_start_idx on public.calendar_event_exceptions (starts_at) where starts_at is not null;

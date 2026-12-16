-- 0037: Smart banners and announcements. ADDITIVE and idempotent: one new column and one new table; nothing existing is altered in meaning, renamed or dropped.
--
--  * user_settings.banner_state   what a person did about banners: which they dismissed, which they have seen how often, which setup questions they
--                                 chose to skip, the last release notes they read, and their announcement preferences. One small jsonb object, bounded
--                                 to 64 KB, shaped and merged by packages/core/src/banners.js. It rides on the existing user_settings row, so it is
--                                 owned by the person (RLS from 0002), synced to every device by the existing Realtime subscription, and carried
--                                 by backups, with no new table to isolate.
--  * announcements                product news, offers, feature releases and maintenance notices shown in the banner slot of every app. Everyone signed in
--                                 can READ the live ones (enabled, inside their dates); only a platform administrator (public.is_platform_admin(),
--                                 0027) can write, and sees the rest. The table holds no personal data and no per-person state: targeting
--                                 (platform, account age, app version, rollout) is evaluated by the app against the person's own data, and what a
--                                 person dismissed lives in their own banner_state, never here.
-- Nothing here deletes user data.

-- --------------------------------------------------------------------------------------------------------------- user_settings.banner_state
alter table public.user_settings
  add column if not exists banner_state jsonb not null default '{}'::jsonb;
alter table public.user_settings drop constraint if exists user_settings_banner_state_shape;
alter table public.user_settings add constraint user_settings_banner_state_shape
  check (jsonb_typeof(banner_state) = 'object' and octet_length(banner_state::text) <= 65536);

-- ------------------------------------------------------------------------------------------------------------------------- announcements
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  -- A stable name the apps remember dismissals by ("ann:" + key). Changing it makes the announcement new again for everyone, so edit the text, not the key.
  key text not null unique check (key ~ '^[a-z0-9][a-z0-9_.-]{0,59}$'),
  kind text not null default 'promo' check (kind in ('promo', 'offer', 'feature', 'maintenance', 'success', 'update', 'reminder')),
  severity text check (severity is null or severity in ('info', 'success', 'warning', 'critical', 'promo')),  -- null = the kind's usual severity
  title text not null check (char_length(btrim(title)) between 1 and 90),
  body text not null default '' check (char_length(body) <= 280),
  icon text check (icon is null or icon ~ '^[a-z]{2,20}$'),
  illustration text check (illustration is null or illustration in ('rocket', 'trophy', 'gift', 'chart', 'shield', 'sparkle')),   -- a built-in picture, never a URL
  -- { "label": "See offer", "action": { "type": "route", "to": "/finance" } }. The apps accept only a fixed set of action types (banners.js normalizeAction);
  -- anything else is dropped there, so a button can open a screen or an https link and nothing more.
  cta_primary jsonb check (cta_primary is null or (jsonb_typeof(cta_primary) = 'object' and octet_length(cta_primary::text) <= 1024)),
  cta_secondary jsonb check (cta_secondary is null or (jsonb_typeof(cta_secondary) = 'object' and octet_length(cta_secondary::text) <= 1024)),
  dismissible boolean not null default true,
  dismiss_days integer check (dismiss_days is null or dismiss_days between 0 and 3650),   -- null = for good (announcements); N = comes back after N days
  priority integer not null default 20 check (priority between 0 and 100),
  starts_at timestamptz,
  ends_at timestamptz,
  -- { platforms: ["web","mobile"], min_account_age_days, max_account_age_days, min_version, max_version, rollout_percent, onboarding_done }
  audience jsonb not null default '{}'::jsonb check (jsonb_typeof(audience) = 'object' and octet_length(audience::text) <= 2048),
  max_impressions integer check (max_impressions is null or max_impressions between 1 and 1000),
  cooldown_hours integer check (cooldown_hours is null or cooldown_hours between 0 and 8760),
  enabled boolean not null default true,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint announcements_window check (starts_at is null or ends_at is null or ends_at > starts_at)
);
-- The apps read "everything enabled that has not ended" on start, on focus and every few minutes.
create index if not exists announcements_live_idx on public.announcements (ends_at) where enabled;
create index if not exists announcements_created_by_idx on public.announcements (created_by) where created_by is not null;

drop trigger if exists set_updated_at on public.announcements;
create trigger set_updated_at before update on public.announcements for each row execute function public.set_updated_at();

alter table public.announcements enable row level security;
alter table public.announcements force row level security;
revoke all on public.announcements from public, anon, authenticated;
grant select, insert, update, delete on public.announcements to authenticated;

-- Everyone signed in: what is live. A start up to 15 minutes ahead is visible so a device that refreshes now has it in time; the apps hold it back
-- until its exact start. Administrators: everything, and the only ones who can write.
drop policy if exists announcements_read_live on public.announcements;
create policy announcements_read_live on public.announcements for select to authenticated
  using (enabled and (starts_at is null or starts_at <= now() + interval '15 minutes') and (ends_at is null or ends_at > now()));
drop policy if exists announcements_admin_all on public.announcements;
create policy announcements_admin_all on public.announcements for all to authenticated
  using (public.is_platform_admin()) with check (public.is_platform_admin());

-- Live updates: an announcement published or withdrawn appears on open devices without a reload.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'announcements') then
    alter publication supabase_realtime add table public.announcements;
  end if;
end $$;

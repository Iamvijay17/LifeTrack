-- 0039: a push token stays with the phone that registered it, and "Send test" for webhooks is rate limited. ADDITIVE and idempotent: one table, one function
-- overload and two function bodies; no existing row changes. Needs 0006 and 0027.
--
-- 1. register_push_token moved a token to whoever called it, so an account that knew someone else's token took over their phone's pushes. The app now sends a
--    secret that never leaves the phone (kept in its keychain). Only the SHA-256 of the token and of the secret are stored, apart from the token row, so the
--    claim outlives sign-out. A claimed token moves to another account only with the same secret; the account that already holds it may replace the secret
--    (reinstall). Tokens no new app build has registered yet have no claim and move as before, so shared phones and older builds keep working.
-- 2. queue_webhook_test had no limit: 5 test events a minute per person now.

create table if not exists public.push_token_claims (
  token_hash text primary key,
  install_hash text not null,
  created_at timestamptz not null default now()
);
alter table public.push_token_claims enable row level security;
alter table public.push_token_claims force row level security;
revoke all on public.push_token_claims from public, anon, authenticated;
-- No policies on purpose: only register_push_token reads or writes it.

create or replace function public.register_push_token(p_token text, p_platform text, p_device_name text, p_install_secret text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_token text := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  v_proof text := case when char_length(p_install_secret) >= 32 then encode(sha256(convert_to(p_install_secret, 'UTF8')), 'hex') end;
  v_claim text;
begin
  if v_uid is null then raise exception 'not authenticated'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_token, 0)); -- two accounts must not both pass the check below
  select install_hash into v_claim from public.push_token_claims where token_hash = v_token;
  if v_claim is not null and v_claim is distinct from v_proof
     and not exists (select 1 from public.device_push_tokens where token = p_token and user_id = v_uid) then
    raise exception 'This device is registered to another account.' using errcode = '42501';
  end if;
  insert into public.device_push_tokens (user_id, token, platform, device_name)
  values (v_uid, p_token, p_platform, left(coalesce(p_device_name, ''), 80))
  on conflict (token) do update
    set user_id = v_uid, platform = excluded.platform, device_name = excluded.device_name, last_seen_at = now();
  if v_proof is not null then
    insert into public.push_token_claims (token_hash, install_hash) values (v_token, v_proof)
    on conflict (token_hash) do update set install_hash = excluded.install_hash;
  end if;
end $$;
revoke all on function public.register_push_token(text, text, text, text) from public, anon;
grant execute on function public.register_push_token(text, text, text, text) to authenticated;

-- Older app builds call with three arguments: same rules, with no secret.
create or replace function public.register_push_token(p_token text, p_platform text, p_device_name text default '')
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.register_push_token(p_token, p_platform, p_device_name, null::text);
end $$;

create or replace function public.queue_webhook_test(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._require_unlocked(); v_id uuid;
begin
  if not exists (select 1 from public.webhook_endpoints where id = p_id and user_id = v_uid) then raise exception 'That webhook was not found.' using errcode = 'P0002'; end if;
  if not (public._rate_hit('webhook-test:' || v_uid, 5, 60) ->> 'allowed')::boolean then
    raise exception 'Too many test events. Try again in a minute.' using errcode = '54000';
  end if;
  insert into public.webhook_deliveries (endpoint_id, user_id, event_type, event_key, payload)
    values (p_id, v_uid, 'webhook.test', 'webhook.test:' || gen_random_uuid()::text,
            jsonb_build_object('type', 'webhook.test', 'created_at', now(), 'data', jsonb_build_object('message', 'This is a test event from LifeTrack.')))
    returning id into v_id;
  return v_id;
end $$;
revoke all on function public.queue_webhook_test(uuid) from public, anon;
grant execute on function public.queue_webhook_test(uuid) to authenticated;

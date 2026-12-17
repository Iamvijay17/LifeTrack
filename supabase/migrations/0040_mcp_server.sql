-- 0040: MCP server access. Lets a person connect an external AI client (ChatGPT, Claude, MCP Inspector, ...) to their own LifeTrack data through the
-- MCP server in apps/mcp-server. ADDITIVE and idempotent: one new role, new tables and new functions; no existing table, policy or function changes.
-- Needs 0012 (app lock) and 0027 (audit history, rate windows). Off for everyone until they turn it on in Settings -> Integrations -> MCP Server.
--
--  * The MCP server is its own OAuth 2.1 authorization server. Its tokens are opaque, are valid only at that server, and only their SHA-256 hashes are
--    stored. No Supabase token is ever given to a client.
--  * The server reaches the bookkeeping below as the role `mcp_server`, which can run the server functions and nothing else: it has no table privileges.
--    It reads and writes a person's LifeTrack data as `authenticated` with that person's id, so row-level security (and the app lock) apply to it.
--  * Clients of the database (anon / authenticated) can read their own connections and activity, and change them only through the functions below.
--    Granting access needs an UNLOCKED session; taking access away does not.

do $$
begin
  if to_regclass('public.rate_windows') is null or to_regprocedure('public._require_unlocked()') is null then
    raise exception 'Run 0012_security.sql and 0027_platform.sql first.';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'mcp_server') then
    create role mcp_server nologin noinherit;
  end if;
  -- PostgREST connects as `authenticator` and switches to the role named in the token.
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    grant mcp_server to authenticator;
  end if;
end $$;
grant usage on schema public to mcp_server;

-- ------------------------------------------------------------------------------------------------------------------ tables
create table if not exists public.mcp_settings (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

-- Applications that registered themselves (RFC 7591). Registration grants nothing: a person still has to approve.
create table if not exists public.mcp_clients (
  client_id text primary key check (client_id ~ '^mcp_client_[A-Za-z0-9_-]{22,64}$'),
  name text not null check (char_length(name) between 1 and 100),
  redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 10),
  created_at timestamptz not null default now()
);

-- One row per thing that may act for a person: an approved OAuth client, or a personal access token. `tools` is the exact list of tools it may call.
create table if not exists public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('oauth', 'token')),
  client_id text references public.mcp_clients(client_id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  redirect_host text not null default '' check (char_length(redirect_host) <= 255),
  tools text[] not null default '{}' check (cardinality(tools) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz,
  token_days integer check (token_days between 1 and 365),  -- tokens: the lifetime the person chose, used again on regenerate
  revoked_at timestamptz,
  authorized_at timestamptz,               -- OAuth: set when the client first exchanged its code for a token
  last_used_at timestamptz,
  request_count bigint not null default 0,
  check ((kind = 'oauth') = (client_id is not null))
);
create index if not exists mcp_connections_user_idx on public.mcp_connections (user_id, created_at desc);
create index if not exists mcp_connections_client_idx on public.mcp_connections (client_id) where client_id is not null;

create table if not exists public.mcp_tokens (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  connection_id uuid not null references public.mcp_connections(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('access', 'refresh', 'personal')),
  expires_at timestamptz not null,
  used_at timestamptz,                     -- a refresh token is single use: a second use revokes the connection's tokens
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists mcp_tokens_connection_idx on public.mcp_tokens (connection_id);
create index if not exists mcp_tokens_user_idx on public.mcp_tokens (user_id);
create index if not exists mcp_tokens_expiry_idx on public.mcp_tokens (expires_at);

-- An authorization in progress: created by /authorize, approved in the LifeTrack app, redeemed once at /token.
create table if not exists public.mcp_auth_requests (
  id uuid primary key default gen_random_uuid(),
  client_id text not null references public.mcp_clients(client_id) on delete cascade,
  redirect_uri text not null check (char_length(redirect_uri) <= 2000),
  state text check (state is null or char_length(state) <= 2000),
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  issuer text not null check (char_length(issuer) <= 500),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  user_id uuid references auth.users(id) on delete cascade,
  connection_id uuid references public.mcp_connections(id) on delete cascade,
  code_hash text unique check (code_hash is null or code_hash ~ '^[0-9a-f]{64}$'),
  code_expires_at timestamptz,
  code_used_at timestamptz
);
create index if not exists mcp_auth_requests_client_idx on public.mcp_auth_requests (client_id);
create index if not exists mcp_auth_requests_expiry_idx on public.mcp_auth_requests (expires_at);
create index if not exists mcp_auth_requests_user_idx on public.mcp_auth_requests (user_id) where user_id is not null;
create index if not exists mcp_auth_requests_connection_idx on public.mcp_auth_requests (connection_id) where connection_id is not null;

-- What a client did. Names and outcomes only: never arguments, results or tokens.
create table if not exists public.mcp_activity (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid references public.mcp_connections(id) on delete set null,
  client_name text not null default '' check (char_length(client_name) <= 100),
  name text not null check (char_length(name) <= 100),
  kind text not null default 'tool' check (kind in ('tool', 'resource')),
  operation text not null check (operation in ('read', 'write')),
  status text not null check (status in ('ok', 'denied', 'error', 'preview')),
  error_code text check (error_code is null or char_length(error_code) <= 40),
  detail text not null default '' check (char_length(detail) <= 200),
  duration_ms integer not null default 0,
  request_id text check (request_id is null or char_length(request_id) <= 64),
  created_at timestamptz not null default now()
);
create index if not exists mcp_activity_user_idx on public.mcp_activity (user_id, created_at desc);
create index if not exists mcp_activity_connection_idx on public.mcp_activity (connection_id) where connection_id is not null;
create index if not exists mcp_activity_created_idx on public.mcp_activity (created_at);

-- The server's own heartbeat (one row), so the app can show whether it is really running and where.
create table if not exists public.mcp_server_status (
  id integer primary key default 1 check (id = 1),
  public_url text not null check (char_length(public_url) <= 500),
  version text not null default '' check (char_length(version) <= 40),
  transport text not null default 'streamable-http' check (char_length(transport) <= 40),
  last_seen_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['mcp_settings', 'mcp_clients', 'mcp_connections', 'mcp_tokens', 'mcp_auth_requests', 'mcp_activity', 'mcp_server_status'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, mcp_server', t);
  end loop;
  foreach t in array array['mcp_settings', 'mcp_connections', 'mcp_activity'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists "owner_read" on public.%I', t);
    execute format('create policy "owner_read" on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end $$;
grant select on public.mcp_server_status to authenticated;
drop policy if exists "signed_in_read" on public.mcp_server_status;
create policy "signed_in_read" on public.mcp_server_status for select to authenticated using (true);

-- ------------------------------------------------------------------------------------------------------------------ helpers
create or replace function public._mcp_token(p_prefix text) returns text
language sql volatile set search_path = '' as $$
  select p_prefix || replace(replace(replace(encode(extensions.gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=', '')
$$;
create or replace function public._mcp_hash(p_value text) returns text
language sql immutable set search_path = '' as $$ select encode(extensions.digest(p_value, 'sha256'), 'hex') $$;
create or replace function public._mcp_tools(p_tools text[]) returns text[]
language plpgsql immutable set search_path = '' as $$
declare v text[];
begin
  select coalesce(array_agg(distinct t order by t), '{}') into v from unnest(coalesce(p_tools, '{}'::text[])) t;
  if cardinality(v) > 80 or exists (select 1 from unnest(v) t where t is null or t !~ '^[a-z][a-z0-9_]{2,59}$') then
    raise exception 'Invalid tool list.' using errcode = '22023';
  end if;
  return v;
end $$;
create or replace function public._mcp_enabled(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.enabled from public.mcp_settings s where s.user_id = p_user), false)
$$;
create or replace function public._mcp_revoke(p_connection uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.mcp_connections set revoked_at = coalesce(revoked_at, now()), updated_at = now() where id = p_connection;
  update public.mcp_tokens set revoked_at = coalesce(revoked_at, now()) where connection_id = p_connection;
end $$;

-- ------------------------------------------------------------------------------------------------------------------ for the person (the app)
create or replace function public.mcp_set_enabled(p_enabled boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  if p_enabled then perform public._require_unlocked(); end if;
  insert into public.mcp_settings (user_id, enabled) values (v_uid, coalesce(p_enabled, false))
    on conflict (user_id) do update set enabled = excluded.enabled, updated_at = now();
  perform public._audit_insert(v_uid, 'config', null, 'mcp_server', null, case when p_enabled then 'MCP access turned on' else 'MCP access turned off' end, '{}', null, null, false);
  return coalesce(p_enabled, false);
end $$;

-- What the consent screen shows.
create or replace function public.mcp_auth_request(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._require_unlocked(); r record;
begin
  select a.*, c.name as client_name into r from public.mcp_auth_requests a join public.mcp_clients c on c.client_id = a.client_id
    where a.id = p_id and a.user_id is null and a.expires_at > now();
  if not found then return null; end if;
  return jsonb_build_object('id', r.id, 'client_name', r.client_name, 'redirect_uri', r.redirect_uri, 'expires_at', r.expires_at, 'enabled', public._mcp_enabled(v_uid));
end $$;

-- Approving mints a one-time code. The app sends the browser to redirect_uri with code, state and iss.
create or replace function public.mcp_approve(p_id uuid, p_tools text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._require_unlocked(); r record; v_tools text[] := public._mcp_tools(p_tools); v_code text; v_conn uuid; old uuid;
begin
  if not public._mcp_enabled(v_uid) then raise exception 'Turn on MCP access first.' using errcode = '55000'; end if;
  if cardinality(v_tools) = 0 then raise exception 'Choose at least one permission.' using errcode = '22023'; end if;
  select a.*, c.name as client_name into r from public.mcp_auth_requests a join public.mcp_clients c on c.client_id = a.client_id
    where a.id = p_id and a.user_id is null and a.expires_at > now() for update of a;
  if not found then raise exception 'This request has expired. Start the connection again from the app you are connecting.' using errcode = 'P0002'; end if;
  -- the same registered client connecting again replaces its earlier grant
  for old in select id from public.mcp_connections where user_id = v_uid and client_id = r.client_id and revoked_at is null loop
    perform public._mcp_revoke(old);
  end loop;
  insert into public.mcp_connections (user_id, kind, client_id, name, redirect_host, tools)
    values (v_uid, 'oauth', r.client_id, r.client_name, left(coalesce(substring(r.redirect_uri from '^[a-z]+://([^/?#]+)'), ''), 255), v_tools)
    returning id into v_conn;
  v_code := public._mcp_token('lt_mcp_code_');
  update public.mcp_auth_requests set user_id = v_uid, connection_id = v_conn, code_hash = public._mcp_hash(v_code),
    code_expires_at = now() + interval '2 minutes', expires_at = now() + interval '2 minutes' where id = p_id;
  perform public._audit_insert(v_uid, 'permission', null, 'mcp_connection', v_conn::text, left('MCP client approved: ' || r.client_name, 200), '{}', null,
    jsonb_build_object('name', r.client_name, 'tools', v_tools), false);
  return jsonb_build_object('redirect_uri', r.redirect_uri, 'code', v_code, 'state', r.state, 'iss', r.issuer);
end $$;

create or replace function public.mcp_deny(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); r public.mcp_auth_requests;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  delete from public.mcp_auth_requests where id = p_id and user_id is null and expires_at > now() returning * into r;
  if not found then return null; end if;
  return jsonb_build_object('redirect_uri', r.redirect_uri, 'state', r.state, 'iss', r.issuer);
end $$;

create or replace function public.mcp_set_tools(p_connection uuid, p_tools text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._require_unlocked(); v_tools text[] := public._mcp_tools(p_tools); v_name text;
begin
  update public.mcp_connections set tools = v_tools, updated_at = now() where id = p_connection and user_id = v_uid and revoked_at is null returning name into v_name;
  if v_name is null then raise exception 'That connection was not found, or is revoked.' using errcode = 'P0002'; end if;
  perform public._audit_insert(v_uid, 'permission', null, 'mcp_connection', p_connection::text, left('MCP permissions changed: ' || v_name, 200), '{}', null,
    jsonb_build_object('tools', v_tools), false);
end $$;

create or replace function public.mcp_revoke_connection(p_connection uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_name text;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  select name into v_name from public.mcp_connections where id = p_connection and user_id = v_uid and revoked_at is null;
  if v_name is null then raise exception 'That connection was not found, or is already revoked.' using errcode = 'P0002'; end if;
  perform public._mcp_revoke(p_connection);
  perform public._audit_insert(v_uid, 'permission', null, 'mcp_connection', p_connection::text, left('MCP access revoked: ' || v_name, 200), '{}', null, null, false);
end $$;

create or replace function public.mcp_revoke_all() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_id uuid; n integer := 0;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  for v_id in select id from public.mcp_connections where user_id = v_uid and revoked_at is null loop
    perform public._mcp_revoke(v_id);
    n := n + 1;
  end loop;
  if n > 0 then
    perform public._audit_insert(v_uid, 'permission', null, 'mcp_connection', null, format('All MCP access revoked (%s)', n), '{}', null, null, false);
  end if;
  return n;
end $$;

-- A personal access token, for clients that take a bearer token instead of signing in (MCP Inspector, local tools). Shown once.
create or replace function public.mcp_create_token(p_name text, p_tools text[], p_expires_days integer default 90) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._require_unlocked(); v_tools text[] := public._mcp_tools(p_tools); v_token text; v_conn uuid; v_exp timestamptz;
begin
  if not public._mcp_enabled(v_uid) then raise exception 'Turn on MCP access first.' using errcode = '55000'; end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 60 then raise exception 'Give the token a name (up to 60 characters).' using errcode = '22023'; end if;
  if cardinality(v_tools) = 0 then raise exception 'Choose at least one permission.' using errcode = '22023'; end if;
  if p_expires_days is null or p_expires_days not between 1 and 365 then raise exception 'Expiry must be 1 to 365 days.' using errcode = '22023'; end if;
  if (select count(*) from public.mcp_connections where user_id = v_uid and kind = 'token' and revoked_at is null and expires_at > now()) >= 10 then
    raise exception 'You can have at most 10 active tokens. Revoke one first.' using errcode = '54000';
  end if;
  v_exp := now() + make_interval(days => p_expires_days);
  insert into public.mcp_connections (user_id, kind, name, tools, expires_at, token_days)
    values (v_uid, 'token', btrim(p_name), v_tools, v_exp, p_expires_days) returning id into v_conn;
  v_token := public._mcp_token('lt_mcp_pt_');
  insert into public.mcp_tokens (hash, connection_id, user_id, kind, expires_at) values (public._mcp_hash(v_token), v_conn, v_uid, 'personal', v_exp);
  perform public._audit_insert(v_uid, 'permission', null, 'mcp_connection', v_conn::text, left('MCP token created: ' || btrim(p_name), 200), '{}', null,
    jsonb_build_object('name', btrim(p_name), 'tools', v_tools, 'expires_at', v_exp), false);
  return jsonb_build_object('token', v_token, 'id', v_conn, 'expires_at', v_exp);
end $$;

-- New secret, same name and permissions; the old one stops working at once.
create or replace function public.mcp_rotate_token(p_connection uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._require_unlocked(); c public.mcp_connections; v_token text; v_exp timestamptz;
begin
  if not public._mcp_enabled(v_uid) then raise exception 'Turn on MCP access first.' using errcode = '55000'; end if;
  select * into c from public.mcp_connections where id = p_connection and user_id = v_uid and kind = 'token' and revoked_at is null for update;
  if not found then raise exception 'That token was not found, or is revoked.' using errcode = 'P0002'; end if;
  -- keep the lifetime the person chose, counted from now
  v_exp := now() + make_interval(days => c.token_days);
  delete from public.mcp_tokens where connection_id = c.id;
  v_token := public._mcp_token('lt_mcp_pt_');
  insert into public.mcp_tokens (hash, connection_id, user_id, kind, expires_at) values (public._mcp_hash(v_token), c.id, v_uid, 'personal', v_exp);
  update public.mcp_connections set expires_at = v_exp, updated_at = now() where id = c.id;
  perform public._audit_insert(v_uid, 'permission', null, 'mcp_connection', c.id::text, left('MCP token regenerated: ' || c.name, 200), '{}', null, null, false);
  return jsonb_build_object('token', v_token, 'id', c.id, 'expires_at', v_exp);
end $$;

create or replace function public.mcp_clear_activity() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := public._require_unlocked(); n integer;
begin
  with d as (delete from public.mcp_activity where user_id = v_uid returning 1) select count(*) into n from d;
  return n;
end $$;

-- ------------------------------------------------------------------------------------------------------------------ for the MCP server only
create or replace function public.mcp_srv_register_client(p_name text, p_redirect_uris text[]) returns text
language plpgsql security definer set search_path = '' as $$
declare v_id text;
begin
  if not (public._rate_hit('mcp:register', 30, 60) ->> 'allowed')::boolean then raise exception 'mcp_rate_limited' using errcode = '54000'; end if;
  delete from public.mcp_clients c where c.created_at < now() - interval '1 day'
    and not exists (select 1 from public.mcp_connections x where x.client_id = c.client_id);
  if (select count(*) from public.mcp_clients) >= 2000 then raise exception 'mcp_registration_full' using errcode = '54000'; end if;
  v_id := public._mcp_token('mcp_client_');
  insert into public.mcp_clients (client_id, name, redirect_uris) values (v_id, p_name, p_redirect_uris);
  return v_id;
end $$;

create or replace function public.mcp_srv_client(p_client_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('client_id', c.client_id, 'name', c.name, 'redirect_uris', to_jsonb(c.redirect_uris)) from public.mcp_clients c where c.client_id = p_client_id
$$;

create or replace function public.mcp_srv_auth_request(p_client_id text, p_redirect_uri text, p_state text, p_challenge text, p_issuer text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  delete from public.mcp_auth_requests where expires_at < now() - interval '1 hour';
  if (select count(*) from public.mcp_auth_requests where client_id = p_client_id and user_id is null and expires_at > now()) >= 50 then
    raise exception 'mcp_rate_limited' using errcode = '54000';
  end if;
  insert into public.mcp_auth_requests (client_id, redirect_uri, state, code_challenge, issuer)
    values (p_client_id, p_redirect_uri, p_state, p_challenge, p_issuer) returning id into v_id;
  return v_id;
end $$;

create or replace function public._mcp_issue(p_connection uuid, p_user uuid, p_access_hash text, p_refresh_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_tools text[];
begin
  insert into public.mcp_tokens (hash, connection_id, user_id, kind, expires_at) values
    (p_access_hash, p_connection, p_user, 'access', now() + interval '1 hour'),
    (p_refresh_hash, p_connection, p_user, 'refresh', now() + interval '30 days');
  -- The sign-in lasts as long as its refresh token: the app shows it as expired after that.
  update public.mcp_connections set expires_at = now() + interval '30 days' where id = p_connection;
  select tools into v_tools from public.mcp_connections where id = p_connection;
  return jsonb_build_object('ok', true, 'expires_in', 3600, 'tools', to_jsonb(v_tools));
end $$;

-- Failures are RETURNED, not raised: raising would roll back the revocation that a replayed code or refresh token triggers.
create or replace function public.mcp_srv_exchange_code(p_code_hash text, p_client_id text, p_redirect_uri text, p_challenge text, p_access_hash text, p_refresh_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.mcp_auth_requests; bad constant jsonb := jsonb_build_object('ok', false);
begin
  select * into r from public.mcp_auth_requests where code_hash = p_code_hash for update;
  if not found then return bad; end if;
  if r.code_used_at is not null then perform public._mcp_revoke(r.connection_id); return bad; end if;
  if r.client_id <> p_client_id or r.redirect_uri <> p_redirect_uri or r.code_challenge <> p_challenge or r.code_expires_at <= now() then return bad; end if;
  if not public._mcp_enabled(r.user_id) or not exists (select 1 from public.mcp_connections c where c.id = r.connection_id and c.revoked_at is null) then return bad; end if;
  update public.mcp_auth_requests set code_used_at = now() where id = r.id;
  update public.mcp_connections set authorized_at = now() where id = r.connection_id;
  return public._mcp_issue(r.connection_id, r.user_id, p_access_hash, p_refresh_hash);
end $$;

create or replace function public.mcp_srv_refresh(p_refresh_hash text, p_client_id text, p_access_hash text, p_new_refresh_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t public.mcp_tokens; c public.mcp_connections; bad constant jsonb := jsonb_build_object('ok', false);
begin
  select * into t from public.mcp_tokens where hash = p_refresh_hash and kind = 'refresh' for update;
  if not found then return bad; end if;
  select * into c from public.mcp_connections where id = t.connection_id;
  if c.client_id is distinct from p_client_id then return bad; end if;
  if t.used_at is not null then update public.mcp_tokens set revoked_at = coalesce(revoked_at, now()) where connection_id = c.id; return bad; end if;
  if t.revoked_at is not null or t.expires_at <= now() or c.revoked_at is not null or not public._mcp_enabled(t.user_id) then return bad; end if;
  update public.mcp_tokens set used_at = now() where hash = t.hash;
  return public._mcp_issue(c.id, t.user_id, p_access_hash, p_new_refresh_hash);
end $$;

-- RFC 7009. Revoking a refresh token disconnects the client; an unknown token is not an error.
create or replace function public.mcp_srv_revoke_token(p_hash text, p_client_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.mcp_tokens; c public.mcp_connections;
begin
  select * into t from public.mcp_tokens where hash = p_hash;
  if not found then return; end if;
  select * into c from public.mcp_connections where id = t.connection_id;
  if c.client_id is distinct from p_client_id then return; end if;
  if t.kind = 'refresh' then perform public._mcp_revoke(c.id);
  else update public.mcp_tokens set revoked_at = coalesce(revoked_at, now()) where hash = t.hash;
  end if;
end $$;

-- Every MCP request: is this token good, whose is it, what may it call, and is it within its rate limit?
create or replace function public.mcp_srv_authenticate(p_hash text, p_limit integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t public.mcp_tokens; c public.mcp_connections; v_rate jsonb;
begin
  select * into t from public.mcp_tokens where hash = p_hash and kind in ('access', 'personal');
  if not found then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  select * into c from public.mcp_connections where id = t.connection_id;
  if t.revoked_at is not null or c.revoked_at is not null then return jsonb_build_object('ok', false, 'reason', 'revoked'); end if;
  if t.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  if not public._mcp_enabled(t.user_id) then return jsonb_build_object('ok', false, 'reason', 'disabled'); end if;
  if not exists (select 1 from auth.users u where u.id = t.user_id) then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  v_rate := public._rate_hit('mcp:' || c.id::text, greatest(1, least(coalesce(p_limit, 60), 600)), 60);
  if not (v_rate ->> 'allowed')::boolean then return jsonb_build_object('ok', false, 'reason', 'rate_limited', 'reset_at', v_rate ->> 'reset_at'); end if;
  update public.mcp_connections set last_used_at = now(), request_count = request_count + 1 where id = c.id;
  return jsonb_build_object('ok', true, 'user_id', t.user_id, 'connection_id', c.id, 'client_id', c.client_id, 'name', c.name, 'tools', to_jsonb(c.tools),
    'expires_at', floor(extract(epoch from t.expires_at)));
end $$;

create or replace function public.mcp_srv_log(p_user uuid, p_connection uuid, p_client_name text, p_name text, p_kind text, p_operation text, p_status text,
  p_error_code text, p_detail text, p_duration_ms integer, p_request_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.mcp_activity (user_id, connection_id, client_name, name, kind, operation, status, error_code, detail, duration_ms, request_id)
    values (p_user, p_connection, left(coalesce(p_client_name, ''), 100), left(p_name, 100), p_kind, p_operation, p_status, left(p_error_code, 40),
            left(coalesce(p_detail, ''), 200), greatest(coalesce(p_duration_ms, 0), 0), left(p_request_id, 64));
end $$;

-- Called on start and then about once a minute. Also the retention job: expired tokens and requests go, activity is kept 90 days.
create or replace function public.mcp_srv_heartbeat(p_public_url text, p_version text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.mcp_server_status (id, public_url, version, last_seen_at) values (1, p_public_url, coalesce(p_version, ''), now())
    on conflict (id) do update set public_url = excluded.public_url, version = excluded.version, last_seen_at = now();
  delete from public.mcp_tokens where expires_at < now() - interval '1 day';
  delete from public.mcp_auth_requests where expires_at < now() - interval '1 hour';
  delete from public.mcp_activity where created_at < now() - interval '90 days';
  delete from public.mcp_connections where kind = 'oauth' and authorized_at is null and created_at < now() - interval '1 day';
  delete from public.rate_windows where subject like 'mcp:%' and window_start < now() - interval '1 day';
end $$;

-- ------------------------------------------------------------------------------------------------------------------ privileges
-- Supabase grants EXECUTE on new functions to anon, authenticated and service_role by name, so each is taken away explicitly.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'mcp\_%' or p.proname like '\_mcp\_%')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role, mcp_server', f.sig);
    if f.proname like 'mcp\_srv\_%' then
      execute format('grant execute on function %s to mcp_server', f.sig);
    elsif f.proname like 'mcp\_%' then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

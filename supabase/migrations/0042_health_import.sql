-- 0042: values imported from the phone's health store (Android Health Connect). ADDITIVE and idempotent: two new columns, one index, one function; no
-- existing value changes. Row Level Security, the Health module lock, realtime and audit already cover both tables.
--
-- `imported` remembers what the last import wrote, so a value still equal to it may be refreshed and anything else is the person's own and is left alone.
--   health_logs.imported     {"steps": 8123, "weight_kg": 71.4, "sleep": {"bedtime": "23:10", "wake_time": "06:50", "sleep_minutes": 460}}
--   sleep_sessions.imported  {"id": "<record id>", "log_date": "2026-12-20", "start_time": "14:00", "end_time": "14:40"}   (null = entered by hand)

alter table public.health_logs
  add column if not exists imported jsonb not null default '{}'::jsonb check (jsonb_typeof(imported) = 'object' and octet_length(imported::text) <= 1000);
alter table public.sleep_sessions
  add column if not exists imported jsonb check (imported is null or (jsonb_typeof(imported) = 'object' and octet_length(imported::text) <= 1000));
-- One nap per source record, so a repeated or concurrent sync cannot add it twice.
create unique index if not exists sleep_sessions_import_once on public.sleep_sessions (user_id, (imported ->> 'id')) where imported is not null;

-- An imported nap whose date and times are still what the import wrote.
create or replace function public._import_untouched(s public.sleep_sessions) returns boolean
language sql immutable set search_path = '' as $$
  select s.imported is not null and (s.imported ->> 'log_date')::date is not distinct from s.log_date
    and (s.imported ->> 'start_time')::time is not distinct from s.start_time and (s.imported ->> 'end_time')::time is not distinct from s.end_time
$$;
revoke all on function public._import_untouched(public.sleep_sessions) from public, anon;
grant execute on function public._import_untouched(public.sleep_sessions) to authenticated;

-- Writes one import in one transaction, as the caller (security invoker), so RLS and the Health module lock apply. The client has already decided what to
-- send (planImport in packages/core/src/healthImport.js); the rule is applied AGAIN here on the locked row, so a value typed on another device a moment ago
-- is never overwritten.
--   p_days      [{"date": "2026-12-20", "steps": 8123, "weight_kg": 71.4, "sleep": {"bedtime": "23:10", "wake_time": "06:50", "sleep_minutes": 460}}]
--   p_sessions  {"save": [{"id", "log_date", "kind", "start_time", "end_time", "duration_minutes"}], "remove": ["<record id>"]}
-- Returns the rows it changed and the ids of the naps it removed.
create or replace function public.import_health(p_days jsonb, p_sessions jsonb default '{}'::jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  d jsonb; h public.health_logs; s public.sleep_sessions; v_new boolean;
  v_sleep jsonb; v_mark jsonb; v_changed boolean;
  v_days uuid[] := '{}'; v_saved uuid[] := '{}'; v_removed uuid[] := '{}';
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  if jsonb_typeof(coalesce(p_days, '[]')) <> 'array' or jsonb_typeof(coalesce(p_sessions, '{}')) <> 'object' then
    raise exception 'Invalid import.' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_days, '[]')) > 62 or jsonb_array_length(coalesce(p_sessions -> 'save', '[]')) > 300
     or jsonb_array_length(coalesce(p_sessions -> 'remove', '[]')) > 300 then
    raise exception 'Too much in one import.' using errcode = '22023';
  end if;

  with gone as (
    delete from public.sleep_sessions x
    where x.user_id = v_uid and x.imported ->> 'id' in (select jsonb_array_elements_text(coalesce(p_sessions -> 'remove', '[]'))) and public._import_untouched(x)
    returning x.id
  ) select coalesce(array_agg(id), '{}') into v_removed from gone;

  for d in select value from jsonb_array_elements(coalesce(p_days, '[]')) loop
    select * into h from public.health_logs where user_id = v_uid and log_date = (d ->> 'date')::date for update;
    v_new := not found;
    if v_new then h.steps := 0; h.imported := '{}'; end if;
    v_mark := h.imported;
    v_changed := false;

    -- 0 means "no steps logged". Imported steps only go up, so a second phone cannot undo what the first one counted.
    if coalesce((d ->> 'steps')::int, 0) > 0 and (case when h.imported ? 'steps' then h.steps = (h.imported ->> 'steps')::int and (d ->> 'steps')::int > h.steps else h.steps = 0 end) then
      h.steps := (d ->> 'steps')::int;
      v_mark := v_mark || jsonb_build_object('steps', h.steps);
      v_changed := true;
    end if;

    if (d ->> 'weight_kg')::numeric(5,2) is distinct from h.weight_kg and d ->> 'weight_kg' is not null
       and (case when h.imported ? 'weight_kg' then h.weight_kg is not distinct from (h.imported ->> 'weight_kg')::numeric(5,2) and h.weight_kg is not null else h.weight_kg is null end) then
      h.weight_kg := (d ->> 'weight_kg')::numeric(5,2);
      v_mark := v_mark || jsonb_build_object('weight_kg', h.weight_kg);
      v_changed := true;
    end if;

    v_sleep := d -> 'sleep';
    if v_sleep ->> 'bedtime' is not null and v_sleep ->> 'wake_time' is not null and v_sleep ->> 'sleep_minutes' is not null
       and (h.bedtime, h.wake_time, h.sleep_minutes) is distinct from ((v_sleep ->> 'bedtime')::time, (v_sleep ->> 'wake_time')::time, (v_sleep ->> 'sleep_minutes')::int)
       and (case when h.imported ? 'sleep'
             then h.bedtime = (h.imported #>> '{sleep,bedtime}')::time and h.wake_time = (h.imported #>> '{sleep,wake_time}')::time
                  and h.sleep_minutes = (h.imported #>> '{sleep,sleep_minutes}')::int
             else h.bedtime is null and h.wake_time is null and h.sleep_minutes is null end) then
      h.bedtime := (v_sleep ->> 'bedtime')::time;
      h.wake_time := (v_sleep ->> 'wake_time')::time;
      h.sleep_minutes := (v_sleep ->> 'sleep_minutes')::int;
      v_mark := v_mark || jsonb_build_object('sleep', jsonb_build_object('bedtime', to_char(h.bedtime, 'HH24:MI'), 'wake_time', to_char(h.wake_time, 'HH24:MI'), 'sleep_minutes', h.sleep_minutes));
      v_changed := true;
    end if;

    if not v_changed then continue; end if;
    if v_new then
      -- A log created elsewhere since the read above wins; the next sync looks at it.
      insert into public.health_logs (log_date, steps, weight_kg, bedtime, wake_time, sleep_minutes, imported)
        values ((d ->> 'date')::date, h.steps, h.weight_kg, h.bedtime, h.wake_time, h.sleep_minutes, v_mark)
        on conflict do nothing returning * into h;
      if not found then continue; end if;
    else
      update public.health_logs set steps = h.steps, weight_kg = h.weight_kg, bedtime = h.bedtime, wake_time = h.wake_time, sleep_minutes = h.sleep_minutes, imported = v_mark
        where id = h.id;
    end if;
    v_days := v_days || h.id;
  end loop;

  for d in select value from jsonb_array_elements(coalesce(p_sessions -> 'save', '[]')) loop
    v_mark := jsonb_build_object('id', d ->> 'id', 'log_date', d ->> 'log_date', 'start_time', d ->> 'start_time', 'end_time', d ->> 'end_time');
    if d ->> 'id' is null then raise exception 'Invalid import.' using errcode = '22023'; end if;
    select * into s from public.sleep_sessions x where x.user_id = v_uid and x.imported ->> 'id' = d ->> 'id' for update;
    if found then
      if not public._import_untouched(s) then continue; end if;
      -- Moving it onto the start of another session is skipped; the type and notes the person gave it stay.
      if exists (select 1 from public.sleep_sessions x where x.user_id = v_uid and x.id <> s.id and x.log_date = (d ->> 'log_date')::date and x.start_time = (d ->> 'start_time')::time) then continue; end if;
      update public.sleep_sessions set log_date = (d ->> 'log_date')::date, start_time = (d ->> 'start_time')::time, end_time = (d ->> 'end_time')::time,
        duration_minutes = (d ->> 'duration_minutes')::int, imported = v_mark where id = s.id;
      v_saved := v_saved || s.id;
    else
      insert into public.sleep_sessions (log_date, kind, start_time, end_time, duration_minutes, imported)
        values ((d ->> 'log_date')::date, coalesce(d ->> 'kind', 'nap'), (d ->> 'start_time')::time, (d ->> 'end_time')::time, (d ->> 'duration_minutes')::int, v_mark)
        on conflict do nothing returning * into s;
      if found then v_saved := v_saved || s.id; end if;
    end if;
  end loop;

  return jsonb_build_object(
    'days', coalesce((select jsonb_agg(to_jsonb(x)) from public.health_logs x where x.user_id = v_uid and x.id = any (v_days)), '[]'::jsonb),
    'sessions', coalesce((select jsonb_agg(to_jsonb(x)) from public.sleep_sessions x where x.user_id = v_uid and x.id = any (v_saved)), '[]'::jsonb),
    'removed', to_jsonb(v_removed));
end $$;
revoke all on function public.import_health(jsonb, jsonb) from public, anon;
grant execute on function public.import_health(jsonb, jsonb) to authenticated;

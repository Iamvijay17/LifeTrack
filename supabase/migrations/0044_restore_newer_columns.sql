-- 0044: a deleted record can be restored from the audit history also when a later migration added columns to its table. ADDITIVE and idempotent: a new
-- version of one function; no table, row, policy or grant changes. Needs 0027.
--
-- An event holds the columns the table had when the record was deleted. audit_restore wrote the row back with every column the table has NOW, so a column
-- added since got null instead of its default. Where that column is NOT NULL nothing was restored ("The old values no longer pass the current rules."):
--   health_logs           sleep_disturbances, sleep_environment (0033), mood_tags (0034), imported (0042)
--   automation_workflows  notify_on (0036)
-- Now only the columns the event has are written. Everything else is as it was in 0027.

-- p_apply = false → a PREVIEW (nothing is written). true → applies it, in this one transaction, as the signed-in person (row-level security and every table
-- constraint still apply). Never overwrites newer data: if a field changed since the event, the answer lists the conflict and nothing is written.
create or replace function public.audit_restore(p_event uuid, p_apply boolean default false) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  e public.audit_events; v_uid uuid := auth.uid(); v_cur jsonb; v_changes jsonb := '[]'::jsonb; v_conflicts jsonb := '[]'::jsonb;
  v_exists boolean; f text; v_result jsonb; v_cols text[]; v_set text; v_mode text; v_reason text; v_id uuid; v_row jsonb; v_known text;
begin
  if v_uid is null then raise exception 'Sign in first.' using errcode = '28000'; end if;
  select * into e from public.audit_events where id = p_event and user_id = v_uid;
  if not found then return jsonb_build_object('restorable', false, 'reason', 'not_found', 'message', 'That event was not found.'); end if;
  if e.operation is null or e.entity <> all (public._audit_tables()) or e.entity in ('user_settings') or e.record_id is null or e.record_id !~ '^[0-9a-f-]{36}$' then
    return jsonb_build_object('restorable', false, 'reason', 'unsupported', 'message', 'This kind of event cannot be restored.');
  end if;
  if e.truncated then return jsonb_build_object('restorable', false, 'reason', 'truncated', 'message', 'This event kept only part of a long text, so it cannot be restored safely.'); end if;
  if e.operation = 'insert' then
    return jsonb_build_object('restorable', false, 'reason', 'created', 'message', 'A created record has nothing to restore. Delete it from its own page if you no longer want it.');
  end if;
  v_id := e.record_id::uuid;
  execute format('select to_jsonb(t) from public.%I t where t.id = $1', e.entity) into v_cur using v_id;
  v_exists := v_cur is not null;

  if e.operation = 'delete' then
    v_mode := 'recreate';
    if v_exists then return jsonb_build_object('restorable', false, 'reason', 'exists', 'mode', v_mode, 'message', 'This record exists again, so there is nothing to restore.'); end if;
    for f in select jsonb_object_keys(e.old_values) order by 1 loop
      v_changes := v_changes || jsonb_build_object('field', f, 'current', null, 'restore_to', e.old_values -> f);
    end loop;
  else
    v_mode := 'revert';
    if not v_exists then return jsonb_build_object('restorable', false, 'reason', 'missing', 'mode', v_mode, 'message', 'This record has since been deleted. Restore its deletion first.'); end if;
    foreach f in array e.changed_fields loop
      if v_cur -> f is distinct from e.new_values -> f then
        v_conflicts := v_conflicts || jsonb_build_object('field', f, 'expected', e.new_values -> f, 'current', v_cur -> f);
      end if;
      v_changes := v_changes || jsonb_build_object('field', f, 'current', v_cur -> f, 'restore_to', e.old_values -> f);
    end loop;
  end if;
  v_result := jsonb_build_object('restorable', jsonb_array_length(v_conflicts) = 0, 'mode', v_mode, 'entity', e.entity, 'record_id', e.record_id,
    'summary', e.summary, 'changes', v_changes, 'conflicts', v_conflicts, 'applied', false);
  if jsonb_array_length(v_conflicts) > 0 then
    return v_result || jsonb_build_object('reason', 'conflict', 'message', 'This record was changed after that event. Nothing was overwritten.');
  end if;
  if not p_apply then return v_result; end if;

  perform public._assert_unlocked();
  perform set_config('lifetrack.audit_restore', e.id::text, true);
  begin
    if v_mode = 'recreate' then
      -- Only the columns the event has. A column that is newer than the event is not named, so it gets its default.
      v_row := e.old_values || jsonb_build_object('user_id', v_uid);
      select string_agg(format('%I', c.attname), ', ' order by c.attnum) into v_known from pg_attribute c
        where c.attrelid = format('public.%I', e.entity)::regclass and c.attnum > 0 and not c.attisdropped and v_row ? c.attname::text;
      execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)', e.entity, v_known, v_known, e.entity) using v_row;
    else
      select array_agg(c.attname::text) into v_cols from pg_attribute c
        where c.attrelid = format('public.%I', e.entity)::regclass and c.attnum > 0 and not c.attisdropped and c.attname = any (e.changed_fields)
          and c.attname not in ('id', 'user_id', 'created_at');
      if v_cols is null or cardinality(v_cols) <> cardinality(e.changed_fields) then
        perform set_config('lifetrack.audit_restore', '', true);
        return v_result || jsonb_build_object('restorable', false, 'reason', 'unsupported', 'message', 'A changed field cannot be restored.');
      end if;
      select string_agg(format('%I = r.%I', c, c), ', ') into v_set from unnest(v_cols) c;
      execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) r where t.id = $2 and t.user_id = $3', e.entity, v_set, e.entity)
        using e.old_values, v_id, v_uid;
    end if;
  exception
    when foreign_key_violation then
      perform set_config('lifetrack.audit_restore', '', true);
      return v_result || jsonb_build_object('restorable', false, 'reason', 'dependency', 'message', 'A record this one belongs to no longer exists. Restore that first.');
    when unique_violation then
      perform set_config('lifetrack.audit_restore', '', true);
      return v_result || jsonb_build_object('restorable', false, 'reason', 'duplicate', 'message', 'Restoring would duplicate something that exists now.');
    when insufficient_privilege then
      perform set_config('lifetrack.audit_restore', '', true);
      return v_result || jsonb_build_object('restorable', false, 'reason', 'locked', 'message', 'This part of LifeTrack is locked. Unlock it and try again.');
    when check_violation or not_null_violation then
      perform set_config('lifetrack.audit_restore', '', true);
      return v_result || jsonb_build_object('restorable', false, 'reason', 'invalid', 'message', 'The old values no longer pass the current rules.');
  end;
  perform set_config('lifetrack.audit_restore', '', true);
  perform public._emit_restored(e.id, v_mode);
  return v_result || jsonb_build_object('applied', true);
end $$;
revoke all on function public.audit_restore(uuid, boolean) from public, anon;
grant execute on function public.audit_restore(uuid, boolean) to authenticated;

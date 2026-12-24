-- 0043: set types and supersets. ADDITIVE and idempotent: two new columns and a new version of the function that replaces a workout's sets. No existing value
-- changes, and every set saved so far is a normal one. Row Level Security, the Fitness module lock, realtime and audit already cover the table.
--
--   set_type  warmup | normal | drop | failure. A warm-up counts for no record, volume or estimate (packages/core/src/workoutSets.js).
--             Null also means normal: restoring a set that was deleted before this migration (audit_restore) writes null, so the column has to accept it.
--   superset  Exercises next to each other in a workout (order_index) with the same number are one superset; null = none.
alter table public.exercise_logs
  add column if not exists set_type text default 'normal' check (set_type in ('warmup', 'normal', 'drop', 'failure')),
  add column if not exists superset smallint check (superset between 1 and 99);

-- Replaces a workout's sets in one transaction. Phones with an app from before this migration go on calling it without the two new keys, and must not undo
-- what a newer app marked. So a set that comes without a type takes over the type of the set it stands for, and its exercise stays in its superset. It stands
-- for the set at the same place in the same exercise; when that exercise lost sets the places have moved, and it is the set with the same reps and weight.
create or replace function public.replace_exercise_logs(p_workout uuid, p_sets jsonb) returns setof public.exercise_logs
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.workouts where id = p_workout) then
    raise exception 'workout not found' using errcode = 'P0002';
  end if;
  return query
    with gone as (
      delete from public.exercise_logs where workout_id = p_workout returning *
    ), was as (
      select g.exercise_name, g.reps, g.weight_kg, g.set_type,
        count(*) over (partition by g.exercise_name) as total,
        row_number() over (partition by g.exercise_name order by g.order_index, g.set_number) as place,
        row_number() over (partition by g.exercise_name, g.reps, g.weight_kg order by g.order_index, g.set_number) as twin
      from gone g
    ), sent as (
      select s.*,
        count(*) over (partition by s.exercise_name) as total,
        row_number() over (partition by s.exercise_name order by s.order_index, s.set_number) as place,
        row_number() over (partition by s.exercise_name, s.reps, s.weight_kg order by s.order_index, s.set_number) as twin
      from (
        select x.exercise_id, x.exercise_name, coalesce(x.order_index, 0) as order_index, coalesce(x.set_number, 1) as set_number,
          coalesce(x.reps, 0) as reps, coalesce(x.weight_kg, 0) as weight_kg, x.set_type, x.superset
        from jsonb_to_recordset(p_sets) as x(exercise_id uuid, exercise_name text, order_index smallint, set_number smallint, reps int, weight_kg numeric, set_type text, superset smallint)
      ) s
    )
    insert into public.exercise_logs (workout_id, exercise_id, exercise_name, order_index, set_number, reps, weight_kg, set_type, superset)
    select p_workout, s.exercise_id, s.exercise_name, s.order_index, s.set_number, s.reps, s.weight_kg,
      coalesce(s.set_type, w.set_type, 'normal'),
      case when s.set_type is null then (select max(g.superset) from gone g where g.exercise_name = s.exercise_name) else s.superset end
    from sent s
    left join was w on s.set_type is null and w.exercise_name = s.exercise_name
      and case when s.total < w.total then w.twin = s.twin and w.reps = s.reps and w.weight_kg = s.weight_kg else w.place = s.place end
    order by s.order_index, s.set_number
    returning *;
end $$;
revoke all on function public.replace_exercise_logs(uuid, jsonb) from public, anon;
grant execute on function public.replace_exercise_logs(uuid, jsonb) to authenticated;

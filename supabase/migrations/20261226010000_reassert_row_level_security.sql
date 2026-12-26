-- Re-assert row level security, whatever state the catalog is in.
--
-- Row level security is the only tenant boundary, and production's schema is not
-- the migration history (LIFT-1397, LIFT-1401): the early files were baselined
-- as applied there, not run. This leaves every user table with RLS enabled and
-- exactly the policies below, so the boundary no longer rests on what a
-- hand-run script did. Where the history did run it changes one thing: a set
-- must now also reference an exercise its owner owns.
--
-- One transaction (db push runs each file in one), so no request sees a table
-- between its old policies and its new ones. No row is written, so updated_at
-- never moves.

do $$
declare
  t text;
  p record;
  owner_only constant text := '(select auth.uid()) = user_id';
  set_check constant text := '(select auth.uid()) = user_id and exists ('
    || 'select 1 from public.exercises e'
    || ' where e.id = exercise_id and e.user_id = (select auth.uid()))';
  row_check text;
begin
  foreach t in array array[
    'exercises', 'sets', 'bodyweight_entries', 'user_preferences',
    'user_progression', 'xp_events', 'progression_snapshots',
    'coach_usage', 'coach_usage_log', 'coach_consent', 'coach_global_spend'
  ] loop
    if to_regclass('public.' || t) is null then
      raise notice 'skipping %: no such table', t;
      continue;
    end if;

    execute format('alter table public.%I enable row level security', t);

    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy if exists %I on public.%I', p.policyname, t);
    end loop;

    -- No policy at all: only the SECURITY DEFINER functions reach this one.
    continue when t = 'coach_global_spend';

    execute format('create policy "Owner can view" on public.%I for select to authenticated using (%s)', t, owner_only);

    -- The coach tables are written by SECURITY DEFINER functions only.
    continue when t like 'coach\_%';

    row_check := case when t = 'sets' then set_check else owner_only end;
    execute format('create policy "Owner can insert" on public.%I for insert to authenticated with check (%s)', t, row_check);
    execute format('create policy "Owner can update" on public.%I for update to authenticated using (%s) with check (%s)', t, owner_only, row_check);
    execute format('create policy "Owner can delete" on public.%I for delete to authenticated using (%s)', t, owner_only);
  end loop;
end $$;

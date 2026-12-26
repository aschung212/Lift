-- AI Coach: quota and spend accounting becomes server-only.
--
-- claim_coach_request / record_coach_usage take the budget numbers (ceiling,
-- limit, cost) as arguments, so only the server that owns those numbers may call
-- them. They now take the user explicitly and are executable by service_role
-- alone; api/coach.ts passes the id it read from the verified JWT.
--
-- This also fixes claim_coach_request, which could never run: `returning
-- request_count` was ambiguous between the table column and the OUT parameter of
-- the same name (SQLSTATE 42702).
--
-- record_coach_consent and delete_coach_data stay callable by authenticated:
-- both derive the user from auth.uid() and only ever touch that user's rows.

drop function if exists public.claim_coach_request(integer, integer, integer);
drop function if exists public.record_coach_usage(integer, integer, integer, integer, text, boolean);

create or replace function public.claim_coach_request(
  p_user_id uuid,
  p_max_cost_cents integer,
  p_daily_ceiling_cents integer,
  p_default_limit integer
)
returns table (allowed boolean, reason text, request_count integer, reset_at timestamptz, remaining integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_window interval := interval '7 days';
  v_limit integer;
  v_global integer;
  v_count integer;
  v_period_start timestamptz;
begin
  -- `is not true` so a null argument is refused too.
  if (p_user_id is not null and p_max_cost_cents > 0
      and p_daily_ceiling_cents > 0 and p_default_limit > 0) is not true then
    raise exception 'invalid_argument';
  end if;

  -- Global pre-charge (max possible cost) first: the cheap brake.
  insert into public.coach_global_spend as g (day, spent_cents)
    values (current_date, p_max_cost_cents)
    on conflict (day) do update
      set spent_cents = g.spent_cents + p_max_cost_cents,
          updated_at = now()
    returning g.spent_cents into v_global;

  if v_global > p_daily_ceiling_cents then
    update public.coach_global_spend g
      set spent_cents = g.spent_cents - p_max_cost_cents, updated_at = now()
      where g.day = current_date;
    return query select false, 'global'::text, 0, null::timestamptz, 0;
    return;
  end if;

  -- Per-user window reset + increment in ONE statement (race-safe).
  insert into public.coach_usage as u (user_id, period_start, request_count)
    values (p_user_id, now(), 1)
    on conflict (user_id) do update
      set request_count = case
            when now() - u.period_start >= v_window then 1
            else u.request_count + 1 end,
          period_start = case
            when now() - u.period_start >= v_window then now()
            else u.period_start end,
          updated_at = now()
    returning u.request_count, u.period_start, u.limit_override
      into v_count, v_period_start, v_limit;

  v_limit := coalesce(v_limit, p_default_limit);

  if v_count > v_limit then
    -- Refund the global pre-charge; this request is not served.
    update public.coach_global_spend g
      set spent_cents = g.spent_cents - p_max_cost_cents, updated_at = now()
      where g.day = current_date;
    return query select false, 'quota'::text, v_count, v_period_start + v_window, 0;
    return;
  end if;

  return query select true, null::text, v_count, v_period_start + v_window, greatest(v_limit - v_count, 0);
end;
$$;

create or replace function public.record_coach_usage(
  p_user_id uuid,
  p_pre_charge_cents integer,
  p_actual_cost_cents integer,
  p_input_tokens integer,
  p_output_tokens integer,
  p_model text,
  p_billed boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (p_user_id is not null and p_billed is not null and p_pre_charge_cents >= 0
      and p_actual_cost_cents >= 0 and p_input_tokens >= 0
      and p_output_tokens >= 0) is not true then
    raise exception 'invalid_argument';
  end if;

  update public.coach_global_spend g
    set spent_cents = greatest(
          g.spent_cents - p_pre_charge_cents
          + case when p_billed then p_actual_cost_cents else 0 end, 0),
        updated_at = now()
    where g.day = current_date;

  if p_billed then
    insert into public.coach_usage_log (user_id, model, input_tokens, output_tokens, est_cost_cents)
      values (p_user_id, p_model, p_input_tokens, p_output_tokens, p_actual_cost_cents);
  else
    update public.coach_usage u
      set request_count = greatest(u.request_count - 1, 0), updated_at = now()
      where u.user_id = p_user_id;
  end if;
end;
$$;

-- Supabase's default privileges grant EXECUTE on new functions to anon and
-- authenticated by name, so revoking from PUBLIC alone would leave both.
revoke all on function public.claim_coach_request(uuid, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.record_coach_usage(uuid, integer, integer, integer, integer, text, boolean) from public, anon, authenticated;
grant execute on function public.claim_coach_request(uuid, integer, integer, integer) to service_role;
grant execute on function public.record_coach_usage(uuid, integer, integer, integer, integer, text, boolean) to service_role;

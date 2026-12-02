-- Opening lineup: strategy.opening holds early-circuit group efforts (see shared/opening-lineup.mjs).
-- Plan saves validate it, and saves from older clients that don't send it keep the stored lineup.
create or replace function public.save_battle_plan(p_challenge_id uuid, p_expected_version integer, p_plan jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare v_gym uuid; v_version integer; s jsonb; allocation jsonb; step jsonb; crew jsonb;
begin
  v_gym := public.assert_battle_admin(p_challenge_id);
  if p_plan ? 'strategy' then
    s := p_plan->'strategy';
    if not coalesce(jsonb_typeof(s->'allocations') = 'array' and jsonb_array_length(s->'allocations') <= 160
      and jsonb_typeof(s->'dayOneMemberIds') = 'array' and jsonb_typeof(s->'notes') = 'string',false) then raise exception 'Invalid assignment strategy'; end if;
    for allocation in select value from jsonb_array_elements(s->'allocations') loop
      if not coalesce((allocation->>'leaderSlot')::integer between 1 and 8 and allocation->>'role' in ('attack','setup','finisher','helper')
        and (allocation->'ticketBudget' = 'null'::jsonb or (jsonb_typeof(allocation->'ticketBudget') = 'number' and (allocation->>'ticketBudget')::integer between 0 and 30))
        and jsonb_typeof(allocation->'conditional') = 'boolean' and jsonb_typeof(allocation->'notes') = 'string' and jsonb_typeof(allocation->'pairIds') = 'array',false) then raise exception 'Invalid player allocation'; end if;
      perform (allocation->>'id')::uuid;
      if allocation->>'id' is null or not exists(select 1 from public.gym_roster_members m where m.gym_id = v_gym and m.member_slug = allocation->>'memberId') then raise exception 'Allocation player not in gym'; end if;
      if jsonb_array_length(allocation->'pairIds') > 12 or exists(select 1 from jsonb_array_elements(allocation->'pairIds') p where jsonb_typeof(p) <> 'string' or not exists(select 1 from public.sync_pairs c where c.id = p #>> '{}')) then raise exception 'Invalid allocation pair'; end if;
    end loop;
    if (select count(*) <> count(distinct a->>'id') from jsonb_array_elements(s->'allocations') a) then raise exception 'Duplicate allocation IDs'; end if;
    if exists(select 1 from jsonb_array_elements(s->'dayOneMemberIds') p where jsonb_typeof(p) <> 'string' or not exists(select 1 from public.gym_roster_members m where m.gym_id = v_gym and m.member_slug = p #>> '{}')) then raise exception 'Day-one player not in gym'; end if;

    -- Opening lineup: keep the stored one when this client doesn't know about it.
    if not (s ? 'opening') then
      s := s || jsonb_build_object('opening', coalesce((select p.strategy->'opening' from public.gym_battle_plans p where p.challenge_id = p_challenge_id), '[]'::jsonb));
    end if;
    if not coalesce(jsonb_typeof(s->'opening') = 'array' and jsonb_array_length(s->'opening') <= 40, false) then raise exception 'Invalid opening lineup'; end if;
    for step in select value from jsonb_array_elements(s->'opening') loop
      if not coalesce(
        jsonb_typeof(step->'name') = 'string' and char_length(step->>'name') <= 60
        and jsonb_typeof(step->'notes') = 'string' and char_length(step->>'notes') <= 300
        and jsonb_typeof(step->'circuits') = 'array' and jsonb_array_length(step->'circuits') <= 60
        and not exists(select 1 from jsonb_array_elements(step->'circuits') c where jsonb_typeof(c) <> 'number' or (c #>> '{}')::numeric not between 1 and 60)
        and jsonb_typeof(step->'leaderSlots') = 'array'
        and not exists(select 1 from jsonb_array_elements(step->'leaderSlots') l where jsonb_typeof(l) <> 'number' or (l #>> '{}')::numeric not between 1 and 8)
        and jsonb_typeof(step->'crew') = 'array' and jsonb_array_length(step->'crew') <= 20
        and (step->'day' = 'null'::jsonb or (jsonb_typeof(step->'day') = 'number' and (step->>'day')::numeric between 1 and 7))
        and (step->'ticketsPerClear' = 'null'::jsonb or (jsonb_typeof(step->'ticketsPerClear') = 'number' and (step->>'ticketsPerClear')::numeric between 1 and 3))
        and jsonb_typeof(step->'othersHelp') = 'boolean', false) then raise exception 'Invalid opening lineup step'; end if;
      perform (step->>'id')::uuid;
      for crew in select value from jsonb_array_elements(step->'crew') loop
        if not exists(select 1 from public.gym_roster_members m where m.gym_id = v_gym and m.member_slug = crew->>'memberId') then raise exception 'Lineup player not in gym'; end if;
        if not coalesce(jsonb_typeof(crew->'teamIds') = 'array' and jsonb_array_length(crew->'teamIds') <= 8
          and not exists(select 1 from jsonb_array_elements(crew->'teamIds') t where jsonb_typeof(t) <> 'string'), false) then raise exception 'Invalid lineup teams'; end if;
      end loop;
    end loop;
    if (select count(*) <> count(distinct o->>'id') from jsonb_array_elements(s->'opening') o) then raise exception 'Duplicate lineup step IDs'; end if;
  end if;
  v_version := public.save_battle_plan_rotations(p_challenge_id,p_expected_version,p_plan);
  if p_plan ? 'strategy' then update public.gym_battle_plans set strategy = s where challenge_id = p_challenge_id; end if;
  return v_version;
end $$;
revoke all on function public.save_battle_plan(uuid,integer,jsonb) from public, anon;
grant execute on function public.save_battle_plan(uuid,integer,jsonb) to authenticated;
notify pgrst, 'reload schema';

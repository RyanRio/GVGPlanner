-- High-level allocations are budgets/preferences, separate from ticketed attempts.
alter table public.gym_battle_plans add column strategy jsonb not null
  default '{"allocations":[],"dayOneMemberIds":[],"notes":""}';
alter function public.save_battle_plan(uuid,integer,jsonb) rename to save_battle_plan_rotations;
revoke all on function public.save_battle_plan_rotations(uuid,integer,jsonb) from public, anon, authenticated, service_role;
create function public.save_battle_plan(p_challenge_id uuid,p_expected_version integer,p_plan jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare v_gym uuid; v_version integer; s jsonb; allocation jsonb;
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
  end if;
  v_version := public.save_battle_plan_rotations(p_challenge_id,p_expected_version,p_plan);
  if p_plan ? 'strategy' then update public.gym_battle_plans set strategy = s where challenge_id = p_challenge_id; end if;
  return v_version;
end $$;
revoke all on function public.save_battle_plan(uuid,integer,jsonb) from public, anon;
grant execute on function public.save_battle_plan(uuid,integer,jsonb) to authenticated;
notify pgrst, 'reload schema';

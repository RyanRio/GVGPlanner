-- The bot counts event days from the plan's saved start. When none is saved, the planner falls
-- back to the datamine's Battle start; give the bot the datamine schedule so it can do the same
-- (bot/src/backend.mjs, shared/event-start.mjs). Same function as 20261201081209 plus `schedule`.
create or replace function public.read_discord_battle_context(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; challenge uuid;
begin
  context := public.require_discord_context(p_guild_id,p_channel_id,p_actor_id,p_role_ids,p_permissions);
  select id into challenge from public.gym_challenges where gym_id = (context->>'gymId')::uuid and is_current;
  return jsonb_build_object('actor',context,'challenge',
    (select jsonb_build_object('id',c.id,'name',c.name,
      'leaders',(select jsonb_agg(jsonb_build_object('slot',slot_number,'name',leader_name,'weakness',weakness_type) order by slot_number) from public.gym_challenge_leaders where challenge_id = c.id),
      'roundStats',(select coalesce(jsonb_agg(jsonb_build_object('roundNumber',round_number,'points',points,'middleHp',middle_hp,'sideHp',side_hp) order by round_number),'[]') from public.gym_challenge_round_stats where challenge_id = c.id),
      'circuitCount',(select circuit_count from public.gym_battle_plans where challenge_id = c.id),
      'schedule',coalesce(c.datamine->'schedule','[]'::jsonb))
     from public.gym_challenges c where c.id = challenge),
    'workspace',case when challenge is null then null else public.read_battle_workspace(challenge) end,
    'members',(select coalesce(jsonb_agg(jsonb_build_object('id',member_slug,'name',display_name,'active',is_active) order by display_name),'[]') from public.gym_roster_members where gym_id = (context->>'gymId')::uuid),
    'links',(select coalesce(jsonb_agg(jsonb_build_object('userId',discord_user_id,'memberId',member_slug)),'[]') from public.gym_discord_member_links where guild_id = p_guild_id));
end $$;
notify pgrst, 'reload schema';

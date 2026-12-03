-- /gvg plan shows each battle's rule and each attempt's team pairs. Same as
-- 20261203020000_member_availability plus, on the challenge: notes, datamine tiers and modifiers
-- (for the rule), pairLabels (display names for pairs used in the plan, disambiguated like the UI)
-- and teamNames (team library names, so notes that only repeat a team name can be dropped).
create or replace function public.read_discord_battle_context(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; challenge uuid; gym uuid;
begin
  context := public.require_discord_context(p_guild_id,p_channel_id,p_actor_id,p_role_ids,p_permissions);
  gym := (context->>'gymId')::uuid;
  select id into challenge from public.gym_challenges where gym_id = gym and is_current;
  return jsonb_build_object('actor',context,'challenge',
    (select jsonb_build_object('id',c.id,'name',c.name,'notes',c.notes,
      'leaders',(select jsonb_agg(jsonb_build_object('slot',slot_number,'name',leader_name,'weakness',weakness_type) order by slot_number) from public.gym_challenge_leaders where challenge_id = c.id),
      'roundStats',(select coalesce(jsonb_agg(jsonb_build_object('roundNumber',round_number,'points',points,'middleHp',middle_hp,'sideHp',side_hp) order by round_number),'[]') from public.gym_challenge_round_stats where challenge_id = c.id),
      'circuitCount',(select circuit_count from public.gym_battle_plans where challenge_id = c.id),
      'schedule',coalesce(c.datamine->'schedule','[]'::jsonb),
      'datamine',case when c.datamine is null then null else jsonb_build_object('tiers',c.datamine->'tiers') end,
      'modifiers',(select jsonb_build_array(modifier_1,modifier_2,modifier_3) from public.gym_challenge_modifiers where challenge_id = c.id),
      'pairLabels',(select coalesce(jsonb_object_agg(s.id,
          case when (select count(*) from public.sync_pairs x where x.display_label = s.display_label) < 2 then s.display_label
               when (select count(*) from public.sync_pairs x where x.display_label = s.display_label and x.type = s.type) = 1 and s.type <> '' then s.display_label || ' (' || s.type || ')'
               else s.display_label || ' (' || coalesce(nullif(s.type,'') || ', ','') || s.id || ')' end),'{}')
        from public.sync_pairs s
        where s.id in (select jsonb_array_elements_text(a->'team') from public.gym_battle_plan_cells pc cross join lateral jsonb_array_elements(pc.attempts) a where pc.challenge_id = c.id)),
      'teamNames',(select coalesce(jsonb_agg(distinct t.name),'[]') from public.gym_team_templates t where t.gym_id = gym))
     from public.gym_challenges c where c.id = challenge),
    'workspace',case when challenge is null then null else public.read_battle_workspace(challenge) end,
    'members',(select coalesce(jsonb_agg(jsonb_build_object('id',member_slug,'name',display_name,'active',is_active) order by display_name),'[]') from public.gym_roster_members where gym_id = gym),
    'links',(select coalesce(jsonb_agg(jsonb_build_object('userId',discord_user_id,'memberId',member_slug)),'[]') from public.gym_discord_member_links where guild_id = p_guild_id),
    'availability',(select coalesce(jsonb_agg(jsonb_build_object('memberId',member_slug,'timezone',timezone,'note',note)),'[]') from public.gym_member_availability where gym_id = gym),
    'scheduleEntries',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'memberId',member_slug,'kind',kind,'days',days,
        'startDate',start_date,'endDate',end_date,'startTime',to_char(start_time,'HH24:MI'),'endTime',to_char(end_time,'HH24:MI'),
        'startAt',start_at,'endAt',end_at,'note',note,'source',source) order by member_slug, created_at),'[]')
      from public.gym_member_schedule_entries
      where gym_id = gym and (end_at is null or end_at > now()) and (end_date is null or end_date >= current_date - 2)));
end $$;

notify pgrst, 'reload schema';

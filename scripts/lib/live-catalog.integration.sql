-- Live propagation and allocation persistence. No real catalog/plan edits survive.
begin;
do $$
declare admin_id uuid; pair_ids text[]; leaders jsonb; c uuid; l uuid; selection jsonb; strategy jsonb; v integer; member text;
begin
  select id into strict admin_id from public.profiles where app_role='admin' limit 1;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  select array_agg(id order by id) into pair_ids from (select id from public.sync_pairs order by id limit 4) p;
  select member_slug into strict member from public.gym_roster_members where gym_id=public.current_gym_id() and is_active limit 1;
  perform public.save_type_pair_catalog(jsonb_build_array(
    jsonb_build_object('useful_type','Fire','pair_id',pair_ids[1],'damage_category','physical'),
    jsonb_build_object('useful_type','Fire','pair_id',pair_ids[2],'damage_category','sub_dps')));
  select jsonb_agg(jsonb_build_object('slot_number',slot,'leader_name','Live test '||slot,'weakness_type','Fire','important_pair_ids','[]'::jsonb,'important_pairs','[]'::jsonb)) into leaders from generate_series(1,8) slot;
  c := public.save_gym_challenge(null,'Live catalog integration','',leaders,'A','B','C','{}',null);
  select id,catalog_selection into l,selection from public.gym_challenge_leaders where challenge_id=c and slot_number=1;
  if (select count(*) from public.gym_challenge_leader_pairs where leader_id=l and pair_id=any(pair_ids[1:2]))<>2 then raise exception 'New challenge did not inherit live catalog'; end if;
  perform public.save_type_pair_catalog(jsonb_build_array(jsonb_build_object('useful_type','Fire','pair_id',pair_ids[1],'damage_category','special')));
  if (select damage_category from public.gym_challenge_leader_pairs where leader_id=l and pair_id=pair_ids[1])<>'special' then raise exception 'Catalog reclassification did not propagate'; end if;
  -- Challenges no longer keep hand-picked pairs: a save with manual picks is re-derived from the catalog.
  select jsonb_agg(jsonb_build_object('slot_number',g.slot_number,'leader_name',g.leader_name,'weakness_type',g.weakness_type,
    'important_pair_ids',jsonb_build_array(pair_ids[3]),'important_pairs',jsonb_build_array(jsonb_build_object('pair_id',pair_ids[3],'damage_category','special')))) into leaders
    from public.gym_challenge_leaders g where g.challenge_id=c;
  perform public.save_gym_challenge(c,'Live catalog integration','',leaders,'A','B','C','{}',null);
  if exists(select 1 from public.gym_challenge_leader_pairs where leader_id=l and pair_id=pair_ids[3]) then raise exception 'Manual pick survived'; end if;
  if (select count(*) from public.gym_challenge_leader_pairs where leader_id=l and pair_id=any(pair_ids[1:2]))<>2 then raise exception 'Save dropped catalog picks'; end if;
  -- Rebuff entries feed the leader rebuff list, not attackers; generalist sections feed challenge setup lists.
  perform public.save_type_pair_catalog(jsonb_build_array(
    jsonb_build_object('useful_type','Fire','pair_id',pair_ids[3],'damage_category','rebuff'),
    jsonb_build_object('useful_type','Physical break','pair_id',pair_ids[4],'damage_category','sub_dps'),
    jsonb_build_object('useful_type','Cheer','pair_id',pair_ids[3],'damage_category','sub_dps')));
  if exists(select 1 from public.gym_challenge_leader_pairs where leader_id=l and pair_id=pair_ids[3]) then raise exception 'Rebuff pair listed as attacker'; end if;
  if not exists(select 1 from public.gym_challenge_leader_setup_pairs where leader_id=l and pair_id=pair_ids[3] and setup_category='rebuff') then raise exception 'Rebuff entry not derived'; end if;
  if not exists(select 1 from public.gym_challenge_setup_pairs where challenge_id=c and pair_id=pair_ids[4] and setup_category='physical_breaks') then raise exception 'Break section not derived'; end if;
  if not exists(select 1 from public.gym_challenge_setup_pairs where challenge_id=c and pair_id=pair_ids[3] and setup_category='cheer') then raise exception 'Cheer section not derived'; end if;
  perform public.delete_type_pair_catalog('Physical break',pair_ids[4]);
  if exists(select 1 from public.gym_challenge_setup_pairs where challenge_id=c and pair_id=pair_ids[4]) then raise exception 'Deleted section pair remained'; end if;
  perform public.save_type_pair_catalog(jsonb_build_array(jsonb_build_object('useful_type','Fire','pair_id',pair_ids[4],'damage_category','physical')));
  if not exists(select 1 from public.gym_challenge_leader_pairs where leader_id=l and pair_id=pair_ids[4]) then raise exception 'New catalog pair did not propagate'; end if;
  perform public.delete_type_pair_catalog('Fire',pair_ids[4]);
  if exists(select 1 from public.gym_challenge_leader_pairs where leader_id=l and pair_id=pair_ids[4]) then raise exception 'Deleted generated pick remained'; end if;
  if (select count(*) from pg_proc where proname='save_gym_challenge' and pronamespace='public'::regnamespace)<>1 then raise exception 'Ambiguous challenge save overloads remain'; end if;
  strategy:=jsonb_build_object('allocations',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'leaderSlot',1,'memberId',member,'role','attack','ticketBudget',30,'conditional',false,'pairIds','[]'::jsonb,'notes','All tickets')),'dayOneMemberIds',jsonb_build_array(member),'notes','Test outline','opening','[]'::jsonb);
  v:=public.save_battle_plan(c,0,jsonb_build_object('startAt',null,'circuitCount',15,'presets','[]'::jsonb,'cells','[]'::jsonb,'strategy',strategy));
  if public.read_battle_workspace(c)->'plan'->'strategy' is distinct from strategy then raise exception 'Allocations did not round trip'; end if;
  begin perform public.save_battle_plan(c,v,jsonb_build_object('startAt',null,'circuitCount',15,'presets','[]'::jsonb,'cells','[]'::jsonb,'strategy',jsonb_set(strategy,'{allocations,0,ticketBudget}','31')));raise exception 'Invalid target accepted';exception when raise_exception then if sqlerrm<>'Invalid player allocation' then raise;end if;end;
  if (select count(*) from public.gym_battle_plan_cells where challenge_id=c)<>0 then raise exception 'High-level targets created fake ticket attempts'; end if;
end $$;
rollback;

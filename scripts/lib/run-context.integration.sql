-- Run context on battle reports (setup before, cheer, rotation). Run against local Supabase; everything rolls back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/run-context.integration.sql
-- Needs a current challenge and two active roster players, the second with an imported roster.
begin;
do $$
declare
  v_admin uuid; v_gym uuid; v_challenge uuid; v_member text; v_cheerer text; v_pair text; v_other_pair text;
  v_sim uuid; v_other_sim uuid; v_shared_sim uuid; v_report uuid := gen_random_uuid(); v_attempt uuid := gen_random_uuid();
  payload jsonb; v_row public.gym_battle_reports;
begin
  select id into strict v_admin from public.profiles where app_role = 'admin' limit 1;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_gym := public.current_gym_id();
  select id into strict v_challenge from public.gym_challenges where gym_id = v_gym and is_current;
  select m.member_slug into strict v_cheerer from public.gym_roster_members m
    where m.gym_id = v_gym and m.is_active and exists(select 1 from public.member_current_roster r where r.member_id = m.id)
    order by m.member_slug limit 1;
  select member_slug into strict v_member from public.gym_roster_members where gym_id = v_gym and is_active and member_slug <> v_cheerer order by member_slug limit 1;
  select r.pair_id into strict v_pair from public.member_current_roster r join public.gym_roster_members m on m.id = r.member_id
    where m.gym_id = v_gym and m.member_slug = v_cheerer order by r.pair_id limit 1;
  select id into strict v_other_pair from public.sync_pairs where id <> v_pair order by id limit 1;
  -- A saved cheer team makes v_pair one of the cheerer's cheer pairs.
  insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots)
    values (v_gym, 'Zs cheer', 'Off-type', '{}', 'cheer', jsonb_build_array(jsonb_build_object('pairId', v_pair, 'alternates', '[]'::jsonb)));
  insert into public.gym_battle_simulations (gym_id, challenge_id, leader_slot, circuit, pair_ids, tickets, reference, data_version, created_by)
    values (v_gym, v_challenge, 1, 1, array['a','b','c'], 3, '{"schemaVersion": 2}', 'test', v_admin) returning id into v_sim;
  insert into public.gym_battle_simulations (gym_id, challenge_id, leader_slot, circuit, pair_ids, tickets, reference, data_version, created_by)
    values (v_gym, v_challenge, 2, 1, array['a','b','c'], 3, '{"schemaVersion": 2}', 'test', v_admin) returning id into v_other_sim;

  insert into public.gym_battle_simulations (gym_id, circuit, pair_ids, tickets, reference, data_version, created_by)
    values (v_gym, 1, array['a','b','c'], 3, '{"schemaVersion": 2, "gvgplanner": {"shared": {"chain": "Zs", "run": "only", "leaderType": "any", "attackType": "Grass"}}}', 'test', v_admin) returning id into v_shared_sim;

  set local role authenticated;
  -- Old-style payload (no run context) still saves; the new columns stay null.
  payload := jsonb_build_object('attemptId', v_attempt, 'leaderSlot', 1, 'circuit', 1, 'memberId', v_member, 'purpose', 'attack', 'tickets', 2, 'day', 1,
    'team', '[]'::jsonb, 'status', 'completed', 'cleared', false, 'hp', '{"center":100,"left":null,"right":null}'::jsonb, 'notes', 'Zs run context');
  if public.record_battle_report(v_challenge, v_report, 0, payload) <> 1 then raise exception 'Plain report failed'; end if;
  select * into v_row from public.gym_battle_reports where id = v_report;
  if v_row.setup_before is not null or v_row.cheer_member_slug is not null or v_row.cheer_pair_id is not null or v_row.rotation_simulation_id is not null or v_row.rotation_text is not null
    then raise exception 'Plain report got run context'; end if;

  -- Full run context saves, is in the workspace and in the audit history.
  payload := payload || jsonb_build_object('setupBefore', true, 'cheerMemberId', v_cheerer, 'cheerPairId', v_pair,
    'rotationSimulationId', v_sim, 'rotationText', '  Sync, then S-move  ');
  if public.record_battle_report(v_challenge, v_report, 1, payload) <> 2 then raise exception 'Run context report failed'; end if;
  if public.record_battle_report(v_challenge, v_report, 1, payload) <> 2 then raise exception 'Idempotent retry failed'; end if;
  select * into v_row from public.gym_battle_reports where id = v_report;
  if v_row.setup_before is distinct from true or v_row.cheer_member_slug <> v_cheerer or v_row.cheer_pair_id <> v_pair or v_row.rotation_simulation_id <> v_sim
    or v_row.rotation_text <> 'Sync, then S-move' then raise exception 'Run context not stored: %', to_jsonb(v_row); end if;
  if not exists(select 1 from jsonb_array_elements(public.read_battle_workspace(v_challenge)->'reports') x
    where x->>'id' = v_report::text and (x->>'setup_before')::boolean and x->>'cheer_pair_id' = v_pair) then raise exception 'Workspace lacks run context'; end if;
  if (select h.payload->>'cheerPairId' from public.gym_battle_report_history h where report_id = v_report and revision = 2) <> v_pair
    then raise exception 'History lacks run context'; end if;

  -- A correction without the keys (older client, /gvg correct) keeps them; explicit nulls clear them.
  if public.record_battle_report(v_challenge, v_report, 2, (payload - 'setupBefore' - 'cheerMemberId' - 'cheerPairId' - 'rotationSimulationId' - 'rotationText') || '{"notes":"fix"}') <> 3
    then raise exception 'Correction failed'; end if;
  select * into v_row from public.gym_battle_reports where id = v_report;
  if v_row.setup_before is distinct from true or v_row.cheer_pair_id <> v_pair or v_row.rotation_text is null then raise exception 'Correction without keys dropped run context'; end if;
  if public.record_battle_report(v_challenge, v_report, 3, payload || '{"setupBefore":false,"cheerPairId":null,"rotationSimulationId":null,"rotationText":""}') <> 4
    then raise exception 'Clearing failed'; end if;
  select * into v_row from public.gym_battle_reports where id = v_report;
  if v_row.setup_before is distinct from false or v_row.cheer_pair_id is not null or v_row.rotation_simulation_id is not null or v_row.rotation_text is not null
    or v_row.cheer_member_slug <> v_cheerer then raise exception 'Clearing run context failed: %', to_jsonb(v_row); end if;

  -- The uncertain mark: off by default, kept by a correction without the key.
  if v_row.uncertain then raise exception 'Report marked uncertain by itself'; end if;
  if public.record_battle_report(v_challenge, v_report, 4, payload || '{"uncertain":true}') <> 5 then raise exception 'Marking failed'; end if;
  if public.record_battle_report(v_challenge, v_report, 5, payload || '{"notes":"kept"}') <> 6 then raise exception 'Correction of a marked report failed'; end if;
  if not (select uncertain from public.gym_battle_reports where id = v_report) then raise exception 'Correction dropped the uncertain mark'; end if;
  begin perform public.record_battle_report(v_challenge, v_report, 6, payload || '{"uncertain":"yes"}'); raise exception 'String uncertain accepted';
  exception when raise_exception then if sqlerrm not like 'Uncertain must%' then raise; end if; end;

  -- Validation: nothing is saved when a field is invalid.
  begin perform public.record_battle_report(v_challenge, v_report, 6, payload || '{"setupBefore":"yes"}'); raise exception 'String setupBefore accepted';
  exception when raise_exception then if sqlerrm not like 'Setup before%' then raise; end if; end;
  begin perform public.record_battle_report(v_challenge, v_report, 6, payload || '{"cheerMemberId":"zz-nobody"}'); raise exception 'Unknown cheer player accepted';
  exception when raise_exception then if sqlerrm not like 'Cheer player%' then raise; end if; end;
  begin perform public.record_battle_report(v_challenge, v_report, 6, payload || '{"cheerPairId":"zz-no-pair"}'); raise exception 'Unknown cheer pair accepted';
  exception when raise_exception then if sqlerrm <> 'Unknown cheer pair' then raise; end if; end;
  begin perform public.record_battle_report(v_challenge, v_report, 6, payload || jsonb_build_object('rotationSimulationId', v_other_sim)); raise exception 'Other leader simulation accepted';
  exception when raise_exception then if sqlerrm not like 'Rotation simulation must%' then raise; end if; end;
  begin perform public.record_battle_report(v_challenge, v_report, 6, payload || '{"rotationSimulationId":"not-a-uuid"}'); raise exception 'Bad simulation id accepted';
  exception when raise_exception then if sqlerrm <> 'Invalid rotation simulation' then raise; end if; end;
  begin perform public.record_battle_report(v_challenge, v_report, 6, payload || jsonb_build_object('rotationText', repeat('x', 501))); raise exception 'Long rotation accepted';
  exception when raise_exception then if sqlerrm not like 'Rotation must%' then raise; end if; end;
  if (select revision from public.gym_battle_reports where id = v_report) <> 6 then raise exception 'Invalid payload changed the report'; end if;

  -- A rotation for every Gym Battle fits any challenge and leader.
  if public.record_battle_report(v_challenge, v_report, 6, payload || jsonb_build_object('rotationSimulationId', v_shared_sim, 'notes', 'shared')) <> 7 then raise exception 'Rotation for every Gym Battle refused'; end if;

  -- Writes stay function-only; the renamed core isn't callable directly.
  begin update public.gym_battle_reports set setup_before = true where id = v_report; raise exception 'Direct update allowed';
  exception when insufficient_privilege then null; end;
  if has_function_privilege('authenticated', 'public.record_battle_report_core(uuid,uuid,integer,jsonb)', 'execute')
    or has_function_privilege('service_role', 'public.record_battle_report_core(uuid,uuid,integer,jsonb)', 'execute')
    or has_function_privilege('authenticated', 'public.read_discord_cheer_pairs(text,text,text,text[],bigint,text)', 'execute')
    or not has_function_privilege('service_role', 'public.read_discord_cheer_pairs(text,text,text,text[],bigint,text)', 'execute')
    then raise exception 'Function grants wrong'; end if;

  -- A deleted simulation leaves the report with no rotation reference.
  reset role;
  update public.gym_battle_reports set rotation_simulation_id = v_sim where id = v_report;
  delete from public.gym_battle_simulations where id = v_sim;
  if (select rotation_simulation_id from public.gym_battle_reports where id = v_report) is not null then raise exception 'Dangling rotation simulation'; end if;

  -- Bot bridge: cheer pairs of the cheering player; reports pass the run context through.
  insert into public.gym_discord_integrations(guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
    values ('999999999999999981', v_gym, v_admin, array['999999999999999982'], array['999999999999999983'], true);
  set local role service_role;
  perform set_config('request.jwt.claim.sub', '', true);
  if not exists(select 1 from jsonb_array_elements(public.read_discord_cheer_pairs('999999999999999981','999999999999999982','999999999999999983','{}',0, v_cheerer)) p
    where p->>'pairId' = v_pair and p->>'label' is not null) then raise exception 'Cheer pair not offered'; end if;
  if public.read_discord_cheer_pairs('999999999999999981','999999999999999982','999999999999999983','{}',0, 'zz-nobody') <> '[]'::jsonb then raise exception 'Unknown player got cheer pairs'; end if;
  begin perform public.read_discord_cheer_pairs('999999999999999981','wrong','999999999999999983','{}',0, v_cheerer); raise exception 'Wrong channel accepted';
  exception when raise_exception then if sqlerrm <> 'Use an approved reporting channel' then raise; end if; end;
  if public.record_discord_battle_report('999999999999999981','999999999999999982','999999999999999983','{}',0,'999999999999999971', v_challenge, gen_random_uuid(), 0,
      payload || jsonb_build_object('attemptId', gen_random_uuid(), 'setupBefore', false, 'cheerPairId', v_other_pair, 'rotationSimulationId', null)) <> 1
    then raise exception 'Discord report failed'; end if;
  reset role;
  if not exists(select 1 from public.gym_battle_reports where challenge_id = v_challenge and setup_before = false and cheer_pair_id = v_other_pair and cheer_member_slug = v_cheerer)
    then raise exception 'Discord report lost run context'; end if;
end $$;
rollback;

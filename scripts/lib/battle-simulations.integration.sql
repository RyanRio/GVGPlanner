-- Run against local Supabase. Fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/battle-simulations.integration.sql
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_admin uuid;
  v_member uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_guest uuid := gen_random_uuid();
  v_challenge uuid;
  v_team uuid;
  v_sim uuid;
  v_other_sim uuid;
  v_ref jsonb := '{"schemaVersion": 2, "app": "BattlePlanner", "builds": [], "turns": []}';
  v_reports_before bigint;
  v_estimates_before jsonb;
begin
  select profile_id into strict v_admin from public.gym_members where gym_id = v_gym and role = 'admin' limit 1;
  select id into strict v_challenge from public.gym_challenges where gym_id = v_gym and is_current;
  insert into auth.users (id) values (v_member), (v_other), (v_guest);
  insert into public.profiles (id, display_name, app_role) values (v_member, 'Zs Member', 'member'), (v_other, 'Zs Other', 'member'), (v_guest, 'Guest', 'guest');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_member, 'member'), (v_gym, v_other, 'member'), (v_gym, v_guest, 'member');
  insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots, estimates)
    values (v_gym, 'Zs team', 'Fire', array['Fire'], 'attack', '[{"pairId":"x","alternates":[]}]', '{"3":{"center":100,"side":50}}')
    returning id into v_team;
  select count(*) into v_reports_before from public.gym_battle_reports;
  select estimates into v_estimates_before from public.gym_team_templates where id = v_team;

  -- A member saves their own simulation; created_by is forced to the caller.
  perform set_config('request.jwt.claim.sub', v_member::text, true);
  set local role authenticated;
  insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, team_template_id, pair_ids, tickets, reference, per_enemy, total_max, data_version, created_by)
    values (v_challenge, 1, 1, v_team, array['a','b','c'], 3, v_ref, '[{"enemyId":"enemy","max":10}]', 10, 'test', v_other) returning id into v_sim;
  if (select created_by from public.gym_battle_simulations where id = v_sim) <> v_member then raise exception 'created_by was not forced to the author'; end if;
  begin
    insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, reference, data_version)
      values (v_challenge, 1, 1, array['a','b','c'], 3, '{"schemaVersion": 1}', 'test');
    raise exception 'Version 1 reference accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.gym_team_calculated_estimates (team_template_id, challenge_id, leader_slot, circuit, tickets, center, side, simulation_id)
      values (v_team, v_challenge, 1, 1, 3, 10, 5, v_sim);
    raise exception 'Member wrote a calculated estimate';
  exception when insufficient_privilege then null;
  end;

  -- One for every Gym Battle says which leaders it is for, and has neither a challenge nor a leader.
  insert into public.gym_battle_simulations (circuit, pair_ids, tickets, reference, data_version)
    values (4, array['a','b','c'], 1, v_ref || '{"gvgplanner":{"shared":{"chain":"Zs","run":"only","leaderType":"any","attackType":"Grass","note":""}}}', 'test');
  begin
    insert into public.gym_battle_simulations (circuit, pair_ids, tickets, reference, data_version) values (4, array['a','b','c'], 1, v_ref, 'test');
    raise exception 'A rotation without a challenge must say who it is for';
  exception when check_violation then null;
  end;
  begin
    insert into public.gym_battle_simulations (challenge_id, circuit, pair_ids, tickets, reference, data_version) values (v_challenge, 4, array['a','b','c'], 1, v_ref, 'test');
    raise exception 'A challenge without a leader was accepted';
  exception when check_violation then null;
  end;

  -- Another member reads it but cannot delete it.
  reset role;
  perform set_config('request.jwt.claim.sub', v_other::text, true);
  set local role authenticated;
  if not exists (select 1 from public.gym_battle_simulations where id = v_sim) then raise exception 'Gym cannot read simulations'; end if;
  delete from public.gym_battle_simulations where id = v_sim;
  if found then raise exception 'Non-author deleted a simulation'; end if;
  insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, reference, data_version)
    values (v_challenge, 2, 1, array['a','b','c'], 1, v_ref, 'test') returning id into v_other_sim;

  -- Admin: writes the calculated estimate (upsert) without touching manual estimates or reports; deletes any simulation.
  reset role;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  insert into public.gym_team_calculated_estimates (team_template_id, challenge_id, leader_slot, circuit, tickets, center, side, simulation_id)
    values (v_team, v_challenge, 1, 1, 3, 10, 5, v_sim);
  insert into public.gym_team_calculated_estimates (team_template_id, challenge_id, leader_slot, circuit, tickets, center, side, simulation_id)
    values (v_team, v_challenge, 1, 1, 3, 12, 6, v_sim)
    on conflict (team_template_id, challenge_id, leader_slot, circuit, tickets) do update set center = excluded.center, side = excluded.side, simulation_id = excluded.simulation_id;
  if (select center from public.gym_team_calculated_estimates where team_template_id = v_team) <> 12 then raise exception 'Upsert did not replace the calculated estimate'; end if;
  if (select estimates from public.gym_team_templates where id = v_team) <> v_estimates_before then raise exception 'Manual estimates changed'; end if;
  if (select count(*) from public.gym_battle_reports) <> v_reports_before then raise exception 'Reports changed'; end if;
  delete from public.gym_battle_simulations where id = v_other_sim;
  if not found then raise exception 'Admin could not delete a simulation'; end if;
  delete from public.gym_battle_simulations where id = v_sim;
  if (select simulation_id from public.gym_team_calculated_estimates where team_template_id = v_team) is not null then raise exception 'Estimate kept a dangling simulation'; end if;

  -- Guest: nothing.
  reset role;
  perform set_config('request.jwt.claim.sub', v_guest::text, true);
  set local role authenticated;
  if exists (select 1 from public.gym_battle_simulations) or exists (select 1 from public.gym_team_calculated_estimates) then raise exception 'Guest can read simulations'; end if;
  begin
    insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, reference, data_version)
      values (v_challenge, 1, 1, array['a','b','c'], 1, v_ref, 'test');
    raise exception 'Guest saved a simulation';
  exception when others then  -- refused by the gym check or RLS
    if sqlerrm = 'Guest saved a simulation' then raise; end if;
  end;
  reset role;
  raise notice 'battle simulations: all checks passed';
end $$;
rollback;

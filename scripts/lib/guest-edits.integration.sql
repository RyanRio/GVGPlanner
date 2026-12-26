-- Guests make teams and rotations under a name. Run against local Supabase; fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/guest-edits.integration.sql
begin;
create function pg_temp.refused(p_sql text, p_like text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not ilike p_like then raise exception 'Expected "%", got "%" from %', p_like, sqlerrm, p_sql; end if;
    return;
  end;
  raise exception 'Not refused: %', p_sql;
end $$;

do $$
declare
  v_gym uuid := public.current_gym_id();
  v_admin uuid;
  v_guest uuid := gen_random_uuid();
  v_member uuid := gen_random_uuid();
  v_challenge uuid;
  v_pairs text[];
  v_gym_team uuid;
  v_team uuid := gen_random_uuid();
  v_body jsonb;
  v_rotation jsonb;
  v_gym_sim uuid;
  v_shared_sim uuid;
  v_first uuid;
  v_second uuid;
  v_seen jsonb;
  v_row jsonb;
begin
  select profile_id into strict v_admin from public.gym_members where gym_id = v_gym and role = 'admin' limit 1;
  select id into strict v_challenge from public.gym_challenges where gym_id = v_gym and is_current;
  select array_agg(id) into v_pairs from (select id from public.sync_pairs order by id limit 3) p;
  insert into auth.users (id) values (v_guest), (v_member);
  insert into public.profiles (id, display_name, app_role) values (v_guest, 'Guest', 'guest'), (v_member, 'Zs Member', 'member');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_guest, 'member'), (v_gym, v_member, 'member');
  insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots, notes)
    values (v_gym, 'ZqSECRET', 'Fire', array['Fire'], 'attack', jsonb_build_array(jsonb_build_object('pairId', v_pairs[1], 'alternates', '[]'::jsonb)), 'ZqSECRET') returning id into v_gym_team;
  v_body := jsonb_build_object('id', v_team, 'name', ' Bob''s team ', 'types', '["Fire"]'::jsonb, 'challenge_id', null, 'leader_slot', null, 'purpose', 'attack', 'notes', 'try it',
    'default_gear', 'sync', 'slots', jsonb_build_array(jsonb_build_object('pairId', v_pairs[1], 'alternates', jsonb_build_array(v_pairs[2]))), 'estimates', '{"3":{"center":1,"side":1}}'::jsonb);
  v_rotation := jsonb_build_object('challenge_id', v_challenge, 'leader_slot', 2, 'circuit', 3, 'team_template_id', v_team, 'pair_ids', to_jsonb(v_pairs), 'tickets', 2, 'name', 'Bob''s order',
    'per_enemy', '[]'::jsonb, 'total_max', 10, 'battleplanner_commit', 'abc',
    'recipe', '{"enemySetup":{},"steps":[{"kind":"action","actorId":"1","actionId":"2","label":"Move","selected":[],"note":""}],"builds":[],"found":false,"line":null,"shared":{"chain":"Zs","run":"only","leaderType":"any","attackType":"Fire","note":""}}'::jsonb);

  -- What members saved: one rotation of this Gym Battle, and one for every Gym Battle.
  insert into public.gym_battle_simulations (gym_id, challenge_id, leader_slot, circuit, pair_ids, tickets, name, reference, data_version, created_by)
    values (v_gym, v_challenge, 1, 1, v_pairs, 3, 'ZqSECRET name', '{"schemaVersion":2,"private":"ZqSECRET","gvgplanner":{"enemySetup":{},"steps":[{"kind":"action","actorId":"1","actionId":"2","label":"Move","selected":[],"note":"ZqSECRET"}],"builds":[]}}', 'test', v_admin)
    returning id into v_gym_sim;
  insert into public.gym_battle_simulations (gym_id, circuit, pair_ids, tickets, name, reference, data_version, created_by)
    values (v_gym, 1, v_pairs, 3, 'ZqSECRET name', '{"schemaVersion":2,"gvgplanner":{"enemySetup":{},"steps":[],"builds":[],"line":"shared:zs","shared":{"chain":"Zs chain","run":"only","leaderType":"any","attackType":"Fire","note":"ZqSECRET"}}}', 'test', v_admin)
    returning id into v_shared_sim;

  -- Not for members, who have their own way.
  perform set_config('request.jwt.claim.sub', v_member::text, true);
  set local role authenticated;
  perform pg_temp.refused(format('select public.save_guest_team(%L, %L)', 'Bob', v_body), 'Guest access required');
  perform pg_temp.refused(format('select public.save_guest_rotation(%L, %L)', 'Bob', v_rotation), 'Guest access required');
  perform pg_temp.refused(format('select public.read_guest_rotations(%L)', v_challenge), 'Guest access required');
  reset role;

  perform set_config('request.jwt.claim.sub', v_guest::text, true);
  set local role authenticated;
  -- The tables stay closed, so nothing gets in without a name.
  perform pg_temp.refused(format('insert into public.gym_team_templates (gym_id, name, type, purpose, slots) values (%L, %L, %L, %L, %L)', v_gym, 'x', 'Fire', 'attack', '[{"pairId":"x"}]'), '%row-level security%');
  perform pg_temp.refused(format('insert into public.gym_battle_simulations (gym_id, challenge_id, leader_slot, circuit, pair_ids, tickets, reference, data_version) values (%L, %L, 1, 1, %L, 1, %L, %L)', v_gym, v_challenge, v_pairs, '{"schemaVersion":2}', 'x'), '%');

  perform pg_temp.refused(format('select public.save_guest_team(%L, %L)', '   ', v_body), 'Enter a name%');
  perform pg_temp.refused(format('select public.save_guest_team(%L, %L)', repeat('x', 31), v_body), 'Enter a name%');
  perform pg_temp.refused(format('select public.save_guest_team(%L, %L)', 'Bob', v_body || '{"slots":[{"pairId":"nope","alternates":[]}]}'), 'Unknown sync pair');
  perform pg_temp.refused(format('select public.save_guest_team(%L, %L)', 'Bob', v_body || '{"types":["Cheese"]}'), 'Unknown type');
  perform pg_temp.refused(format('select public.save_guest_team(%L, %L)', 'Bob', v_body || jsonb_build_object('id', v_gym_team)), 'Guests can only change%');
  perform pg_temp.refused(format('select public.delete_guest_team(%L, %L)', 'Bob', v_gym_team), 'Guests can only delete%');
  perform public.save_guest_team(E' Bob \n ', v_body);
  perform pg_temp.refused(format('select public.save_guest_team(%L, %L)', 'Alice', v_body), 'Guests can only change%');
  perform pg_temp.refused(format('select public.delete_guest_team(%L, %L)', 'Alice', v_team), 'Guests can only delete%');
  perform public.save_guest_team('bob', v_body || '{"name":"Bob''s better team"}');

  v_seen := public.read_guest_snapshot()->'templates';
  if v_seen::text like '%ZqSECRET%' then raise exception 'A gym team''s name or notes leaked'; end if;
  select t into strict v_row from jsonb_array_elements(v_seen) t where t->>'id' = v_team::text;
  if v_row->>'name' <> 'Bob''s better team' or v_row->>'notes' <> 'try it' or v_row->>'guest_name' <> 'Bob' or v_row->>'default_gear' <> 'sync' or v_row->'estimates' <> '{}'::jsonb then
    raise exception 'Unexpected guest team: %', v_row; end if;

  v_first := public.save_guest_rotation('Bob', v_rotation);
  v_second := public.save_guest_rotation('Bob', jsonb_set(v_rotation, '{recipe,line}', to_jsonb('saved:' || v_first)) || '{"name":"Bob''s second"}');
  perform pg_temp.refused(format('select public.save_guest_rotation(%L, %L)', 'Alice', jsonb_set(v_rotation, '{recipe,line}', to_jsonb('saved:' || v_first))), 'Guests can only change%');
  perform pg_temp.refused(format('select public.save_guest_rotation(%L, %L)', 'Bob', jsonb_set(v_rotation, '{recipe,line}', to_jsonb('saved:' || v_gym_sim))), 'Guests can only change%');
  perform pg_temp.refused(format('select public.save_guest_rotation(%L, %L)', 'Bob', jsonb_set(v_rotation, '{recipe,line}', '"shared:zs"')), 'Guests can only change%');
  perform pg_temp.refused(format('select public.save_guest_rotation(%L, %L)', 'Bob', jsonb_set(v_rotation, '{recipe,line}', '"shared:new"')), 'Guests can only change%');
  perform pg_temp.refused(format('select public.save_guest_rotation(%L, %L)', 'Bob', v_rotation - 'recipe'), 'Invalid rotation');
  perform pg_temp.refused(format('select public.save_guest_rotation(%L, %L)', 'Bob', v_rotation || jsonb_build_object('challenge_id', gen_random_uuid())), 'Challenge is not in this gym');
  perform pg_temp.refused(format('select public.delete_guest_rotation(%L, %L)', 'Bob', v_gym_sim), 'Guests can only delete%');
  perform pg_temp.refused(format('select public.delete_guest_rotation(%L, %L)', 'Alice', v_first), 'Guests can only delete%');

  v_seen := public.read_guest_rotations(v_challenge);
  if v_seen::text like '%ZqSECRET%' then raise exception 'A rotation''s name or notes leaked: %', v_seen; end if;
  if not exists (select 1 from jsonb_array_elements(v_seen) r where r->>'id' = v_gym_sim::text)
    or not exists (select 1 from jsonb_array_elements(v_seen) r where r->>'id' = v_shared_sim::text and r->>'name' = 'Zs chain' and r#>>'{gvgplanner,shared,chain}' = 'Zs chain') then
    raise exception 'Guests should see the gym''s rotations: %', v_seen; end if;
  if exists (select 1 from jsonb_array_elements(v_seen) r where r->>'id' = v_first::text) then raise exception 'Only the newest version should be listed'; end if;
  select r into strict v_row from jsonb_array_elements(v_seen) r where r->>'id' = v_second::text;
  if v_row->>'name' <> 'Bob''s second' or v_row->>'guest_name' <> 'Bob' or v_row->>'challenge_id' <> v_challenge::text or v_row->'gvgplanner' ? 'shared' then
    raise exception 'Unexpected guest rotation: %', v_row; end if;
  reset role;

  -- A member's new version keeps the tag; an admin's edit of the team too.
  perform set_config('request.jwt.claim.sub', v_member::text, true);
  set local role authenticated;
  insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, name, reference, data_version)
    values (v_challenge, 2, 3, v_pairs, 2, 'Third', jsonb_build_object('schemaVersion', 2, 'gvgplanner', v_rotation->'recipe' || jsonb_build_object('line', 'saved:' || v_first)), 'test');
  if (select guest_name from public.gym_battle_simulations where name = 'Third') is distinct from 'Bob' then raise exception 'A new version lost the guest tag'; end if;
  insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, name, reference, data_version)
    values (v_challenge, 2, 3, v_pairs, 2, 'Fourth', '{"schemaVersion":2}', 'test');
  if (select guest_name from public.gym_battle_simulations where name = 'Fourth') is not null then raise exception 'A member''s rotation got a guest tag'; end if;
  reset role;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  update public.gym_team_templates set name = 'Admin''s edit' where id = v_team;
  if (select guest_name from public.gym_team_templates where id = v_team) is distinct from 'Bob' then raise exception 'An edit lost the guest tag'; end if;
  -- Viewing as a guest, an admin writes as one.
  perform public.save_guest_team('Bob', v_body || jsonb_build_object('id', gen_random_uuid()));
  reset role;

  perform set_config('request.jwt.claim.sub', v_guest::text, true);
  set local role authenticated;
  perform public.delete_guest_rotation('BOB', v_first);
  perform public.delete_guest_team('Bob', v_team);
  reset role;
  if exists (select 1 from public.gym_battle_simulations where id in (v_first, v_second) or name = 'Third') then raise exception 'Not every version was deleted'; end if;
  if not exists (select 1 from public.gym_battle_simulations where id = v_gym_sim) then raise exception 'A gym rotation was deleted'; end if;
  raise notice 'guest edits: all checks passed';
end $$;
rollback;

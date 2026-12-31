-- Who reads a private Gym Battle's plan and rotations: players, linked guests, the shared guest login, nobody signed in, and the bot's users.
-- Run against local Supabase; fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/private-plans.integration.sql
begin;
create function pg_temp.sign_in(p_user uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', p_user::text, true) $$;
create function pg_temp.expect(p_ok boolean, p_what text) returns void language plpgsql as $$ begin if p_ok is distinct from true then raise exception 'Failed: %', p_what; end if; end $$;
-- The rotations of this test that the signed-in account sees, by name.
create function pg_temp.seen() returns text language sql as $$ select coalesce(string_agg(name, ' ' order by name), '') from public.gym_battle_simulations where name like 'zr-%' $$;

do $$
declare
  c_guild constant text := '990000000000000001';
  c_channel constant text := '990000000000000002';
  c_officer constant text := '990000000000000003';
  c_ann constant text := '990000000000000004';
  c_player constant text := '990000000000000005';
  c_bob constant text := '990000000000000007';
  c_stranger constant text := '990000000000000006';
  c_all constant text := 'zr-ann zr-conga-first zr-conga-next zr-loose zr-old zr-old zr-planned zr-second zr-shared';
  v_gym uuid := public.current_gym_id();
  v_admin uuid;
  v_ann uuid := gen_random_uuid();
  v_player uuid := gen_random_uuid();
  v_shared uuid := gen_random_uuid();
  v_bob uuid := gen_random_uuid();
  v_ann_id uuid;
  v_ann_folder uuid;
  v_challenge uuid;
  v_pairs text[];
  v_ids jsonb := '{}';
  v_folder uuid;
  v_table text;
  v_count bigint;
  v_seen jsonb;
  v_name text;
  v_id uuid;
  c_recipe constant jsonb := '{"enemySetup":{},"steps":[],"builds":[]}';
begin
  select profile_id into strict v_admin from public.gym_members where gym_id = v_gym and role = 'admin' limit 1;
  select array_agg(id) into v_pairs from (select id from public.sync_pairs order by id limit 3) p;
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values (v_gym, 'zq-member', 'Zq Member');
  delete from public.gym_discord_report_events where guild_id in (select guild_id from public.gym_discord_integrations where gym_id = v_gym);
  delete from public.gym_discord_integrations where gym_id = v_gym;
  insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
    values (c_guild, v_gym, v_admin, array[c_channel], array[c_officer], true);
  insert into auth.users (id) values (v_ann), (v_bob), (v_player), (v_shared);
  insert into auth.identities (provider, provider_id, user_id, identity_data) values
    ('discord', c_ann, v_ann, jsonb_build_object('sub', c_ann)), ('discord', c_bob, v_bob, jsonb_build_object('sub', c_bob)), ('discord', c_player, v_player, jsonb_build_object('sub', c_player));
  insert into public.profiles (id, display_name, app_role) values (v_shared, 'Guest', 'guest');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_shared, 'member');
  perform public.link_discord_battle_guest(c_guild, c_channel, c_officer, '{}', 0, c_ann, 'Ann');
  perform public.link_discord_battle_guest(c_guild, c_channel, c_officer, '{}', 0, c_bob, 'Bob');
  perform public.link_discord_battle_member(c_guild, c_channel, c_officer, '{}', 0, c_player, 'zq-member');
  select id into strict v_ann_id from public.gym_roster_members where gym_id = v_gym and is_guest and display_name = 'Ann';
  foreach v_id in array array[v_ann, v_bob, v_player] loop
    perform pg_temp.sign_in(v_id); set local role authenticated; perform public.open_planner_session(); reset role;
  end loop;

  -- A new Gym Battle, two days before it starts. New ones are private.
  -- Another one that runs in this database would keep what is saved now private too.
  update public.gym_challenges set is_current = false, guests_see_plan = true where gym_id = v_gym;
  insert into public.gym_challenges (gym_id, name, is_current) values (v_gym, 'Zq Battle', true) returning id into v_challenge;
  insert into public.gym_battle_plans (challenge_id, start_at, presets, strategy) values (v_challenge, now() + interval '2 days', '[]', '{"allocations":[],"dayOneMemberIds":["zq-member"],"notes":"","opening":[]}');
  perform pg_temp.expect((select not guests_see_plan from public.gym_challenges where id = v_challenge), 'a new Gym Battle is private');
  -- The one before it ended twelve hours ago. What is saved for every Gym Battle since then is for the new one.
  insert into public.gym_challenges (gym_id, name, is_current, guests_see_plan) values (v_gym, 'Zq Earlier', false, true) returning id into v_id;
  insert into public.gym_battle_plans (challenge_id, start_at, presets, strategy) values (v_id, now() - interval '7 days 12 hours', '[]', '{"allocations":[],"dayOneMemberIds":[],"notes":"","opening":[]}');

  perform pg_temp.sign_in(v_admin);
  foreach v_name in array array['zr-planned', 'zr-second', 'zr-loose'] loop
    insert into public.gym_battle_simulations (gym_id, challenge_id, leader_slot, circuit, pair_ids, tickets, name, reference, data_version)
      values (v_gym, v_challenge, 1, 1, v_pairs, 1, v_name, jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe), 'test') returning id into v_id;
    v_ids := v_ids || jsonb_build_object(v_name, v_id);
  end loop;
  insert into public.gym_battle_simulations (gym_id, circuit, pair_ids, tickets, name, reference, data_version)
    select v_gym, 1, v_pairs, 1, x->>'name', jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe || jsonb_build_object('line', x->>'line',
      'shared', jsonb_build_object('chain', x->>'chain', 'run', x->>'run', 'leaderType', 'any', 'attackType', 'Fire', 'note', ''))), 'test'
    from jsonb_array_elements('[{"name":"zr-conga-first","line":"shared:zr1","chain":"Zr conga","run":"first"},{"name":"zr-conga-next","line":"shared:zr2","chain":"Zr conga","run":"next"},
      {"name":"zr-old","line":"shared:zr3","chain":"Zr old","run":"only"},{"name":"zr-shared","line":"shared:zr4","chain":"Zr new","run":"only"}]') x;
  -- Two versions of one rotation.
  insert into public.gym_battle_simulations (gym_id, circuit, pair_ids, tickets, name, reference, data_version)
    select gym_id, 1, pair_ids, 1, name, reference, 'test' from public.gym_battle_simulations where name = 'zr-old';
  update public.gym_battle_simulations set created_at = now() - interval '1 day' where name like 'zr-%';

  -- The plan plays one, the second attack of another, and the conga's later runs.
  insert into public.gym_battle_plan_cells (challenge_id, leader_slot, circuit, overridden, notes, attempts) values (v_challenge, 1, 1, true, '', jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid(), 'memberId', 'zq-member', 'purpose', 'attack', 'tickets', 1, 'day', 1, 'team', to_jsonb(v_pairs), 'notes', '', 'play', jsonb_build_object('rotation', 'saved:' || (v_ids->>'zr-planned'))),
    jsonb_build_object('id', gen_random_uuid(), 'memberId', 'zq-member', 'purpose', 'attack', 'tickets', 1, 'day', 1, 'team', '[]'::jsonb, 'notes', '', 'play', jsonb_build_object('rotation', 'saved:' || (v_ids->>'zr-second') || '#2')),
    jsonb_build_object('id', gen_random_uuid(), 'memberId', 'zq-member', 'purpose', 'attack', 'tickets', 1, 'day', 1, 'team', '[]'::jsonb, 'notes', '', 'play', '{"rotation":"shared:zr2"}'::jsonb)));
  insert into public.gym_attack_chains (gym_id, challenge_id, leader_slot, circuit, name, attempts) values
    (v_gym, v_challenge, 1, 1, 'zr-with-planned', jsonb_build_array(jsonb_build_object('play', jsonb_build_object('rotation', 'saved:' || (v_ids->>'zr-planned'))))),
    (v_gym, v_challenge, 1, 1, 'zr-free', jsonb_build_array(jsonb_build_object('play', jsonb_build_object('rotation', 'saved:' || (v_ids->>'zr-loose')))));
  insert into public.gym_battle_comments (challenge_id, leader_slot, circuit, author_profile, author_name, body) values (v_challenge, 1, 1, v_admin, 'Zq', 'the plan');
  insert into public.gym_challenge_setup_duty_members (challenge_id, member_slug) values (v_challenge, 'zq-member');
  insert into public.gym_rotation_folders (gym_id, name, created_by) values (v_gym, 'Zr folder', v_admin) returning id into v_folder;
  insert into public.gym_rotation_folder_entries (folder_id, rotation) values
    (v_folder, 'saved:' || (v_ids->>'zr-planned')), (v_folder, 'saved:' || (v_ids->>'zr-loose')), (v_folder, 'shared:Zr conga'), (v_folder, 'shared:Zr old');
  insert into public.gym_rotation_variants (gym_id, rotation, variant_of, created_by) values
    (v_gym, 'saved:' || (v_ids->>'zr-loose'), 'shared:Zr old', v_admin), (v_gym, 'saved:' || (v_ids->>'zr-planned'), 'shared:Zr old', v_admin), (v_gym, 'shared:Zr new', 'saved:' || (v_ids->>'zr-second'), v_admin), (v_gym, 'shared:Zr old', 'shared:Zr new', v_admin);
  insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots, challenge_id, leader_slot) values (v_gym, 'Zr plan team', 'Fire', array['Fire'], 'attack', jsonb_build_array(jsonb_build_object('pairId', v_pairs[1], 'alternates', '[]'::jsonb)), v_challenge, 1);

  /* ---------- before the event ---------- */
  perform pg_temp.sign_in(v_ann);
  set local role authenticated;
  insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, name, reference, data_version)
    values (v_challenge, 1, 1, v_pairs, 1, 'zr-ann', jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe), 'test') returning id into v_id;
  v_ids := v_ids || jsonb_build_object('zr-ann', v_id);
  -- It is in a folder of her own, made for it.
  select f.id into v_ann_folder from public.gym_rotation_folders f where f.name = 'Ann''s Rotations' and f.guest_id = v_ann_id;
  perform pg_temp.expect((select array_agg(rotation) from public.gym_rotation_folder_entries where folder_id = v_ann_folder) = array['saved:' || v_id], 'a guest''s rotation is in their folder');
  perform pg_temp.expect(pg_temp.seen() = 'zr-ann zr-old zr-old zr-shared', 'before the event a guest sees their own and older ones for every Gym Battle, not what is saved for this one: ' || pg_temp.seen());
  foreach v_table in array array['gym_battle_plans', 'gym_battle_plan_cells', 'gym_battle_reports', 'gym_battle_run_evidence', 'gym_battle_comments', 'gym_report_reviews', 'gym_team_calculated_estimates', 'gym_challenge_setup_duty_members', 'gym_challenge_manual_assignments'] loop
    execute format('select count(*) from public.%I where challenge_id = %L', v_table, v_challenge) into v_count;
    perform pg_temp.expect(v_count = 0, 'a guest reads ' || v_table);
  end loop;
  v_seen := public.read_battle_workspace(v_challenge);
  perform pg_temp.expect(coalesce(v_seen->'plan', 'null') = 'null' and v_seen->'cells' = '[]' and v_seen->'reports' = '[]', 'a guest''s plan is empty: ' || v_seen::text);
  perform pg_temp.expect(not public.can_join_gvg_topic('gvg:' || v_challenge), 'a guest stays out of the live channel');
  perform pg_temp.expect(not exists (select 1 from public.gym_attack_chains where name like 'zr-%'), 'a guest sees the gym''s chains before the event');
  perform pg_temp.expect((select array_agg(rotation order by rotation) from public.gym_rotation_folder_entries where folder_id = v_folder) = array['shared:Zr old'], 'a folder doesn''t name hidden rotations');
  perform pg_temp.expect((select array_agg(rotation) from public.gym_rotation_variants) = array['shared:Zr old'], 'variants don''t name hidden rotations');
  -- Guests make variants with what they saved, and leave the gym's as they are.
  insert into public.gym_rotation_variants (rotation, variant_of) values ('saved:' || (v_ids->>'zr-ann'), 'shared:Zr old');
  delete from public.gym_rotation_variants where rotation = 'shared:Zr old';
  perform pg_temp.expect(not found, 'a guest took a rotation of the gym out');
  begin
    insert into public.gym_rotation_variants (rotation, variant_of) values ('shared:Zr old', 'saved:' || (v_ids->>'zr-ann'));
    raise exception 'A guest filed a rotation of the gym';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.expect(not exists (select 1 from public.gym_team_templates where name = 'Zr plan team'), 'a guest doesn''t see the plan''s teams');
  begin
    perform public.set_guests_see_plan(v_challenge, true);
    raise exception 'A guest released the plan';
  exception when others then if sqlerrm = 'A guest released the plan' then raise; end if;
  end;
  begin
    perform public.private_rotations(v_gym, null);
    raise exception 'A guest called private_rotations';
  exception when insufficient_privilege then null;
  end;
  reset role;

  perform pg_temp.sign_in(v_shared);
  set local role authenticated;
  v_seen := public.read_guest_snapshot();
  perform pg_temp.expect(v_seen->'workspace' = '{"plan": null, "cells": [], "reports": []}' and v_seen->'runScores' = '[]' and v_seen#>'{challenge,gym_challenge_setup_duty_members}' = '[]'
    and v_seen#>'{challenge,guests_see_plan}' = 'false' and v_seen#>>'{challenge,name}' = 'Zq Battle', 'the shared login gets no plan');
  v_seen := public.read_guest_rotations(v_challenge);
  perform pg_temp.expect(v_seen::text like '%Zr old%' and not v_seen @> jsonb_build_array(jsonb_build_object('id', v_ids->>'zr-loose')) and not v_seen @> jsonb_build_array(jsonb_build_object('id', v_ids->>'zr-planned'))
    and not v_seen::text like '%Zr conga%', 'the shared login gets those for every Gym Battle only');
  reset role;

  -- Players and admins see everything, and nobody without an account anything.
  foreach v_id in array array[v_player, v_admin] loop
    perform pg_temp.sign_in(v_id);
    set local role authenticated;
    perform pg_temp.expect(pg_temp.seen() = c_all, 'players see every rotation: ' || pg_temp.seen());
    perform pg_temp.expect(jsonb_array_length(public.read_battle_workspace(v_challenge)->'cells') = 1 and public.can_join_gvg_topic('gvg:' || v_challenge)
      and exists (select 1 from public.gym_battle_comments where challenge_id = v_challenge), 'players see the plan');
    reset role;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  foreach v_table in array array['gym_challenges', 'gym_battle_plans', 'gym_battle_plan_cells', 'gym_battle_simulations', 'gym_attack_chains'] loop
    begin
      execute format('select count(*) from public.%I', v_table) into v_count;
      if v_count > 0 then raise exception 'Without an account: read %', v_table; end if;
    exception when insufficient_privilege then null;
    end;
  end loop;
  reset role;

  -- The bot: a guest and someone who isn't linked get neither; players and officers do.
  set local role service_role;
  foreach v_name in array array[c_ann, c_stranger] loop
    v_seen := public.read_discord_battle_context(c_guild, c_channel, v_name, '{}', 0);
    perform pg_temp.expect((v_seen#>>'{actor,planPrivate}')::boolean and v_seen#>'{workspace,cells}' = '[]' and not v_seen#>'{workspace,plan}' ? 'strategy' and v_seen#>'{challenge,pairLabels}' = '{}', 'the bot shows an outsider the plan');
    v_seen := public.read_discord_private_rotations(c_guild, c_channel, v_name, '{}', 0);
    perform pg_temp.expect(v_seen->'rotations' ? (v_ids->>'zr-planned') and v_seen->'rotations' ? (v_ids->>'zr-loose') and not v_seen->'rotations' ? (v_ids->>'zr-ann') and jsonb_array_length(v_seen->'chains') = 2, 'the bot shows an outsider rotations of a private battle');
  end loop;
  foreach v_name in array array[c_player, c_officer] loop
    v_seen := public.read_discord_battle_context(c_guild, c_channel, v_name, '{}', 0);
    perform pg_temp.expect(not v_seen->'actor' ? 'planPrivate' and jsonb_array_length(v_seen#>'{workspace,cells}') = 1, 'the bot hides the plan from a player');
    perform pg_temp.expect(public.read_discord_private_rotations(c_guild, c_channel, v_name, '{}', 0) = '{"rotations": [], "chains": []}', 'the bot hides rotations from a player');
  end loop;
  reset role;

  -- Saved for every Gym Battle while the gym prepares for this one.
  update public.gym_battle_simulations set created_at = now() - interval '1 hour' where name = 'zr-shared';
  perform pg_temp.sign_in(v_ann);
  set local role authenticated;
  perform pg_temp.expect(pg_temp.seen() = 'zr-ann zr-old zr-old', 'a guest sees what was saved for every Gym Battle since the last one: ' || pg_temp.seen());
  reset role;
  perform pg_temp.sign_in(v_player);
  set local role authenticated;
  perform pg_temp.expect(pg_temp.seen() like '%zr-shared%', 'a player keeps it');
  reset role;

  /* ---------- once it has started ---------- */
  update public.gym_battle_plans set start_at = now() - interval '1 hour' where challenge_id = v_challenge;
  update public.gym_battle_simulations set created_at = now() where name = 'zr-shared' or id = (select id from public.gym_battle_simulations where name = 'zr-old' limit 1);
  perform pg_temp.sign_in(v_ann);
  set local role authenticated;
  perform pg_temp.expect(pg_temp.seen() = 'zr-ann zr-old', 'during the event a guest keeps their own and what was saved before for every Gym Battle: ' || pg_temp.seen());
  perform pg_temp.expect(not exists (select 1 from public.gym_attack_chains where name like 'zr-%'), 'during the event a guest sees no chains');
  -- Their own can still be improved, and is there afterwards.
  insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, name, reference, data_version)
    values (v_challenge, 1, 1, v_pairs, 1, 'zr-ann', jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe || jsonb_build_object('line', 'saved:' || (v_ids->>'zr-ann'))), 'test') returning id into v_id;
  perform pg_temp.expect(pg_temp.seen() = 'zr-ann zr-ann zr-old', 'a guest''s new version is there');
  delete from public.gym_battle_simulations where id = v_id;
  perform pg_temp.expect((select count(*) from public.gym_rotation_folder_entries where folder_id = v_ann_folder) = 1, 'a new version isn''t filed again');
  reset role;

  -- Other guests see hers. Theirs go in a folder too, also when its name is taken.
  insert into public.gym_rotation_folders (gym_id, name, created_by) values (v_gym, 'bob''s rotations', v_admin);
  perform pg_temp.sign_in(v_bob);
  set local role authenticated;
  perform pg_temp.expect(pg_temp.seen() = 'zr-ann zr-old', 'a guest sees another guest''s rotation during the event: ' || pg_temp.seen());
  insert into public.gym_attack_chains (challenge_id, leader_slot, circuit, name, attempts) values
    (v_challenge, 1, 1, 'zr-bob', jsonb_build_array(jsonb_build_object('play', jsonb_build_object('rotation', 'saved:' || (v_ids->>'zr-ann')))));
  perform pg_temp.expect(exists (select 1 from public.gym_rotation_folders f join public.gym_rotation_folder_entries e on e.folder_id = f.id join public.gym_attack_chains c on e.rotation = 'chain:' || c.id
    where f.name = 'Bob''s Rotations 2' and c.name = 'zr-bob'), 'a guest''s rotation with several attacks is in their folder');
  reset role;
  perform pg_temp.sign_in(v_ann);
  set local role authenticated;
  perform pg_temp.expect(exists (select 1 from public.gym_attack_chains where name = 'zr-bob'), 'a guest sees another guest''s rotation with several attacks');
  reset role;

  -- What the gym puts in a guest's folder: for all guests, but only for that guest when the plan uses it.
  insert into public.gym_rotation_folder_entries (folder_id, rotation)
    select v_ann_folder, 'chain:' || id from public.gym_attack_chains where name = 'zr-free' union select v_ann_folder, 'saved:' || (v_ids->>'zr-planned');
  perform pg_temp.sign_in(v_ann);
  set local role authenticated;
  perform pg_temp.expect(pg_temp.seen() = 'zr-ann zr-loose zr-old zr-planned' and exists (select 1 from public.gym_attack_chains where name = 'zr-free'), 'a guest sees all of their folder: ' || pg_temp.seen());
  reset role;
  perform pg_temp.sign_in(v_bob);
  set local role authenticated;
  perform pg_temp.expect(pg_temp.seen() = 'zr-ann zr-loose zr-old' and exists (select 1 from public.gym_attack_chains where name = 'zr-free'), 'a guest sees another guest''s folder without what the plan uses: ' || pg_temp.seen());
  reset role;
  -- One of the guest's own in the plan: only for that guest and the gym.
  update public.gym_battle_plan_cells set attempts = attempts || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'play', jsonb_build_object('rotation', 'saved:' || (v_ids->>'zr-ann')))) where challenge_id = v_challenge;
  perform pg_temp.sign_in(v_bob);
  set local role authenticated;
  perform pg_temp.expect(pg_temp.seen() = 'zr-loose zr-old', 'a guest''s rotation in the plan is hidden from other guests: ' || pg_temp.seen());
  reset role;
  perform pg_temp.sign_in(v_ann);
  set local role authenticated;
  perform pg_temp.expect(pg_temp.seen() = 'zr-ann zr-loose zr-old zr-planned', 'a guest keeps their own that is in the plan: ' || pg_temp.seen());
  reset role;
  update public.gym_battle_plan_cells set attempts = attempts - 3 where challenge_id = v_challenge;
  delete from public.gym_rotation_folder_entries where folder_id = v_ann_folder and rotation <> 'saved:' || (v_ids->>'zr-ann');
  perform pg_temp.sign_in(v_shared);
  set local role authenticated;
  v_seen := public.read_guest_rotations(v_challenge);
  perform pg_temp.expect(v_seen @> jsonb_build_array(jsonb_build_object('id', v_ids->>'zr-ann')) and not v_seen @> jsonb_build_array(jsonb_build_object('id', v_ids->>'zr-loose')) and v_seen::text like '%Zr old%' and not v_seen::text like '%Zr new%', 'the shared login keeps the earlier version only');
  reset role;

  -- Rotations saved after its seven days aren't about it.
  update public.gym_battle_plans set start_at = now() - interval '8 days' where challenge_id = v_challenge;
  perform pg_temp.sign_in(v_ann);
  set local role authenticated;
  perform pg_temp.expect(pg_temp.seen() = 'zr-ann zr-old zr-old zr-shared', 'after the event only its own stay private: ' || pg_temp.seen());
  reset role;

  /* ---------- released ---------- */
  perform pg_temp.sign_in(v_player);
  set local role authenticated;
  begin
    perform public.set_guests_see_plan(v_challenge, true);
    raise exception 'A player released the plan';
  exception when others then if sqlerrm = 'A player released the plan' then raise; end if;
  end;
  reset role;
  perform pg_temp.sign_in(v_admin);
  set local role authenticated;
  perform public.set_guests_see_plan(v_challenge, true);
  reset role;
  perform pg_temp.sign_in(v_ann);
  set local role authenticated;
  perform pg_temp.expect(pg_temp.seen() = c_all and jsonb_array_length(public.read_battle_workspace(v_challenge)->'cells') = 1
    and exists (select 1 from public.gym_battle_comments where challenge_id = v_challenge), 'a released plan is there for guests');
  reset role;
  perform pg_temp.sign_in(v_shared);
  set local role authenticated;
  perform pg_temp.expect(jsonb_array_length(public.read_guest_snapshot()#>'{workspace,cells}') = 1, 'a released plan is there for the shared login');
  reset role;
  perform pg_temp.expect(jsonb_array_length(public.read_discord_battle_context(c_guild, c_channel, c_stranger, '{}', 0)#>'{workspace,cells}') = 1, 'a released plan is there in the bot');

  -- The start without a plan's: from the datamine, day first.
  update public.gym_battle_plans set start_at = null where challenge_id = v_challenge;
  perform pg_temp.expect(public.battle_started_at(v_challenge) is null, 'no known start');
  update public.gym_challenges set datamine = '{"schedule":[{"phase":"Announce","start":"1/12/2026 06:00:00"},{"phase":"Battle","start":"3/12/2026 06:00:00"}]}' where id = v_challenge;
  perform pg_temp.expect(public.battle_started_at(v_challenge) = '2026-12-03 06:00:00+00', 'the datamine''s start');
  raise notice 'private plans: all checks passed';
end $$;
rollback;

-- Guests linked with the Discord bot, and the shared guest login. Run against local Supabase; fixtures and role changes roll back.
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
-- For updates and deletes, which row level security answers with "0 rows" instead of an error.
create function pg_temp.untouched(p_sql text) returns void language plpgsql as $$
declare v_count integer;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  if v_count <> 0 then raise exception '% rows changed by %', v_count, p_sql; end if;
end $$;
-- Signs in as this account, as the site does.
create function pg_temp.sign_in(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_user::text, true)
$$;

do $$
declare
  c_guild constant text := '990000000000000001';
  c_channel constant text := '990000000000000002';
  c_officer constant text := '990000000000000003';
  c_ann constant text := '990000000000000004';
  c_bob constant text := '990000000000000005';
  v_gym uuid := public.current_gym_id();
  v_admin uuid;
  v_ann uuid := gen_random_uuid();
  v_bob uuid := gen_random_uuid();
  v_shared uuid := gen_random_uuid();
  v_challenge uuid;
  v_pairs text[];
  v_ann_id uuid;
  v_slug text;
  v_bob_id uuid;
  v_gym_team uuid;
  v_team uuid := gen_random_uuid();
  v_gym_sim uuid;
  v_shared_sim uuid;
  v_first uuid;
  v_second uuid;
  v_context jsonb;
  v_seen jsonb;
  v_row jsonb;
  v_slots jsonb;
  c_recipe constant jsonb := '{"enemySetup":{},"steps":[{"kind":"action","actorId":"1","actionId":"2","label":"Move","selected":[],"note":"ZqSECRET"}],"builds":[]}';
begin
  select profile_id into strict v_admin from public.gym_members where gym_id = v_gym and role = 'admin' limit 1;
  select id into strict v_challenge from public.gym_challenges where gym_id = v_gym and is_current;
  select array_agg(id) into v_pairs from (select id from public.sync_pairs order by id limit 3) p;
  v_slots := jsonb_build_array(jsonb_build_object('pairId', v_pairs[1], 'alternates', '[]'::jsonb));
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values (v_gym, 'zq-member', 'Zq Member');
  delete from public.gym_discord_report_events where guild_id in (select guild_id from public.gym_discord_integrations where gym_id = v_gym);
  delete from public.gym_discord_integrations where gym_id = v_gym;
  insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
    values (c_guild, v_gym, v_admin, array[c_channel], array[c_officer], true);
  insert into auth.users (id) values (v_ann), (v_bob), (v_shared);
  insert into auth.identities (provider, provider_id, user_id, identity_data) values
    ('discord', c_ann, v_ann, jsonb_build_object('sub', c_ann)), ('discord', c_bob, v_bob, jsonb_build_object('sub', c_bob));
  insert into public.profiles (id, display_name, app_role) values (v_shared, 'Guest', 'guest');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_shared, 'member');

  -- Released: private-plans.integration.sql tests what a private one shows.
  -- Every one: what is saved now for every Gym Battle would be private with the next one.
  update public.gym_challenges set guests_see_plan = true where gym_id = v_gym;
  -- What the gym saved: a team, a rotation of this Gym Battle, and one for every Gym Battle.
  insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots, notes) values (v_gym, 'ZqSECRET', 'Fire', array['Fire'], 'attack', v_slots, 'ZqSECRET') returning id into v_gym_team;
  insert into public.gym_battle_simulations (gym_id, challenge_id, leader_slot, circuit, pair_ids, tickets, name, reference, data_version, created_by)
    values (v_gym, v_challenge, 1, 1, v_pairs, 3, 'ZqSECRET', jsonb_build_object('schemaVersion', 2, 'private', 'ZqSECRET', 'gvgplanner', c_recipe || jsonb_build_object('next', jsonb_build_array(c_recipe || '{"tickets":2,"teamId":null,"private":"ZqSECRET"}'))), 'test', v_admin) returning id into v_gym_sim;
  insert into public.gym_battle_simulations (gym_id, circuit, pair_ids, tickets, name, reference, data_version, created_by)
    values (v_gym, 1, v_pairs, 3, 'ZqSECRET', jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe || '{"line":"shared:zs","shared":{"chain":"Zs chain","run":"only","leaderType":"any","attackType":"Fire","note":"ZqSECRET"}}'), 'test', v_admin)
    returning id into v_shared_sim;

  /* ---------- linking ---------- */
  perform pg_temp.sign_in(v_ann);
  if exists (select 1 from public.open_planner_session()) then raise exception 'Nobody linked Ann yet'; end if;
  perform pg_temp.refused(format('select public.link_discord_battle_guest(%L, %L, %L, %L, 0, %L, %L)', c_guild, c_channel, c_ann, '{}', c_ann, 'Ann'), 'Only gym officers%');
  perform pg_temp.refused(format('select public.link_discord_battle_guest(%L, %L, %L, %L, 0, %L, %L)', c_guild, c_channel, c_officer, '{}', 'ann', 'Ann'), 'Discord user required');
  perform pg_temp.refused(format('select public.link_discord_battle_guest(%L, %L, %L, %L, 0, %L, %L)', c_guild, c_channel, c_officer, '{}', c_ann, E' \n '), 'The guest needs a name');
  perform public.link_discord_battle_member(c_guild, c_channel, c_officer, '{}', 0, c_ann, 'zq-member');
  perform pg_temp.refused(format('select public.link_discord_battle_guest(%L, %L, %L, %L, 0, %L, %L)', c_guild, c_channel, c_officer, '{}', c_ann, 'Ann'), 'This user is linked to a gym member%');
  perform public.link_discord_battle_member(c_guild, c_channel, c_officer, '{}', 0, c_ann, null);
  if public.link_discord_battle_guest(c_guild, c_channel, c_officer, '{}', 0, c_ann, E' Ann \n B ') <> 'Ann B' then raise exception 'The name should be tidied'; end if;
  perform public.link_discord_battle_guest(c_guild, c_channel, c_officer, '{}', 0, c_ann, 'Ann');
  perform public.link_discord_battle_guest(c_guild, c_channel, c_officer, '{}', 0, c_bob, 'Bob');
  select id, member_slug into strict v_ann_id, v_slug from public.gym_roster_members where gym_id = v_gym and is_guest and display_name = 'Ann';

  -- The bot lists guests apart, and none of them can be planned or have a schedule.
  v_context := public.read_discord_battle_context(c_guild, c_channel, c_ann, '{}', 0);
  if not (v_context#>>'{actor,guest}')::boolean or v_context->'members' @> jsonb_build_array(jsonb_build_object('id', v_slug)) or v_context->'links' @> jsonb_build_array(jsonb_build_object('userId', c_ann))
    or not v_context->'guests' @> jsonb_build_array(jsonb_build_object('id', v_slug, 'name', 'Ann', 'userId', c_ann)) then raise exception 'Unexpected bot context: %', v_context; end if;
  perform pg_temp.refused(format('select public.validate_battle_attempts(%L, %L)', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'memberId', v_slug, 'purpose', 'attack', 'tickets', 1, 'day', null, 'team', '[]'::jsonb, 'notes', '')), v_gym), 'Player not in current gym');
  perform pg_temp.refused(format('select public.set_discord_member_availability(%L, %L, %L, %L, 0, null, %L, null)', c_guild, c_channel, c_ann, '{}', 'UTC'), 'Unknown roster player%');

  /* ---------- a linked guest on the site ---------- */
  perform pg_temp.sign_in(v_ann);
  set local role authenticated;
  if (select app_role from public.open_planner_session()) is distinct from 'member' or public.current_guest_id() is distinct from v_ann_id then raise exception 'Ann should be signed in as a guest'; end if;
  if not exists (select 1 from public.gym_team_templates where id = v_gym_team) or not exists (select 1 from public.gym_roster_members where member_slug = 'zq-member') then raise exception 'Guests see what members see'; end if;
  perform pg_temp.refused('select public.read_guest_snapshot()', 'Guest access required');

  -- Their roster and builds, nobody else's.
  perform public.save_member_roster_pairs(v_ann_id, jsonb_build_array(jsonb_build_object('pair_id', v_pairs[1], 'raw_value', '4|1|5|0|1|0', 'is_ex', true)));
  perform pg_temp.refused(format('select public.save_member_roster_pairs((select id from public.gym_roster_members where member_slug = %L), %L)', 'zq-member', '[{"pair_id":"x"}]'), 'Not allowed%');
  -- A whole import (Roster > Import) replaces it, into the same guest entry.
  perform public.import_member_roster(v_slug, 'Ann', '{}', jsonb_build_array(jsonb_build_object('pair_id', v_pairs[1], 'sync_level', 5, 'is_ex', true, 'raw_value', '4|1|5|0|1|0'), jsonb_build_object('pair_id', v_pairs[2], 'sync_level', 3, 'is_ex', true, 'raw_value', '2|1|5|0|1|0')), '[]');
  if (select count(*) from public.member_current_roster where member_id = v_ann_id) <> 2 or not (select is_guest from public.gym_roster_members where id = v_ann_id) then raise exception 'The guest''s import did not arrive'; end if;
  perform pg_temp.refused('select public.import_member_roster(''zq-member'', ''Zq Member'', ''{}'', ''[]'', ''[]'')', 'You may only import your linked roster');
  insert into public.gym_member_builds (gym_id, member_id, pair_id, name) values (v_gym, v_ann_id, v_pairs[1], 'Ann''s');
  perform pg_temp.refused(format('insert into public.gym_member_builds (gym_id, member_id, pair_id, name) select gym_id, id, %L, %L from public.gym_roster_members where member_slug = %L', v_pairs[1], 'x', 'zq-member'), '%');
  perform pg_temp.refused(format('insert into public.gym_member_builds (gym_id, member_id, pair_id, name) values (%L, null, %L, %L)', v_gym, v_pairs[1], 'x'), '%');

  -- Teams: tagged by the database, whatever was sent.
  insert into public.gym_team_templates (id, gym_id, name, type, types, purpose, slots, estimates, guest_id) values (v_team, v_gym, 'Ann''s team', 'Fire', array['Fire'], 'attack', v_slots, '{"3":{"center":1,"side":1}}', v_ann_id);
  insert into public.gym_team_templates (id, gym_id, name, type, types, purpose, slots, estimates) values (v_team, v_gym, 'Ann''s better team', 'Fire', array['Fire'], 'attack', v_slots, '{"3":{"center":1,"side":1}}')
    on conflict (id) do update set name = excluded.name, estimates = excluded.estimates;
  if not exists (select 1 from public.gym_team_templates where id = v_team and name = 'Ann''s better team' and guest_id = v_ann_id and guest_name = 'Ann' and estimates = '{}') then raise exception 'Unexpected guest team'; end if;
  perform pg_temp.untouched(format('update public.gym_team_templates set name = %L where id = %L', 'x', v_gym_team));
  perform pg_temp.untouched(format('delete from public.gym_team_templates where id = %L', v_gym_team));

  -- Rotations: their own lines, for one leader.
  insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, name, reference, data_version)
    values (v_challenge, 2, 3, v_pairs, 2, 'Zq First', jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe), 'test') returning id into v_first;
  insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, name, reference, data_version)
    values (v_challenge, 2, 3, v_pairs, 2, 'Zq Second', jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe || jsonb_build_object('line', 'saved:' || v_first)), 'test') returning id into v_second;
  if (select count(*) from public.gym_battle_simulations where id in (v_first, v_second) and guest_id = v_ann_id and guest_name = 'Ann') <> 2 then raise exception 'Guest rotations should be tagged'; end if;
  perform pg_temp.refused(format('insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, reference, data_version) values (%L, 1, 1, %L, 3, %L, %L)', v_challenge, v_pairs,
    jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe || jsonb_build_object('line', 'saved:' || v_gym_sim)), 'x'), 'Guests can only change their own%');
  perform pg_temp.refused(format('insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, reference, data_version) values (%L, 1, 1, %L, 3, %L, %L)', v_challenge, v_pairs,
    jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe || '{"line":"shared:zs"}'), 'x'), 'Guests can only change their own%');
  perform pg_temp.refused(format('insert into public.gym_battle_simulations (circuit, pair_ids, tickets, reference, data_version) values (1, %L, 3, %L, %L)', v_pairs, jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe), 'x'), 'Guests save rotations for one leader%');
  perform pg_temp.untouched(format('delete from public.gym_battle_simulations where id = %L', v_gym_sim));

  -- What stays the gym's.
  perform pg_temp.refused(format('select public.add_battle_comment(%L, 1, 1, %L, %L)', v_challenge, 'Ann', 'hi'), 'Guests can''t write here');
  perform pg_temp.refused(format('insert into public.gym_rotation_folders (name) values (%L)', 'x'), '%row-level security%');
  perform pg_temp.refused(format('insert into public.gym_rotation_folder_entries (folder_id, rotation) values (%L, %L)', gen_random_uuid(), 'x'), '%');
  reset role;

  -- Another guest doesn't touch Ann's.
  perform pg_temp.sign_in(v_bob);
  set local role authenticated;
  perform public.open_planner_session();
  v_bob_id := public.current_guest_id();
  perform pg_temp.untouched(format('update public.gym_team_templates set name = %L where id = %L', 'x', v_team));
  perform pg_temp.untouched(format('delete from public.gym_battle_simulations where id = %L', v_first));
  insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots, guest_id) values (v_gym, 'As Ann', 'Fire', array['Fire'], 'attack', v_slots, v_ann_id);
  if (select guest_id from public.gym_team_templates where name = 'As Ann') is distinct from v_bob_id then raise exception 'Bob made a team as Ann'; end if;
  perform pg_temp.refused(format('insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, reference, data_version) values (%L, 2, 3, %L, 2, %L, %L)', v_challenge, v_pairs,
    jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe || jsonb_build_object('line', 'saved:' || v_first)), 'x'), 'Guests can only change their own%');
  reset role;

  -- An admin's edits keep the tag; their own work has none. What an admin made of a guest's rotation is still the guest's to delete.
  perform pg_temp.sign_in(v_admin);
  set local role authenticated;
  if public.current_guest_id() is not null then raise exception 'An admin isn''t a guest'; end if;
  update public.gym_team_templates set name = 'Admin''s edit' where id = v_team;
  if (select guest_name from public.gym_team_templates where id = v_team) is distinct from 'Ann' then raise exception 'An edit lost the guest tag'; end if;
  insert into public.gym_battle_simulations (challenge_id, leader_slot, circuit, pair_ids, tickets, name, reference, data_version)
    values (v_challenge, 2, 3, v_pairs, 2, 'Zq Third', jsonb_build_object('schemaVersion', 2, 'gvgplanner', c_recipe || jsonb_build_object('line', 'saved:' || v_first)), 'test'),
      (v_challenge, 2, 3, v_pairs, 2, 'Zq Fourth', '{"schemaVersion":2}', 'test');
  if (select guest_id from public.gym_battle_simulations where name = 'Zq Third') is distinct from v_ann_id then raise exception 'A new version lost the guest tag'; end if;
  if (select guest_name from public.gym_battle_simulations where name = 'Zq Fourth') is not null then raise exception 'An admin''s rotation got a guest tag'; end if;
  reset role;

  /* ---------- the shared guest login: reads, without names ---------- */
  -- One transaction gives every version the same time.
  update public.gym_battle_simulations set created_at = now() - interval '1 hour' where id in (v_first, v_second);
  perform pg_temp.sign_in(v_shared);
  set local role authenticated;
  v_seen := public.read_guest_snapshot();
  if v_seen::text ~ 'ZqSECRET|\mAnn\M|Zq Member|\mBob\M' then raise exception 'A name or note leaked into the snapshot'; end if;
  v_seen := public.read_guest_rotations(v_challenge);
  if v_seen::text ~ 'ZqSECRET|Zq |Ann''s|"Ann' then raise exception 'A name or note leaked'; end if;
  if not v_seen @> jsonb_build_array(jsonb_build_object('id', v_gym_sim)) or not v_seen @> jsonb_build_array(jsonb_build_object('id', v_shared_sim, 'name', 'Zs chain')) then raise exception 'Guests should see the gym''s rotations'; end if;
  if not v_seen @> jsonb_build_array(jsonb_build_object('id', v_gym_sim, 'gvgplanner', jsonb_build_object('next', jsonb_build_array(jsonb_build_object('tickets', 2, 'steps', jsonb_build_array(jsonb_build_object('label', 'Move')))))))
    or jsonb_array_length(jsonb_path_query_array(v_seen, '$[*].gvgplanner.next')) <> 1 then raise exception 'Guests should see the later attacks of a chain, and no others'; end if;
  if v_seen @> jsonb_build_array(jsonb_build_object('id', v_first)) then raise exception 'Only the newest version should be listed'; end if;
  perform pg_temp.refused(format('insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots) values (%L, %L, %L, %L, %L, %L)', v_gym, 'x', 'Fire', '{Fire}', 'attack', v_slots), '%');
  perform pg_temp.refused(format('insert into public.gym_battle_simulations (gym_id, challenge_id, leader_slot, circuit, pair_ids, tickets, reference, data_version) values (%L, %L, 1, 1, %L, 1, %L, %L)', v_gym, v_challenge, v_pairs, '{"schemaVersion":2}', 'x'), '%');
  reset role;

  /* ---------- deleting, unlinking ---------- */
  perform pg_temp.sign_in(v_ann);
  set local role authenticated;
  delete from public.gym_battle_simulations where name = 'Zq Third' or id in (v_first, v_second);
  if exists (select 1 from public.gym_battle_simulations where name = 'Zq Third' or id in (v_first, v_second)) then raise exception 'Not every version was deleted'; end if;
  reset role;
  perform public.link_discord_battle_member(c_guild, c_channel, c_officer, '{}', 0, c_ann, null);
  set local role authenticated;
  if exists (select 1 from public.open_planner_session()) then raise exception 'Unlinking should end access'; end if;
  if exists (select 1 from public.gym_team_templates) or exists (select 1 from public.gym_roster_members) then raise exception 'An unlinked guest still reads'; end if;
  perform pg_temp.refused(format('insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots) values (%L, %L, %L, %L, %L, %L)', v_gym, 'x', 'Fire', '{Fire}', 'attack', v_slots), '%');
  reset role;
  if not exists (select 1 from public.gym_team_templates where id = v_team and guest_id = v_ann_id) then raise exception 'Unlinking should keep what they made'; end if;
  -- Linked again, they get their own back. Removed from the roster, the tag stays.
  perform public.link_discord_battle_guest(c_guild, c_channel, c_officer, '{}', 0, c_ann, 'Annie');
  if (select display_name from public.gym_roster_members where id = v_ann_id) <> 'Annie' then raise exception 'Expected the same entry back'; end if;
  delete from public.gym_roster_members where id = v_ann_id;
  if not exists (select 1 from public.gym_team_templates where id = v_team and guest_id is null and guest_name = 'Ann') then raise exception 'The tag should stay'; end if;
  raise notice 'guest edits: all checks passed';
end $$;
rollback;

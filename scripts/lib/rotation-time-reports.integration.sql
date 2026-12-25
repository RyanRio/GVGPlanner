-- Run against local Supabase. Fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/rotation-time-reports.integration.sql
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_member uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_sim uuid;
  v_guild text := '99999999999999001';
  v_channel text := '99999999999999002';
  v_player text := '99999999999999003';
  v_stranger text := '99999999999999004';
  r public.gym_rotation_time_reports;
begin
  insert into auth.users (id) values (v_member), (v_admin), (v_outsider);
  insert into public.profiles (id, display_name, app_role) values (v_member, 'Zt Member', 'member'), (v_admin, 'Zt Admin', 'admin'), (v_outsider, 'Zt Outsider', 'member');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_member, 'member'), (v_gym, v_admin, 'admin');
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values (v_gym, 'zt-player', 'Zt Player');
  insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, enabled) values (v_guild, v_gym, v_admin, array[v_channel], true);
  insert into public.gym_discord_member_links (guild_id, discord_user_id, member_slug, linked_by) values (v_guild, v_player, 'zt-player', v_player);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  insert into public.gym_battle_simulations (circuit, pair_ids, tickets, name, reference, data_version) values (4, array['a','b','c'], 1, 'Zt first run',
    '{"schemaVersion": 2, "app": "BattlePlanner", "builds": [], "turns": [], "gvgplanner": {"shared": {"chain": "Zt conga", "run": "only", "leaderType": "any", "attackType": "Grass", "note": ""},
      "steps": [{"kind": "hp", "percent": 50}, {"kind": "action", "label": "Meteor Quick Attack", "actorId": "7", "actionId": "8"}]}}', 'test') returning id into v_sim;

  -- The bot reports a move, and the whole rotation for someone who isn't linked.
  perform set_config('request.jwt.claim.sub', '', true);
  set local role service_role;
  if public.report_discord_rotation_time(v_guild, v_channel, v_player, '{}', 0, v_sim, 1, 15, ' slow ', 'Discord name') <> 'Meteor Quick Attack' then raise exception 'Wrong move'; end if;
  if public.report_discord_rotation_time(v_guild, v_channel, v_stranger, '{}', 0, v_sim, null, null, null, 'Discord name') is not null then raise exception 'The whole rotation has no move'; end if;
  begin
    perform public.report_discord_rotation_time(v_guild, v_channel, v_player, '{}', 0, v_sim, 0, 15, '', 'x');
    raise exception 'A step that is no move was accepted';
  exception when raise_exception then if sqlerrm <> 'This move is not in the rotation' then raise; end if;
  end;
  begin
    perform public.report_discord_rotation_time(v_guild, v_guild, v_player, '{}', 0, v_sim, 1, 15, '', 'x');
    raise exception 'Another channel was accepted';
  exception when raise_exception then if sqlerrm <> 'Use an approved reporting channel' then raise; end if;
  end;
  reset role;
  select * into strict r from public.gym_rotation_time_reports where simulation_id = v_sim and move_name is not null;
  if (r.rotation_name, r.move_name, r.actor_id, r.action_id, r.seconds, r.note, r.reported_by) is distinct from ('Zt conga', 'Meteor Quick Attack', '7', '8', 15, 'slow', 'Zt Player') then raise exception 'Wrong report: %', r; end if;
  if (select reported_by from public.gym_rotation_time_reports where simulation_id = v_sim and move_name is null) <> 'Discord name' then raise exception 'Wrong name'; end if;

  -- Members read, only admins delete, outsiders see nothing, and nobody writes past the bot.
  perform set_config('request.jwt.claim.sub', v_member::text, true);
  set local role authenticated;
  if (select count(*) from public.gym_rotation_time_reports where simulation_id = v_sim) <> 2 then raise exception 'Member cannot read reports'; end if;
  delete from public.gym_rotation_time_reports where simulation_id = v_sim;
  if found then raise exception 'Member deleted a report'; end if;
  begin
    perform public.report_discord_rotation_time(v_guild, v_channel, v_player, '{}', 0, v_sim, 1, 15, '', 'x');
    raise exception 'A member called the bot''s function';
  exception when insufficient_privilege then null;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', v_outsider::text, true);
  set local role authenticated;
  if exists (select 1 from public.gym_rotation_time_reports) then raise exception 'Outsider can read reports'; end if;
  reset role;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  delete from public.gym_rotation_time_reports where id = r.id;
  if not found then raise exception 'Admin could not delete a report'; end if;
  reset role;
  -- A report outlives its rotation.
  delete from public.gym_battle_simulations where id = v_sim;
  if not exists (select 1 from public.gym_rotation_time_reports where rotation_name = 'Zt conga' and simulation_id is null) then raise exception 'The report went with its rotation'; end if;
  raise notice 'rotation time reports: all checks passed';
end $$;
rollback;

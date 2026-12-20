-- Run against local Supabase. Fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/gauntlet-clears.integration.sql
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_admin uuid;
  v_linked uuid := gen_random_uuid();
  v_guest uuid := gen_random_uuid();
  v_me uuid;
  v_mate uuid;
  v_pair text;
  v_import uuid;
  v_count int;
  v_guild constant text := '999999999999999971';
  v_discord_user constant text := '999999999999999972';
begin
  select profile_id into strict v_admin from public.gym_members where gym_id = v_gym and role = 'admin' limit 1;
  select id into strict v_pair from public.sync_pairs order by id limit 1;
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values (v_gym, 'zc-me', 'Zc Me') returning id into v_me;
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values (v_gym, 'zc-mate', 'Zc Mate') returning id into v_mate;
  insert into public.roster_imports (gym_id, member_id, imported_by, raw_payload) values (v_gym, v_me, v_admin, '{}') returning id into v_import;
  insert into auth.users (id) values (v_linked), (v_guest);
  insert into auth.identities (provider_id, user_id, identity_data, provider)
    values (v_discord_user, v_linked, jsonb_build_object('sub', v_discord_user), 'discord');
  insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
    values (v_guild, v_gym, v_admin, array['999999999999999973'], '{}', true);
  insert into public.gym_discord_member_links (guild_id, discord_user_id, member_slug, linked_by) values (v_guild, v_discord_user, 'zc-me', 'fixture');
  insert into public.profiles (id, display_name, app_role) values (v_linked, 'Zc Me', 'member'), (v_guest, 'Guest', 'guest');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_guest, 'member');

  perform set_config('request.jwt.claim.sub', v_linked::text, true);
  set local role authenticated;
  insert into public.gym_gauntlet_clears (member_id, lg_key, boss, team) values (v_me, 'LG-TEST', 'Entei', jsonb_build_array(jsonb_build_object('pairId', v_pair)));
  begin
    insert into public.gym_gauntlet_clears (member_id, lg_key, boss, team) values (v_me, 'LG-TEST', 'Entei', '[]');
    raise exception 'An empty team was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.gym_gauntlet_clears (member_id, lg_key, boss, team) values (v_me, 'LG-TEST', 'Entei', '[1,2,3,4]');
    raise exception 'A four-pair team was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.gym_gauntlet_clears (member_id, lg_key, boss, team) values (v_mate, 'LG-TEST', 'Entei', '[{}]');
    raise exception 'Member wrote a clear for someone else';
  exception when insufficient_privilege then null;
  end;

  -- Roster edit: own pair only, valid value only.
  perform public.update_member_roster_pair(v_me, v_pair, '9|0|0|000|1|3', 9, false);
  if (select metadata->>'raw_value' from public.member_current_roster where member_id = v_me and pair_id = v_pair) <> '9|0|0|000|1|3' then raise exception 'Roster pair not saved'; end if;
  perform public.update_member_roster_pair(v_me, v_pair, '4|0|0|000|0|0', 5, true);
  select count(*) into v_count from public.member_current_roster where member_id = v_me;
  if v_count <> 1 then raise exception 'Roster edit duplicated the pair'; end if;
  begin
    perform public.update_member_roster_pair(v_mate, v_pair, '0|0|0|000|0|0', 1, false);
    raise exception 'Member edited a mate''s roster';
  exception when others then if sqlerrm not like 'Not allowed%' then raise; end if;
  end;
  begin
    perform public.update_member_roster_pair(v_me, v_pair, 'garbage', 1, false);
    raise exception 'Invalid roster value accepted';
  exception when others then if sqlerrm not like 'Invalid%' then raise; end if;
  end;

  reset role;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  select count(*) into v_count from public.gym_gauntlet_clears where lg_key = 'LG-TEST';
  if v_count <> 1 then raise exception 'Gym cannot read the clear (saw %)', v_count; end if;
  reset role;
  perform set_config('request.jwt.claim.sub', v_guest::text, true);
  set local role authenticated;
  if exists (select 1 from public.gym_gauntlet_clears) then raise exception 'Guest can read clears'; end if;
  reset role;
end $$;
rollback;

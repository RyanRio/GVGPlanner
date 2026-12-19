-- Run against local Supabase. Fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/gauntlet-marks.integration.sql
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
  v_pair2 text;
  v_count int;
  v_guild constant text := '999999999999999961';
  v_discord_user constant text := '999999999999999962';
begin
  select profile_id into strict v_admin from public.gym_members where gym_id = v_gym and role = 'admin' limit 1;
  select id into strict v_pair from public.sync_pairs order by id limit 1;
  select id into strict v_pair2 from public.sync_pairs order by id offset 1 limit 1;
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values (v_gym, 'zg-me', 'Zg Me') returning id into v_me;
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values (v_gym, 'zg-mate', 'Zg Mate') returning id into v_mate;
  insert into auth.users (id) values (v_linked), (v_guest);
  insert into auth.identities (provider_id, user_id, identity_data, provider)
    values (v_discord_user, v_linked, jsonb_build_object('sub', v_discord_user), 'discord');
  insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
    values (v_guild, v_gym, v_admin, array['999999999999999963'], '{}', true);
  insert into public.gym_discord_member_links (guild_id, discord_user_id, member_slug, linked_by) values (v_guild, v_discord_user, 'zg-me', 'fixture');
  insert into public.profiles (id, display_name, app_role) values (v_linked, 'Zg Me', 'member'), (v_guest, 'Guest', 'guest');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_guest, 'member');

  -- Admin marks a pair for a gym-mate.
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  insert into public.gym_gauntlet_marks (member_id, lg_key, pair_id, mark, boss) values (v_mate, 'LG-TEST', v_pair, 'used', 'Entei');
  begin
    insert into public.gym_gauntlet_marks (member_id, lg_key, pair_id, mark) values (v_mate, 'LG-TEST', v_pair2, 'used');
    raise exception 'A used mark without a boss was accepted';
  exception when check_violation then null;
  end;

  -- Linked member: writes their own, reads the gym's, cannot touch a mate's.
  reset role;
  perform set_config('request.jwt.claim.sub', v_linked::text, true);
  set local role authenticated;
  insert into public.gym_gauntlet_marks (member_id, lg_key, pair_id, mark, boss) values (v_me, 'LG-TEST', v_pair, 'used', 'Cresselia');
  insert into public.gym_gauntlet_marks (member_id, lg_key, pair_id, mark) values (v_me, 'LG-TEST', v_pair2, 'reserved');
  begin
    insert into public.gym_gauntlet_marks (member_id, lg_key, pair_id, mark, boss) values (v_me, 'LG-TEST', v_pair, 'used', 'Entei');
    raise exception 'A second mark for the same pair was accepted';
  exception when unique_violation then null;
  end;
  select count(*) into v_count from public.gym_gauntlet_marks where lg_key = 'LG-TEST';
  if v_count <> 3 then raise exception 'Member cannot read the gym marks (saw %)', v_count; end if;
  begin
    insert into public.gym_gauntlet_marks (member_id, lg_key, pair_id, mark) values (v_mate, 'LG-TEST', v_pair2, 'reserved');
    raise exception 'Member wrote a mark for someone else';
  exception when insufficient_privilege then null;
  end;
  update public.gym_gauntlet_marks set mark = 'reserved', boss = null where member_id = v_mate;
  if (select mark from public.gym_gauntlet_marks where member_id = v_mate) <> 'used' then raise exception 'Member changed a mate''s mark'; end if;
  delete from public.gym_gauntlet_marks where member_id = v_mate;
  if not exists (select 1 from public.gym_gauntlet_marks where member_id = v_mate) then raise exception 'Member deleted a mate''s mark'; end if;
  update public.gym_gauntlet_marks set mark = 'used', boss = 'Tornadus' where member_id = v_me and pair_id = v_pair2;
  delete from public.gym_gauntlet_marks where member_id = v_me and pair_id = v_pair;
  if (select updated_by from public.gym_gauntlet_marks where member_id = v_me and pair_id = v_pair2) <> v_linked then raise exception 'updated_by not recorded'; end if;

  -- Guest: sees nothing.
  reset role;
  perform set_config('request.jwt.claim.sub', v_guest::text, true);
  set local role authenticated;
  if exists (select 1 from public.gym_gauntlet_marks) then raise exception 'Guest can read marks'; end if;
  reset role;
end $$;
rollback;

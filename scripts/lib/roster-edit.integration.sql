-- Run against local Supabase. Fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/roster-edit.integration.sql
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_admin uuid;
  v_linked uuid := gen_random_uuid();
  v_me uuid;
  v_mate uuid;
  v_pairs text[];
  v_bad jsonb;
  v_guild constant text := '999999999999999961';
  v_discord_user constant text := '999999999999999962';
begin
  select profile_id into strict v_admin from public.gym_members where gym_id = v_gym and role = 'admin' limit 1;
  select array_agg(id) into v_pairs from (select id from public.sync_pairs order by id limit 3) p;
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values (v_gym, 'zr-me', 'Zr Me') returning id into v_me;
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values (v_gym, 'zr-mate', 'Zr Mate') returning id into v_mate;
  insert into auth.users (id) values (v_linked);
  insert into auth.identities (provider_id, user_id, identity_data, provider)
    values (v_discord_user, v_linked, jsonb_build_object('sub', v_discord_user), 'discord');
  insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
    values (v_guild, v_gym, v_admin, array['999999999999999963'], '{}', true);
  insert into public.gym_discord_member_links (guild_id, discord_user_id, member_slug, linked_by) values (v_guild, v_discord_user, 'zr-me', 'fixture');
  insert into public.profiles (id, display_name, app_role) values (v_linked, 'Zr Me', 'member');

  -- A member without any import can start a roster; hex favourites are allowed.
  perform set_config('request.jwt.claim.sub', v_linked::text, true);
  set local role authenticated;
  perform public.save_member_roster_pairs(v_me, jsonb_build_array(
    jsonb_build_object('pair_id', v_pairs[1], 'raw_value', '9|1|0|0A1|1|5', 'is_ex', true),
    jsonb_build_object('pair_id', v_pairs[2], 'raw_value', '1|0|0|000|0|0', 'is_ex', false)));
  if not exists (select 1 from public.member_current_roster where member_id = v_me and pair_id = v_pairs[1]
    and sync_level = 5 and is_ex and metadata->>'raw_value' = '9|1|0|0A1|1|5') then raise exception 'Pair not saved'; end if;

  -- Change one, remove one, add one; unlisted pairs stay.
  perform public.save_member_roster_pairs(v_me, jsonb_build_array(
    jsonb_build_object('pair_id', v_pairs[2], 'raw_value', null),
    jsonb_build_object('pair_id', v_pairs[3], 'raw_value', '2|0|0|000|0|0', 'is_ex', false)));
  if (select array_agg(pair_id order by pair_id) from public.member_current_roster where member_id = v_me)
    is distinct from (select array_agg(p order by p) from unnest(array[v_pairs[1], v_pairs[3]]) p) then raise exception 'Wrong pairs after edit'; end if;
  if (select count(*) from public.roster_imports where member_id = v_me) <> 1 then raise exception 'Edits must not add imports'; end if;

  -- The Gauntlet's single-pair edit still works.
  perform public.update_member_roster_pair(v_me, v_pairs[3], '3|0|0|00F|0|2', 4, false);
  if (select sync_level from public.member_current_roster where member_id = v_me and pair_id = v_pairs[3]) <> 4 then raise exception 'Single edit not saved'; end if;

  begin
    perform public.save_member_roster_pairs(v_mate, jsonb_build_array(jsonb_build_object('pair_id', v_pairs[1], 'raw_value', '0|0|0|000|0|0')));
    raise exception 'Member edited a mate''s roster';
  exception when others then if sqlerrm not like 'Not allowed%' then raise; end if;
  end;
  foreach v_bad in array array[
    '[]'::jsonb, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('pair_id', v_pairs[1], 'raw_value', '10|0|0|000|0|0')),
    jsonb_build_array(jsonb_build_object('pair_id', v_pairs[1], 'raw_value', '0|0|0|000|0|6')),
    jsonb_build_array(jsonb_build_object('pair_id', 'nope|1', 'raw_value', '0|0|0|000|0|0')),
    jsonb_build_array(jsonb_build_object('raw_value', '0|0|0|000|0|0')),
    jsonb_build_array(jsonb_build_object('pair_id', v_pairs[1], 'raw_value', null), jsonb_build_object('pair_id', v_pairs[1], 'raw_value', '0|0|0|000|0|0'))
  ] loop
    begin
      perform public.save_member_roster_pairs(v_me, v_bad);
      raise exception 'Accepted bad changes: %', v_bad;
    exception when others then if sqlerrm like 'Accepted%' then raise; end if;
    end;
  end loop;
  if (select count(*) from public.member_current_roster where member_id = v_me) <> 2 then raise exception 'A rejected save changed the roster'; end if;

  reset role;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.save_member_roster_pairs(v_mate, jsonb_build_array(jsonb_build_object('pair_id', v_pairs[1], 'raw_value', '0|0|0|000|0|0')));
  reset role;
  if has_function_privilege('anon', 'public.save_member_roster_pairs(uuid, jsonb)', 'execute') then raise exception 'anon can edit rosters'; end if;
end $$;
rollback;

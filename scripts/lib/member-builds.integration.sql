-- Run against local Supabase. Fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/member-builds.integration.sql
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_admin uuid;
  v_linked uuid := gen_random_uuid();
  v_unlinked uuid := gen_random_uuid();
  v_guest uuid := gen_random_uuid();
  v_me uuid;
  v_mate uuid;
  v_pair text;
  v_mine uuid;
  v_mine2 uuid;
  v_mates uuid;
  v_preset uuid;
  v_count int;
  v_guild constant text := '999999999999999971';
  v_discord_user constant text := '999999999999999972';
begin
  select profile_id into strict v_admin from public.gym_members where gym_id = v_gym and role = 'admin' limit 1;
  select id into strict v_pair from public.sync_pairs order by id limit 1;
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values (v_gym, 'zb-me', 'Zb Me') returning id into v_me;
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values (v_gym, 'zb-mate', 'Zb Mate') returning id into v_mate;
  insert into auth.users (id) values (v_linked), (v_unlinked), (v_guest);
  insert into auth.identities (provider_id, user_id, identity_data, provider)
    values (v_discord_user, v_linked, jsonb_build_object('sub', v_discord_user), 'discord');
  insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
    values (v_guild, v_gym, v_admin, array['999999999999999973'], '{}', true);
  insert into public.gym_discord_member_links (guild_id, discord_user_id, member_slug, linked_by) values (v_guild, v_discord_user, 'zb-me', 'fixture');
  insert into public.profiles (id, display_name, app_role) values (v_linked, 'Zb Me', 'member'), (v_unlinked, 'Shared', 'member'), (v_guest, 'Guest', 'guest');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_unlinked, 'member'), (v_gym, v_guest, 'member');

  -- Admin: standard build and a build for a gym-mate.
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  insert into public.gym_member_builds (member_id, pair_id, name, move_level, is_ex, grid_cell_ids, is_default)
    values (null, v_pair, 'Standard 5/5', 5, false, '{1,2}', true) returning id into v_preset;
  insert into public.gym_member_builds (member_id, pair_id, name, grid_cell_ids) values (v_mate, v_pair, 'Mate grid', '{3,4}') returning id into v_mates;
  begin
    insert into public.gym_member_builds (member_id, pair_id, name, is_ex, ex_role_unlocked) values (v_mate, v_pair, 'Bad', false, true);
    raise exception 'EX role without EX was accepted';
  exception when check_violation then null;
  end;

  -- Linked member: owns their builds, reads everyone's, can copy, cannot touch others' or presets.
  reset role;
  perform set_config('request.jwt.claim.sub', v_linked::text, true);
  set local role authenticated;
  if public.current_roster_member_id() is distinct from v_me then raise exception 'Linked member does not resolve to their roster entry'; end if;
  select count(*) into v_count from public.gym_member_builds where pair_id = v_pair and member_id is not distinct from null or member_id = v_mate;
  if v_count < 2 then raise exception 'Member cannot read gym builds'; end if;
  insert into public.gym_member_builds (member_id, pair_id, name, grid_cell_ids, copied_from)
    select v_me, pair_id, 'Copied', grid_cell_ids, id from public.gym_member_builds where id = v_mates returning id into v_mine;
  insert into public.gym_member_builds (member_id, pair_id, name) values (v_me, v_pair, 'Second') returning id into v_mine2;
  perform public.set_default_member_build(v_mine);
  perform public.set_default_member_build(v_mine2);
  if (select count(*) from public.gym_member_builds where member_id = v_me and is_default) <> 1
    or not (select is_default from public.gym_member_builds where id = v_mine2) then
    raise exception 'Default build did not move';
  end if;
  if (select created_by from public.gym_member_builds where id = v_mine) <> v_linked then raise exception 'created_by not recorded'; end if;
  update public.gym_member_builds set name = 'Hijack' where id in (v_mates, v_preset);
  if found then raise exception 'Member edited another member''s build or a standard build'; end if;
  delete from public.gym_member_builds where id = v_mates;
  if found then raise exception 'Member deleted another member''s build'; end if;
  begin
    insert into public.gym_member_builds (member_id, pair_id, name) values (v_mate, v_pair, 'For mate');
    raise exception 'Member wrote a build for someone else';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.gym_member_builds (member_id, pair_id, name) values (null, v_pair, 'Preset');
    raise exception 'Member wrote a standard build';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.set_default_member_build(v_mates);
    raise exception 'Member changed another member''s default';
  exception when raise_exception then
    if sqlerrm <> 'Not allowed to change this build' then raise; end if;
  end;

  -- Shared (unlinked) member login: reads, never writes.
  reset role;
  perform set_config('request.jwt.claim.sub', v_unlinked::text, true);
  set local role authenticated;
  if not exists (select 1 from public.gym_member_builds where id = v_mine) then raise exception 'Shared login cannot read builds'; end if;
  begin
    insert into public.gym_member_builds (member_id, pair_id, name) values (v_me, v_pair, 'Shared write');
    raise exception 'Unlinked login wrote a build';
  exception when insufficient_privilege then null;
  end;

  -- Guest: nothing.
  reset role;
  perform set_config('request.jwt.claim.sub', v_guest::text, true);
  set local role authenticated;
  if exists (select 1 from public.gym_member_builds) then raise exception 'Guest can read builds'; end if;
  reset role;
  raise notice 'member builds: all checks passed';
end $$;
rollback;

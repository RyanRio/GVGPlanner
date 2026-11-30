-- Run against local Supabase. Fixtures and role changes roll back.
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_bot_admin uuid;
  v_challenge uuid;
  v_user uuid := gen_random_uuid();
  v_guild constant text := '999999999999999981';
  v_discord_user constant text := '999999999999999982';
  v_officer constant text := '999999999999999983';
  v_channel constant text := '999999999999999984';
begin
  select profile_id into strict v_bot_admin from public.gym_members
    where gym_id = v_gym and role = 'admin' limit 1;
  select id into strict v_challenge from public.gym_challenges where gym_id = v_gym limit 1;
  insert into auth.users (id) values (v_user);
  insert into auth.identities (provider_id, user_id, identity_data, provider)
    values (v_discord_user, v_user, jsonb_build_object('sub', v_discord_user), 'discord');
  insert into public.gym_roster_members (gym_id, member_slug, display_name)
    values (v_gym, 'discord-web-access-fixture', 'Linked player');
  insert into public.gym_discord_integrations
    (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
    values (v_guild, v_gym, v_bot_admin, array[v_channel], array[v_officer], true);

  perform set_config('request.jwt.claim.sub', v_user::text, true);
  set local role authenticated;
  if exists (select 1 from public.open_planner_session())
    or exists (select 1 from public.gym_challenges)
    or public.can_join_gvg_topic('gvg:' || v_challenge) then
    raise exception 'Unlinked account received gym access';
  end if;

  set local role service_role;
  perform public.link_discord_battle_member(v_guild, v_channel, v_officer, '{}', 0,
    v_discord_user, 'discord-web-access-fixture');
  set local role authenticated;
  if not exists (select 1 from public.open_planner_session()
      where id = v_user and app_role = 'member' and display_name = 'Linked player') then
    raise exception 'Linked account did not provision as a member';
  end if;
  if not exists (select 1 from public.gym_challenges where id = v_challenge)
    or not public.can_join_gvg_topic('gvg:' || v_challenge) then
    raise exception 'Linked member cannot read the battle board';
  end if;
  perform public.add_battle_comment(v_challenge, 1, 1, 'Linked player', 'Test comment');
  perform public.import_member_roster('discord-web-access-fixture', 'Linked player', '{}', '[]');
  begin
    perform public.import_member_roster('another-player', 'Another player', '{}', '[]');
    raise exception 'Linked member could import someone else''s roster';
  exception when raise_exception then
    if sqlerrm <> 'You may only import your linked roster' then raise; end if;
  end;
  begin
    update public.profiles set app_role = 'admin' where id = v_user;
    raise exception 'Member could elevate their profile role';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.save_battle_plan(v_challenge, 0, '{}'::jsonb);
    raise exception 'Member could save the plan';
  exception when raise_exception then
    if sqlerrm <> 'Admin role required' then raise; end if;
  end;

  set local role service_role;
  update public.profiles set app_role = 'admin' where id = v_user;
  set local role authenticated;
  if not exists (select 1 from public.open_planner_session() where id = v_user and app_role = 'admin')
    or public.current_profile_role() is distinct from 'admin' then
    raise exception 'Explicit admin role was not retained at sign-in';
  end if;

  set local role service_role;
  perform public.link_discord_battle_member(v_guild, v_channel, v_officer, '{}', 0, v_discord_user, null);
  set local role authenticated;
  if exists (select 1 from public.open_planner_session())
    or exists (select 1 from public.gym_challenges)
    or public.can_join_gvg_topic('gvg:' || v_challenge)
    or public.current_profile_role() is not null then
    raise exception 'Unlink left access on an existing session';
  end if;
  reset role;
end
$$;
rollback;

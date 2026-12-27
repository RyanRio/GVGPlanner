-- Run against local Supabase. Fixtures and role changes roll back.
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_admin uuid;
  v_challenge uuid;
  v_guest uuid := gen_random_uuid();
  v_member uuid := gen_random_uuid();
  v_pair text;
  v_table text;
  v_count bigint;
  v_snapshot jsonb;
  v_text text;
  v_names text[];
begin
  select profile_id into strict v_admin from public.gym_members where gym_id = v_gym and role = 'admin' limit 1;
  select id into strict v_challenge from public.gym_challenges where gym_id = v_gym and is_current;
  select id into strict v_pair from public.sync_pairs order by id limit 1;

  insert into auth.users (id) values (v_guest), (v_member);
  insert into public.profiles (id, display_name, app_role) values (v_guest, 'Guest', 'guest'), (v_member, 'Zz Member', 'member');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_guest, 'member'), (v_gym, v_member, 'member');

  -- Zq/Zx names can't occur in game data, so any hit below is a leak.
  insert into public.gym_roster_members (gym_id, member_slug, display_name) values
    (v_gym, 'zqalpha', 'Zqalpha'), (v_gym, 'zqbravo', 'Zqbravo'), (v_gym, 'zxsolo', 'Zxsolo'),
    (v_gym, 'zv', 'Zv'), (v_gym, 'zvlonger', 'Zvlonger');
  insert into public.gym_battle_comments (challenge_id, leader_slot, circuit, author_profile, author_name, body)
    values (v_challenge, 1, 1, v_admin, 'Zqalpha', 'ZqSECRET comment');
  -- Released: private-plans.integration.sql tests what a private one shows.
  update public.gym_challenges set notes = 'ZqSECRET challenge note', guests_see_plan = true where id = v_challenge;
  insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots, notes)
    values (v_gym, 'Zqalpha ZqSECRET team', 'Fire', array['Fire'], 'attack',
      jsonb_build_array(jsonb_build_object('pairId', v_pair, 'alternates', '[]'::jsonb)), 'ZqSECRET team note');
  insert into public.gym_member_builds (gym_id, member_id, pair_id, name, notes)
    select v_gym, m.id, v_pair, 'ZqSECRET build', 'ZqSECRET' from public.gym_roster_members m where m.gym_id = v_gym and m.member_slug = 'zqalpha'
    union all select v_gym, null, v_pair, 'ZqSECRET gym build', 'ZqSECRET';
  insert into public.gym_battle_plans (challenge_id) values (v_challenge) on conflict do nothing;
  update public.gym_battle_plans set
    presets = jsonb_build_array(jsonb_build_object('id', 'zqalpha-preset', 'name', 'ZqSECRET preset', 'leaderSlot', 1, 'rule', '', 'attempts', '[]'::jsonb)),
    strategy = jsonb_build_object('notes', 'ZqSECRET strategy', 'dayOneMemberIds', jsonb_build_array('zqalpha'),
      'allocations', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'leaderSlot', 1, 'memberId', 'zqbravo',
        'role', 'attack', 'ticketBudget', null, 'conditional', false, 'pairIds', '[]'::jsonb, 'notes', 'ZqSECRET allocation')),
      'opening', jsonb_build_array(jsonb_build_object('id', 'zqalpha-step', 'name', 'ZqSECRET step', 'notes', 'ZqSECRET',
        'circuits', '[1]'::jsonb, 'leaderSlots', '[]'::jsonb, 'day', 1, 'ticketsPerClear', null, 'othersHelp', true,
        'crew', jsonb_build_array(jsonb_build_object('memberId', 'zxsolo', 'teamIds', '["zqalpha"]'::jsonb)))))
    where challenge_id = v_challenge;
  insert into public.gym_battle_plan_cells (challenge_id, leader_slot, circuit, overridden, notes, attempts)
    values (v_challenge, 8, 15, true, 'ZqSECRET cell', jsonb_build_array(jsonb_build_object('id', 'zqalpha-attempt',
      'memberId', 'zqalpha', 'purpose', 'attack', 'tickets', 3, 'day', 1, 'team', jsonb_build_array(v_pair, 'ZqSECRET'),
      'notes', 'ZqSECRET attempt', 'extra', 'ZqSECRET')))
    on conflict (challenge_id, leader_slot, circuit) do update set notes = excluded.notes, attempts = excluded.attempts;

  perform set_config('request.jwt.claim.sub', v_guest::text, true);
  set local role authenticated;

  if not exists (select 1 from public.open_planner_session() where id = v_guest and app_role = 'guest') then
    raise exception 'Guest did not get a session';
  end if;

  if exists (select 1 from jsonb_array_elements(public.read_guest_snapshot()->'members') m,
      jsonb_array_elements(m->'member_current_roster') r where r ? 'sync_pairs') then
    raise exception 'Roster entries repeat pair details';
  end if;

  -- Every readable table is empty for a guest, apart from game data and their own profile.
  for v_table in
    select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
      and c.relname not in ('sync_pairs', 'profiles') and has_table_privilege('authenticated', c.oid, 'select')
  loop
    execute format('select count(*) from public.%I', v_table) into v_count;
    if v_count <> 0 then raise exception 'Guest can read % rows from %', v_count, v_table; end if;
  end loop;
  if (select count(*) from public.profiles) <> 1 then raise exception 'Guest can read other profiles'; end if;
  if not exists (select 1 from public.sync_pairs) then raise exception 'Guest cannot read the pair catalog'; end if;
  if public.can_join_gvg_topic('gvg:' || v_challenge) then raise exception 'Guest can join live presence'; end if;
  update public.profiles set display_name = 'Renamed' where id = v_guest;
  if found then raise exception 'Guest could edit the shared profile'; end if;

  begin
    perform public.add_battle_comment(v_challenge, 1, 1, 'Guest', 'hello');
    raise exception 'Guest could comment';
  exception when raise_exception then
    if sqlerrm = 'Guest could comment' then raise; end if;
  end;
  begin
    perform public.import_member_roster('zqalpha', 'Overwritten', '{}', '[]');
    raise exception 'Guest could import a roster';
  exception when raise_exception then
    if sqlerrm = 'Guest could import a roster' then raise; end if;
  end;
  begin
    perform public.delete_roster_member('zqalpha');
    raise exception 'Guest could delete a member';
  exception when raise_exception then
    if sqlerrm = 'Guest could delete a member' then raise; end if;
  end;

  v_snapshot := public.read_guest_snapshot();
  v_text := v_snapshot::text;
  if v_text ilike '%zqsecret%' then raise exception 'Free text leaked'; end if;
  if (select count(*) from jsonb_array_elements(v_snapshot->'builds') b where b->>'pair_id' = v_pair and b->>'name' = 'Gym build')
    <> (select count(*) from jsonb_array_elements(v_snapshot->'builds') b where b->>'pair_id' = v_pair) or jsonb_array_length(v_snapshot->'builds') = 0 then
    raise exception 'Guests should get the gym''s builds only'; end if;
  select array_agg(m->>'display_name') into v_names from jsonb_array_elements(v_snapshot->'members') m;
  if not v_names @> array['Gym Member Zqa', 'Gym Member Zqb', 'Gym Member Zx', 'Gym Member Z', 'Gym Member Zvl'] then
    raise exception 'Unexpected aliases: %', v_names;
  end if;
  if v_text ~* 'zqalpha|zqbravo|zxsolo|zvlonger' then raise exception 'Member name leaked'; end if;
  if v_snapshot#>>'{workspace,plan,strategy,allocations,0,memberId}' <> 'Gym Member Zqb'
    or v_snapshot#>>'{workspace,plan,strategy,opening,0,crew,0,memberId}' <> 'Gym Member Zx' then
    raise exception 'Plan member ids were not aliased';
  end if;

  reset role;
  perform set_config('request.jwt.claim.sub', v_member::text, true);
  set local role authenticated;
  begin
    perform public.read_guest_snapshot();
    raise exception 'Non-guest read the guest snapshot';
  exception when raise_exception then
    if sqlerrm <> 'Guest access required' then raise; end if;
  end;

  -- An admin can look at the site as a guest, with the same names hidden.
  reset role;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  if public.read_guest_snapshot()::text ~* 'zqsecret|zqalpha|zqbravo|zxsolo|zvlonger' then raise exception 'The guest view of an admin shows names or notes'; end if;
  if not exists (select 1 from public.gym_challenges) then raise exception 'Admin lost gym access'; end if;
end $$;
rollback;

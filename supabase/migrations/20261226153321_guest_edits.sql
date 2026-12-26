-- Guests who sign in with Discord. An officer links them with the bot (/gvg link with guest: True), which gives them a roster entry of
-- their own marked is_guest. With it, everything that belongs to a player works for them: roster, builds and gear. They also make teams
-- and rotations, which carry their name as a guest tag. They read what members read, but aren't players of the gym: plans, reports,
-- schedules and member lists leave them out, and they change nothing that belongs to the gym or to others.
-- The shared guest login (app_role guest) stays read-only. It can now see rotations.

alter table public.gym_roster_members add column is_guest boolean not null default false;
-- guest_id: whose it is. guest_name: the tag, which stays when the guest is removed.
alter table public.gym_team_templates add column guest_id uuid references public.gym_roster_members(id) on delete set null, add column guest_name text;
alter table public.gym_battle_simulations add column guest_id uuid references public.gym_roster_members(id) on delete set null, add column guest_name text;

-- The roster entry of a signed-in guest; null for everyone else.
create function public.current_guest_id()
returns uuid
language sql stable security definer set search_path = '' as $$
  select m.id from public.gym_roster_members m where m.id = public.current_roster_member_id() and m.is_guest
$$;
revoke all on function public.current_guest_id() from public, anon;
grant execute on function public.current_guest_id() to authenticated;

/* ---------- linking ---------- */
-- The same Discord user always gets the same entry back, with what they made. Unlinking (link_discord_battle_member) ends their access.
create function public.link_discord_battle_guest(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint, p_user_id text, p_name text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  context jsonb := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  v_gym uuid := (context->>'gymId')::uuid;
  v_name text := btrim(left(btrim(regexp_replace(coalesce(p_name, ''), '[[:space:][:cntrl:]]+', ' ', 'g')), 40));
  v_slug text := 'guest-' || left(md5(v_gym::text || ':' || p_user_id), 12);
begin
  if not (context->>'officer')::boolean then raise exception 'Only gym officers can link Discord identities'; end if;
  if p_user_id is null or p_user_id !~ '^[0-9]{17,20}$' then raise exception 'Discord user required'; end if;
  if v_name = '' then raise exception 'The guest needs a name'; end if;
  if exists (
    select 1 from public.gym_discord_member_links l join public.gym_roster_members m on m.gym_id = v_gym and m.member_slug = l.member_slug
    where l.guild_id = p_guild_id and l.discord_user_id = p_user_id and not m.is_guest
  ) then raise exception 'This user is linked to a gym member. Unlink them first.'; end if;
  insert into public.gym_roster_members as m (gym_id, member_slug, display_name, is_guest) values (v_gym, v_slug, v_name, true)
    on conflict (gym_id, member_slug) do update set display_name = excluded.display_name, is_active = true;
  insert into public.gym_discord_member_links (guild_id, discord_user_id, member_slug, linked_by) values (p_guild_id, p_user_id, v_slug, p_actor_id)
    on conflict (guild_id, discord_user_id) do update set member_slug = excluded.member_slug, linked_by = p_actor_id, updated_at = now();
  return v_name;
end $$;
revoke all on function public.link_discord_battle_guest(text, text, text, text[], bigint, text, text) from public, anon, authenticated;
grant execute on function public.link_discord_battle_guest(text, text, text, text[], bigint, text, text) to service_role;

/* ---------- teams ---------- */
create policy "guests insert their teams" on public.gym_team_templates for insert to authenticated
  with check (gym_id = public.current_gym_id() and guest_id = public.current_guest_id());
create policy "guests update their teams" on public.gym_team_templates for update to authenticated
  using (gym_id = public.current_gym_id() and guest_id = public.current_guest_id())
  with check (gym_id = public.current_gym_id() and guest_id = public.current_guest_id());
create policy "guests delete their teams" on public.gym_team_templates for delete to authenticated
  using (gym_id = public.current_gym_id() and guest_id = public.current_guest_id());

-- Whose a team is follows from who made it, never from what was sent. Damage estimates are the gym's to enter.
create function public.set_team_guest() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_guest uuid := public.current_guest_id();
begin
  if tg_op = 'UPDATE' then
    -- Removing a guest from the roster clears guest_id.
    new.guest_name := old.guest_name;
    new.guest_id := (select m.id from public.gym_roster_members m where m.id = old.guest_id);
    if v_guest is not null then new.estimates := old.estimates; end if;
    return new;
  end if;
  new.guest_id := v_guest;
  new.guest_name := (select m.display_name from public.gym_roster_members m where m.id = v_guest);
  if v_guest is not null then new.estimates := '{}'; end if;
  return new;
end $$;
revoke all on function public.set_team_guest() from public, anon, authenticated;
create trigger gym_team_templates_guest before insert or update on public.gym_team_templates
  for each row execute function public.set_team_guest();

/* ---------- rotations ---------- */
-- A rotation's line, as lineOf in shared/rotation-versions.mjs has it.
create function public.rotation_line(p_id uuid, p_reference jsonb)
returns text
language sql immutable set search_path = '' as $$
  select coalesce(p_reference->'gvgplanner'->>'line', 'saved:' || p_id)
$$;
revoke all on function public.rotation_line(uuid, jsonb) from public, anon, authenticated;

-- Guests save rotations of their own and new versions of those. A new version keeps the guest's tag, whoever saves it.
create function public.set_rotation_guest() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_guest uuid := public.current_guest_id();
  v_line text := new.reference->'gvgplanner'->>'line';
begin
  new.guest_id := null; new.guest_name := null;
  if v_guest is not null then
    if new.challenge_id is null or new.reference->'gvgplanner' ? 'shared' then raise exception 'Guests save rotations for one leader. Save a copy instead.'; end if;
    if v_line is not null and (
      not exists (select 1 from public.gym_battle_simulations s where s.gym_id = new.gym_id and s.guest_id = v_guest and public.rotation_line(s.id, s.reference) = v_line)
      or exists (select 1 from public.gym_battle_simulations s where s.gym_id = new.gym_id and s.guest_id is distinct from v_guest and public.rotation_line(s.id, s.reference) = v_line)) then
      raise exception 'Guests can only change their own rotations. Save a copy instead.'; end if;
    new.guest_id := v_guest;
    new.guest_name := (select m.display_name from public.gym_roster_members m where m.id = v_guest);
  elsif v_line is not null then
    select s.guest_id, s.guest_name into new.guest_id, new.guest_name from public.gym_battle_simulations s
      where s.gym_id = new.gym_id and s.guest_name is not null and public.rotation_line(s.id, s.reference) = v_line limit 1;
  end if;
  return new;
end $$;
revoke all on function public.set_rotation_guest() from public, anon, authenticated;
create trigger gym_battle_simulations_guest before insert on public.gym_battle_simulations
  for each row execute function public.set_rotation_guest();

-- Theirs also when an admin saved the version.
create policy "guests delete their simulations" on public.gym_battle_simulations for delete to authenticated
  using (gym_id = public.current_gym_id() and guest_id = public.current_guest_id());

/* ---------- what stays the gym's ---------- */
do $$
declare v_table text; v_command text;
begin
  foreach v_table in array array['gym_clear_records', 'gym_player_videos', 'gym_rotation_folders', 'gym_rotation_folder_entries'] loop
    foreach v_command in array array['insert', 'update', 'delete'] loop
      execute format('create policy %I on public.%I as restrictive for %s to authenticated %s', 'guests do not ' || v_command, v_table, v_command,
        case v_command when 'insert' then 'with check' else 'using' end || ' ((select public.current_guest_id()) is null)');
    end loop;
  end loop;
end $$;

create or replace function public.assert_battle_member(p_challenge uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_gym uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.current_guest_id() is not null then raise exception 'Guests can''t write here'; end if;
  select c.gym_id into v_gym from public.gym_challenges c
    where c.id = p_challenge and c.gym_id = public.current_gym_id();
  if v_gym is null then raise exception 'Challenge not found for your gym'; end if;
  return v_gym;
end
$$;

-- As they were, without guests: a guest can't be planned, report a run or have a schedule, and the bot lists them apart from the players.
CREATE OR REPLACE FUNCTION public.validate_battle_attempts(p_attempts jsonb, p_gym uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare a jsonb;
begin
  if jsonb_typeof(p_attempts) is distinct from 'array' or jsonb_array_length(p_attempts) > 30 then raise exception 'A rotation must contain at most 30 attempts'; end if;
  for a in select value from jsonb_array_elements(p_attempts) loop
    if not coalesce(jsonb_typeof(a) = 'object' and a ?& array['id','memberId','purpose','tickets','day','team','notes']
      and jsonb_typeof(a->'memberId') = 'string' and a->>'purpose' in ('setup','attack')
      and jsonb_typeof(a->'tickets') = 'number' and (a->>'tickets')::integer between 1 and 3
      and (a->'day' = 'null'::jsonb or (jsonb_typeof(a->'day') = 'number' and (a->>'day')::integer between 1 and 7))
      and jsonb_typeof(a->'team') = 'array' and jsonb_typeof(a->'notes') = 'string', false) then raise exception 'Invalid rotation attempt'; end if;
    perform (a->>'id')::uuid;
    if a->>'id' is null then raise exception 'Attempt ID required'; end if;
    if a->>'memberId' <> '' and not exists(select 1 from public.gym_roster_members m where m.gym_id = p_gym and m.member_slug = a->>'memberId' and not m.is_guest) then raise exception 'Player not in current gym'; end if;
    if jsonb_array_length(a->'team') > 3 or
      (select count(*) <> count(distinct value) from jsonb_array_elements(a->'team')) or
      exists(select 1 from jsonb_array_elements(a->'team') p where jsonb_typeof(p) <> 'string' or not exists(select 1 from public.sync_pairs s where s.id = p #>> '{}')) then raise exception 'Invalid team: choose up to three distinct catalog pairs'; end if;
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.discord_schedule_target(context jsonb, p_member_slug text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare target text := coalesce(nullif(p_member_slug, ''), context->>'memberId');
begin
  if target is null then raise exception 'Link your Discord account to a roster player first (an officer can use /gvg link)'; end if;
  if target is distinct from context->>'memberId' and not coalesce((context->>'officer')::boolean, false) then
    raise exception 'Only gym officers can change another player''s availability';
  end if;
  if not exists (select 1 from public.gym_roster_members where gym_id = (context->>'gymId')::uuid and member_slug = target and not is_guest) then
    raise exception 'Unknown roster player %', target;
  end if;
  return target;
end $function$;

CREATE OR REPLACE FUNCTION public.require_discord_context(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare integration public.gym_discord_integrations; member text; officer boolean;
begin
  select * into integration from public.gym_discord_integrations where guild_id = p_guild_id and enabled;
  if integration.guild_id is null then raise exception 'Discord guild is not enabled'; end if;
  if p_channel_id is null or p_channel_id !~ '^[0-9]{17,20}$'
    or (not integration.allow_all_channels and not coalesce(p_channel_id = any(integration.channel_ids),false)) then
    raise exception 'Use an approved reporting channel';
  end if;
  if p_actor_id is null or p_actor_id !~ '^[0-9]{17,20}$' then raise exception 'Discord actor required'; end if;
  officer := coalesce(p_actor_id = any(integration.officer_user_ids) or p_role_ids && integration.officer_role_ids
    or (integration.allow_manage_guild and (p_permissions & 40) <> 0),false);
  select member_slug into member from public.gym_discord_member_links where guild_id = p_guild_id and discord_user_id = p_actor_id;
  if not exists(select 1 from public.profiles where id = integration.reporting_profile_id and app_role = 'admin') then raise exception 'Reporting profile must be an admin'; end if;
  return jsonb_build_object('gymId',integration.gym_id,'reportingProfileId',integration.reporting_profile_id,'memberId',member,'officer',officer,
    'guest',exists(select 1 from public.gym_roster_members m where m.gym_id = integration.gym_id and m.member_slug = member and m.is_guest));
end $function$;

CREATE OR REPLACE FUNCTION public.read_discord_battle_context(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare context jsonb; challenge uuid; gym uuid;
begin
  context := public.require_discord_context(p_guild_id,p_channel_id,p_actor_id,p_role_ids,p_permissions);
  gym := (context->>'gymId')::uuid;
  select id into challenge from public.gym_challenges where gym_id = gym and is_current;
  return jsonb_build_object('actor',context,'challenge',
    (select jsonb_build_object('id',c.id,'name',c.name,'notes',c.notes,
      'leaders',(select jsonb_agg(jsonb_build_object('slot',slot_number,'name',leader_name,'weakness',weakness_type) order by slot_number) from public.gym_challenge_leaders where challenge_id = c.id),
      'roundStats',(select coalesce(jsonb_agg(jsonb_build_object('roundNumber',round_number,'points',points,'middleHp',middle_hp,'sideHp',side_hp) order by round_number),'[]') from public.gym_challenge_round_stats where challenge_id = c.id),
      'circuitCount',(select circuit_count from public.gym_battle_plans where challenge_id = c.id),
      'schedule',coalesce(c.datamine->'schedule','[]'::jsonb),
      'datamine',case when c.datamine is null then null else jsonb_build_object('tiers',c.datamine->'tiers') end,
      'modifiers',(select jsonb_build_array(modifier_1,modifier_2,modifier_3) from public.gym_challenge_modifiers where challenge_id = c.id),
      'pairLabels',(select coalesce(jsonb_object_agg(s.id,
          case when (select count(*) from public.sync_pairs x where x.display_label = s.display_label) < 2 then s.display_label
               when (select count(*) from public.sync_pairs x where x.display_label = s.display_label and x.type = s.type) = 1 and s.type <> '' then s.display_label || ' (' || s.type || ')'
               else s.display_label || ' (' || coalesce(nullif(s.type,'') || ', ','') || s.id || ')' end),'{}')
        from public.sync_pairs s
        where s.id in (select jsonb_array_elements_text(a->'team') from public.gym_battle_plan_cells pc cross join lateral jsonb_array_elements(pc.attempts) a where pc.challenge_id = c.id)),
      'teamNames',(select coalesce(jsonb_agg(distinct t.name),'[]') from public.gym_team_templates t where t.gym_id = gym))
     from public.gym_challenges c where c.id = challenge),
    'workspace',case when challenge is null then null else public.read_battle_workspace(challenge) end,
    'members',(select coalesce(jsonb_agg(jsonb_build_object('id',member_slug,'name',display_name,'active',is_active) order by display_name),'[]') from public.gym_roster_members where gym_id = gym and not is_guest),
    'guests',(select coalesce(jsonb_agg(jsonb_build_object('id',m.member_slug,'name',m.display_name,'userId',l.discord_user_id) order by m.display_name),'[]')
      from public.gym_roster_members m left join public.gym_discord_member_links l on l.guild_id = p_guild_id and l.member_slug = m.member_slug
      where m.gym_id = gym and m.is_guest),
    'links',(select coalesce(jsonb_agg(jsonb_build_object('userId',discord_user_id,'memberId',member_slug)),'[]') from public.gym_discord_member_links l where guild_id = p_guild_id
      and not exists (select 1 from public.gym_roster_members m where m.gym_id = gym and m.member_slug = l.member_slug and m.is_guest)),
    'availability',(select coalesce(jsonb_agg(jsonb_build_object('memberId',member_slug,'timezone',timezone,'note',note)),'[]') from public.gym_member_availability where gym_id = gym),
    'scheduleEntries',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'memberId',member_slug,'kind',kind,'days',days,
        'startDate',start_date,'endDate',end_date,'startTime',to_char(start_time,'HH24:MI'),'endTime',to_char(end_time,'HH24:MI'),
        'startAt',start_at,'endAt',end_at,'note',note,'source',source) order by member_slug, created_at),'[]')
      from public.gym_member_schedule_entries
      where gym_id = gym and (end_at is null or end_at > now()) and (end_date is null or end_date >= current_date - 2)));
end $function$;

CREATE OR REPLACE FUNCTION public.read_discord_activity_context(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint, p_member_slug text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare context jsonb; v_gym uuid; v_slug text; v_member public.gym_roster_members;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  v_gym := (context->>'gymId')::uuid;
  v_slug := coalesce(nullif(p_member_slug, ''), context->>'memberId');
  if v_slug is not null then
    select * into v_member from public.gym_roster_members where gym_id = v_gym and member_slug = v_slug;
    if v_member.id is null then raise exception 'Unknown roster player %', v_slug; end if;
  end if;
  return jsonb_build_object(
    'actor', jsonb_build_object('memberId', context->>'memberId', 'officer', coalesce((context->>'officer')::boolean, false)),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', member_slug, 'name', display_name, 'active', is_active) order by display_name), '[]')
      from public.gym_roster_members where gym_id = v_gym and (not is_guest or member_slug = v_slug)),
    'member', v_slug,
    'builds', case when v_member.id is null then '[]'::jsonb else
      (select coalesce(jsonb_agg(public.discord_member_build_json(b) order by b.updated_at desc), '[]') from public.gym_member_builds b
        where b.gym_id = v_gym and b.member_id = v_member.id) end,
    'roster', case when v_member.id is null then '[]'::jsonb else
      (select coalesce(jsonb_agg(jsonb_build_object('pairId', r.pair_id, 'label', p.display_label, 'syncLevel', r.sync_level, 'isEx', r.is_ex,
          'rawValue', coalesce(r.metadata->>'raw_value', '')) order by p.display_label), '[]')
        from public.member_current_roster r join public.sync_pairs p on p.id = r.pair_id where r.member_id = v_member.id) end,
    'labels', (select coalesce(jsonb_object_agg(p.id, p.display_label), '{}') from public.sync_pairs p
      where p.id in (select pair_id from public.gym_member_builds where gym_id = v_gym and member_id = v_member.id)));
end $function$;

/* ---------- the shared guest login ---------- */
-- The gym that login, or an admin viewing the site as it, looks at; null for everyone else.
create function public.guest_gym_id()
returns uuid
language sql stable security definer set search_path = '' as $$
  select case
    when public.is_guest() then (
      select m.gym_id from public.gym_members m where m.profile_id = auth.uid() order by m.joined_at, m.gym_id limit 1)
    when auth.uid() is not null and public.current_profile_role() = 'admin' then public.current_gym_id()
  end
$$;
revoke all on function public.guest_gym_id() from public, anon, authenticated;

-- As 20261210000100 made it, and now with team gear and the gym's builds, and without guests.
create or replace function public.read_guest_snapshot()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_gym uuid := public.guest_gym_id();
  v_challenge public.gym_challenges;
  v_aliases jsonb;
  v_pairs jsonb;
begin
  if v_gym is null then raise exception 'Guest access required'; end if;

  select coalesce(jsonb_object_agg(a.member_slug, a.alias), '{}'::jsonb) into v_aliases
    from public.guest_member_aliases(v_gym) a;
  select coalesce(jsonb_object_agg(c.id, jsonb_build_object(
      'id', c.id, 'display_label', c.display_label, 'trainer_name', c.trainer_name, 'trainer_alt', c.trainer_alt,
      'pokemon_name', c.pokemon_name, 'pokemon_form', c.pokemon_form, 'role_category', c.role_category,
      'role_label', c.role_label, 'ex_role_category', c.ex_role_category, 'ex_role_label', c.ex_role_label,
      'type', c.type, 'region', c.region, 'acquisition', c.acquisition, 'premium_category', c.premium_category
    )), '{}'::jsonb) into v_pairs
    from public.sync_pairs c;
  select * into v_challenge from public.gym_challenges c
    where c.gym_id = v_gym and c.is_current order by c.updated_at desc limit 1;

  return jsonb_build_object(
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', v_aliases->>m.member_slug,
        'member_slug', v_aliases->>m.member_slug,
        'display_name', v_aliases->>m.member_slug,
        'member_current_roster', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'pair_id', r.pair_id, 'sync_level', r.sync_level, 'is_ex', r.is_ex,
            -- The build string (move level, EX role); anything that isn't one is dropped.
            'raw_value', case when r.metadata->>'raw_value' ~ '^[0-9A-F|]{1,60}$' then r.metadata->>'raw_value' end
          )), '[]'::jsonb)
          from public.member_current_roster r where r.member_id = m.id)
      ) order by v_aliases->>m.member_slug), '[]'::jsonb)
      from public.gym_roster_members m where m.gym_id = v_gym and m.is_active and not m.is_guest),

    'challenge', case when v_challenge.id is null then null else jsonb_build_object(
      'id', v_challenge.id, 'name', v_challenge.name, 'notes', '', 'is_current', true,
      'created_at', v_challenge.created_at, 'updated_at', v_challenge.updated_at,
      'datamine', v_challenge.datamine - 'source',
      'gym_challenge_leaders', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', l.id, 'slot_number', l.slot_number, 'leader_name', l.leader_name, 'boss_type', l.boss_type,
          'weakness_type', l.weakness_type, 'battle_1_effect', l.battle_1_effect,
          'battle_2_effect', l.battle_2_effect, 'battle_3_effect', l.battle_3_effect,
          'catalog_selection', l.catalog_selection,
          'gym_challenge_leader_pairs', (
            select coalesce(jsonb_agg(jsonb_build_object('damage_category', p.damage_category, 'sync_pairs', v_pairs->p.pair_id)), '[]'::jsonb)
            from public.gym_challenge_leader_pairs p where p.leader_id = l.id),
          'gym_challenge_leader_setup_pairs', (
            select coalesce(jsonb_agg(jsonb_build_object('sync_pairs', v_pairs->p.pair_id)), '[]'::jsonb)
            from public.gym_challenge_leader_setup_pairs p where p.leader_id = l.id)
        )), '[]'::jsonb)
        from public.gym_challenge_leaders l where l.challenge_id = v_challenge.id),
      'gym_challenge_modifiers', (
        select jsonb_build_object('modifier_1', x.modifier_1, 'modifier_2', x.modifier_2, 'modifier_3', x.modifier_3)
        from public.gym_challenge_modifiers x where x.challenge_id = v_challenge.id),
      'gym_challenge_setup_pairs', (
        select coalesce(jsonb_agg(jsonb_build_object('setup_category', p.setup_category, 'sync_pairs', v_pairs->p.pair_id)), '[]'::jsonb)
        from public.gym_challenge_setup_pairs p where p.challenge_id = v_challenge.id),
      'gym_challenge_setup_duty_members', (
        select coalesce(jsonb_agg(jsonb_build_object('member_slug', v_aliases->>d.member_slug)), '[]'::jsonb)
        from public.gym_challenge_setup_duty_members d where d.challenge_id = v_challenge.id),
      'gym_challenge_round_stats', (
        select coalesce(jsonb_agg(to_jsonb(s) - 'challenge_id'), '[]'::jsonb)
        from public.gym_challenge_round_stats s where s.challenge_id = v_challenge.id),
      'gym_challenge_manual_assignments', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'leader_slot_number', a.leader_slot_number,
          'primary_member_slug', v_aliases->>a.primary_member_slug,
          'secondary_member_slug', v_aliases->>a.secondary_member_slug)), '[]'::jsonb)
        from public.gym_challenge_manual_assignments a where a.challenge_id = v_challenge.id)
    ) end,

    'typePairs', (
      select coalesce(jsonb_agg(jsonb_build_object('useful_type', t.useful_type, 'pair_id', t.pair_id,
        'damage_category', t.damage_category, 'notes', '', 'extra_roles', t.extra_roles)
        order by t.useful_type, t.pair_id), '[]'::jsonb)
      from public.gym_type_pair_catalog t where t.gym_id = v_gym),

    -- Team names are free text, so they are rebuilt from the Pokemon in each team.
    'templates', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'type', t.type, 'types', t.types, 'challenge_id', t.challenge_id,
        'leader_slot', t.leader_slot, 'purpose', t.purpose,
        'name', coalesce((
          select string_agg(c.pokemon_name, ' / ' order by e.n)
          from jsonb_array_elements(t.slots) with ordinality e(s, n)
          join public.sync_pairs c on c.id = e.s->>'pairId'), 'Team'),
        'slots', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'pairId', e.s->>'pairId', 'alternates', public.guest_pairs(e.s->'alternates')) order by e.n), '[]'::jsonb)
          from jsonb_array_elements(t.slots) with ordinality e(s, n)
          join public.sync_pairs c on c.id = e.s->>'pairId'),
        'estimates', t.estimates, 'default_gear', t.default_gear, 'notes', '', 'updated_at', t.updated_at
      ) order by t.type, t.id), '[]'::jsonb)
      from public.gym_team_templates t where t.gym_id = v_gym),

    -- The gym's own builds, which rotations are worked out with. Players' builds stay private.
    'builds', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'member_id', null, 'pair_id', b.pair_id, 'name', 'Gym build', 'is_default', b.is_default, 'move_level', b.move_level,
        'is_ex', b.is_ex, 'ex_role_unlocked', b.ex_role_unlocked, 'superawakening', b.superawakening, 'potential', b.potential,
        'level', b.level, 'lucky_skill_id', b.lucky_skill_id, 'grid_cell_ids', b.grid_cell_ids, 'grid_link', '', 'gear', b.gear,
        'notes', '', 'copied_from', null, 'updated_at', b.updated_at, 'gym_roster_members', null) order by b.updated_at desc), '[]'::jsonb)
      from public.gym_member_builds b where b.gym_id = v_gym and b.member_id is null),

    'workspace', jsonb_build_object(
      'plan', (
        select jsonb_build_object(
          'version', p.version, 'start_at', p.start_at, 'circuit_count', p.circuit_count,
          'presets', (
            select coalesce(jsonb_agg(jsonb_build_object(
              'id', public.guest_id(x->>'id'), 'name', 'Preset ' || n, 'leaderSlot', x->'leaderSlot',
              'rule', x->>'rule', 'attempts', public.guest_attempts(x->'attempts', v_aliases)) order by n), '[]'::jsonb)
            from jsonb_array_elements(p.presets) with ordinality e(x, n)),
          'strategy', case when p.strategy ? 'allocations' then jsonb_build_object(
            'notes', '',
            'goalCircuit', p.strategy->'goalCircuit',
            'dayOneMemberIds', (
              select coalesce(jsonb_agg(v_aliases->>m), '[]'::jsonb)
              from jsonb_array_elements_text(p.strategy->'dayOneMemberIds') m where v_aliases ? m),
            'allocations', (
              select coalesce(jsonb_agg(jsonb_build_object(
                'id', public.guest_id(x->>'id'), 'leaderSlot', x->'leaderSlot',
                'memberId', coalesce(v_aliases->>(x->>'memberId'), ''), 'role', x->>'role',
                'ticketBudget', x->'ticketBudget', 'conditional', x->'conditional',
                'pairIds', public.guest_pairs(x->'pairIds'), 'notes', '')), '[]'::jsonb)
              from jsonb_array_elements(p.strategy->'allocations') x),
            'opening', (
              select coalesce(jsonb_agg(jsonb_build_object(
                'id', public.guest_id(x->>'id'), 'name', '', 'notes', '',
                'circuits', x->'circuits', 'leaderSlots', x->'leaderSlots', 'day', x->'day',
                'ticketsPerClear', x->'ticketsPerClear', 'othersHelp', x->'othersHelp',
                'crew', (
                  select coalesce(jsonb_agg(jsonb_build_object(
                    'memberId', coalesce(v_aliases->>(c->>'memberId'), ''),
                    'teamIds', (
                      select coalesce(jsonb_agg(t.id), '[]'::jsonb)
                      from jsonb_array_elements_text(c->'teamIds') i
                      join public.gym_team_templates t on t.id::text = i and t.gym_id = v_gym))), '[]'::jsonb)
                  from jsonb_array_elements(x->'crew') c)
              ) order by n), '[]'::jsonb)
              from jsonb_array_elements(coalesce(p.strategy->'opening', '[]'::jsonb)) with ordinality e(x, n))
          ) end)
        from public.gym_battle_plans p where p.challenge_id = v_challenge.id),
      'cells', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'leader_slot', c.leader_slot, 'circuit', c.circuit, 'overridden', c.overridden, 'notes', '',
          'attempts', public.guest_attempts(c.attempts, v_aliases))), '[]'::jsonb)
        from public.gym_battle_plan_cells c where c.challenge_id = v_challenge.id),
      'reports', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', r.id, 'revision', r.revision, 'attempt_id', public.guest_id(r.attempt_id::text),
          'leader_slot', r.leader_slot, 'circuit', r.circuit,
          'member_slug', coalesce(v_aliases->>r.member_slug, ''), 'purpose', r.purpose, 'tickets', r.tickets,
          'event_day', r.event_day, 'team', public.guest_pairs(r.team), 'status', r.status,
          'cleared', r.cleared, 'notes', '', 'updated_at', r.updated_at,
          'hp', jsonb_build_object('center', r.hp->'center', 'left', r.hp->'left', 'right', r.hp->'right')
        ) order by r.updated_at), '[]'::jsonb)
        from public.gym_battle_reports r where r.challenge_id = v_challenge.id)),

    'runScores', (
      select coalesce(jsonb_agg(jsonb_build_object('report_id', e.report_id, 'score', e.score, 'base_score', e.base_score)
        order by e.created_at), '[]'::jsonb)
      from public.gym_battle_run_evidence e where e.challenge_id = v_challenge.id and e.score is not null)
  );
end
$$;
revoke all on function public.read_guest_snapshot() from public, anon;
grant execute on function public.read_guest_snapshot() to authenticated;

-- The newest version of each rotation for a Gym Battle and of those for every one. Notes are blank, and one that belongs to a single
-- Gym Battle gets a generic name. The recorded battle isn't included: its steps are enough to play it again.
create function public.read_guest_rotations(p_challenge_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_gym uuid := public.guest_gym_id();
begin
  if v_gym is null then raise exception 'Guest access required'; end if;
  return (
    with saved as (
      select s.*, public.rotation_line(s.id, s.reference) as line, s.reference->'gvgplanner' as recipe
      from public.gym_battle_simulations s
      where s.gym_id = v_gym and (s.challenge_id is null or s.challenge_id = p_challenge_id) and jsonb_typeof(s.reference->'gvgplanner'->'steps') = 'array'
    ), newest as (
      select distinct on (line) * from saved order by line, created_at desc
    ), named as (
      select n.*, coalesce(n.recipe->'shared', (
        select o.recipe->'shared' from saved o where o.line = n.line and o.recipe ? 'shared' order by o.created_at desc limit 1)) as shared
      from newest n
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', n.id, 'challenge_id', n.challenge_id, 'leader_slot', n.leader_slot, 'circuit', n.circuit, 'team_template_id', n.team_template_id,
      'member_id', null, 'pair_ids', n.pair_ids, 'tickets', n.tickets, 'per_enemy', n.per_enemy, 'total_max', n.total_max,
      'battleplanner_commit', n.battleplanner_commit, 'data_version', n.data_version, 'created_by', '', 'created_at', n.created_at,
      'name', case when n.shared is not null then n.shared->>'chain' else coalesce((
        select string_agg(c.pokemon_name, ' / ' order by e.i) from unnest(n.pair_ids) with ordinality e(pair_id, i)
        join public.sync_pairs c on c.id = e.pair_id), 'Rotation') || ' · C' || n.circuit end,
      'gvgplanner', jsonb_strip_nulls(jsonb_build_object(
          'found', n.recipe->'found', 'rows', n.recipe->'rows',
          'line', case when n.line ~ '^(saved|shared|known):' then n.line else 'line:' || md5(n.line) end,
          'shared', case when n.shared is not null then n.shared || '{"note": ""}'::jsonb end))
        || jsonb_build_object(
          'enemySetup', n.recipe->'enemySetup', 'builds', n.recipe->'builds',
          'steps', (
            select coalesce(jsonb_agg(case when x ? 'note' then x || '{"note": ""}'::jsonb else x end order by i), '[]'::jsonb)
            from jsonb_array_elements(n.recipe->'steps') with ordinality e(x, i)))
    ) order by n.created_at desc), '[]'::jsonb)
    from named n);
end $$;
revoke all on function public.read_guest_rotations(uuid) from public, anon;
grant execute on function public.read_guest_rotations(uuid) to authenticated;

notify pgrst, 'reload schema';

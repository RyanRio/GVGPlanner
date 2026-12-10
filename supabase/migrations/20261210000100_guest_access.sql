-- Guests are provisioned email accounts with profiles.app_role = 'guest' and a gym_members row.
-- current_gym_id() is null for them, so every gym table policy, write function and realtime
-- topic denies them by default. They read the gym only through read_guest_snapshot(), which
-- aliases members and drops discussion and free text.

create function public.is_guest()
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.app_role = 'guest')
$$;
revoke all on function public.is_guest() from public, anon;
grant execute on function public.is_guest() to authenticated;

create or replace function public.current_gym_id()
returns uuid
language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is null then (
      select g.id from public.gyms g
      where current_setting('role') = 'service_role'
        or (current_setting('role') = 'none' and session_user in ('postgres', 'supabase_admin'))
      order by g.created_at, g.id limit 1
    )
    when public.is_guest() then null
    when exists (
      select 1 from auth.identities d where d.user_id = auth.uid() and d.provider = 'discord'
    ) then (select m.gym_id from public.discord_web_membership() m)
    else (
      select m.gym_id from public.gym_members m where m.profile_id = auth.uid()
      order by m.joined_at, m.gym_id limit 1
    )
  end
$$;

create or replace function public.open_planner_session()
returns table (id uuid, display_name text, app_role public.app_role)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_display_name text;
begin
  if v_user is null then return; end if;

  if public.is_guest() then
    return query
      select p.id, p.display_name, p.app_role from public.profiles p
      where p.id = v_user and exists (select 1 from public.gym_members m where m.profile_id = v_user);
    return;
  end if;

  if public.current_gym_id() is null then return; end if;

  select m.display_name into v_display_name from public.discord_web_membership() m;
  if v_display_name is not null then
    insert into public.profiles (id, display_name, app_role)
    values (v_user, v_display_name, 'member')
    on conflict on constraint profiles_pkey do nothing;
  end if;

  return query
    select p.id, p.display_name, p.app_role from public.profiles p where p.id = v_user;
end
$$;

drop policy "profiles can update self" on public.profiles;
create policy "profiles can update self" on public.profiles
  for update to authenticated using (id = auth.uid() and not public.is_guest())
  with check (id = auth.uid() and not public.is_guest());

-- Game data only.
create policy "guests can read sync pair catalog" on public.sync_pairs
  for select to authenticated using ((select public.is_guest()));

-- "Gym Member J": the shortest prefix no other member shares, never the whole name;
-- members that still collide are numbered.
create function public.guest_member_aliases(p_gym uuid)
returns table (member_slug text, alias text)
language sql stable security definer set search_path = '' as $$
  with names as (
    select m.id, m.member_slug, lower(btrim(m.display_name)) as name
    from public.gym_roster_members m where m.gym_id = p_gym
  ), prefixes as (
    select n.id, n.member_slug, btrim(left(n.name, coalesce((
      select min(k) from generate_series(1, greatest(char_length(n.name) - 1, 1)) k
      where not exists (select 1 from names o where o.id <> n.id and left(o.name, k) = left(n.name, k))
    ), greatest(char_length(n.name) - 1, 1)))) as prefix
    from names n
  )
  select p.member_slug,
    'Gym Member ' || upper(left(p.prefix, 1)) || substr(p.prefix, 2) ||
    case when count(*) over (partition by p.prefix) > 1
      then ' ' || row_number() over (partition by p.prefix order by p.id) else '' end
  from prefixes p
$$;
revoke all on function public.guest_member_aliases(uuid) from public, anon, authenticated;

-- Ids are normally UUIDs; anything else could be hand-written, so hash it.
create function public.guest_id(p_id text)
returns text
language sql immutable set search_path = '' as $$
  select case when p_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then p_id else md5(p_id) end
$$;
revoke all on function public.guest_id(text) from public, anon, authenticated;

create function public.guest_pairs(p_pairs jsonb)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(c.id order by e.n), '[]'::jsonb)
  from jsonb_array_elements_text(case when jsonb_typeof(p_pairs) = 'array' then p_pairs else '[]'::jsonb end)
    with ordinality e(pair_id, n)
  join public.sync_pairs c on c.id = e.pair_id
$$;
revoke all on function public.guest_pairs(jsonb) from public, anon, authenticated;

create function public.guest_attempts(p_attempts jsonb, p_aliases jsonb)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', public.guest_id(a->>'id'),
    'memberId', coalesce(p_aliases->>(a->>'memberId'), ''),
    'purpose', case when a->>'purpose' = 'setup' then 'setup' else 'attack' end,
    'tickets', case when jsonb_typeof(a->'tickets') = 'number' then a->'tickets' else '1'::jsonb end,
    'day', case when jsonb_typeof(a->'day') = 'number' then a->'day' end,
    'team', public.guest_pairs(a->'team'),
    'notes', ''
  ) order by n), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_attempts, '[]'::jsonb)) with ordinality e(a, n)
$$;
revoke all on function public.guest_attempts(jsonb, jsonb) from public, anon, authenticated;

-- Shaped like the rows the web app reads for members, built field by field: anything not
-- listed here (notes, names, discussion, availability, Discord ids) never reaches a guest.
create function public.read_guest_snapshot()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_gym uuid;
  v_challenge public.gym_challenges;
  v_aliases jsonb;
  v_pairs jsonb;
begin
  if public.is_guest() then
    select m.gym_id into v_gym from public.gym_members m
      where m.profile_id = auth.uid() order by m.joined_at, m.gym_id limit 1;
  end if;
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
      from public.gym_roster_members m where m.gym_id = v_gym and m.is_active),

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
        'estimates', t.estimates, 'notes', '', 'updated_at', t.updated_at
      ) order by t.type, t.id), '[]'::jsonb)
      from public.gym_team_templates t where t.gym_id = v_gym),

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

notify pgrst, 'reload schema';

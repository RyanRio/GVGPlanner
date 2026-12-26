-- Guests can make teams and rotations. The guest login is shared, so they type a name first; it is kept in guest_name and
-- shown as a tag wherever the team or rotation is. Nobody checks the name: it says who wrote something, it doesn't protect it.
-- Guests still can't query or write any gym table. They read rotations through read_guest_rotations() and write through the
-- functions below, which only ever change rows a guest made under the same name.
-- Admins may call the same functions, for the site's "View as guest" setting.

alter table public.gym_team_templates add column guest_name text check (guest_name = btrim(guest_name) and char_length(guest_name) between 1 and 30);
alter table public.gym_battle_simulations add column guest_name text check (guest_name = btrim(guest_name) and char_length(guest_name) between 1 and 30);

-- The gym a guest, or an admin viewing as one, looks at; null for everyone else.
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

create function public.clean_guest_name(p_name text)
returns text
language plpgsql immutable set search_path = '' as $$
declare v_name text := btrim(regexp_replace(coalesce(p_name, ''), '[[:space:][:cntrl:]]+', ' ', 'g'));
begin
  if char_length(v_name) not between 1 and 30 then raise exception 'Enter a name of at most 30 characters first'; end if;
  return v_name;
end $$;
revoke all on function public.clean_guest_name(text) from public, anon, authenticated;

-- A rotation's line, as lineOf in shared/rotation-versions.mjs has it.
create function public.rotation_line(p_id uuid, p_reference jsonb)
returns text
language sql immutable set search_path = '' as $$
  select coalesce(p_reference->'gvgplanner'->>'line', 'saved:' || p_id)
$$;
revoke all on function public.rotation_line(uuid, jsonb) from public, anon;
grant execute on function public.rotation_line(uuid, jsonb) to authenticated, service_role;
create index gym_battle_simulations_guest_idx on public.gym_battle_simulations (gym_id) where guest_name is not null;

-- A new version of a guest's rotation keeps the guest's name, whoever saves it.
create function public.keep_rotation_guest() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.guest_name is null then
    select s.guest_name into new.guest_name from public.gym_battle_simulations s
      where s.gym_id = new.gym_id and s.guest_name is not null
        and public.rotation_line(s.id, s.reference) = public.rotation_line(new.id, new.reference) limit 1;
  end if;
  return new;
end $$;
revoke all on function public.keep_rotation_guest() from public, anon, authenticated;
create trigger gym_battle_simulations_guest before insert on public.gym_battle_simulations
  for each row execute function public.keep_rotation_guest();

-- As 20261210000100 made it, and now with what guests wrote, team gear and the gym's builds.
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

    -- Team names are free text, so they are rebuilt from the Pokemon in each team. What guests wrote is theirs to read.
    'templates', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'type', t.type, 'types', t.types, 'challenge_id', t.challenge_id,
        'leader_slot', t.leader_slot, 'purpose', t.purpose,
        'guest_name', t.guest_name, 'default_gear', t.default_gear,
        'name', coalesce(case when t.guest_name is not null then t.name end, (
          select string_agg(c.pokemon_name, ' / ' order by e.n)
          from jsonb_array_elements(t.slots) with ordinality e(s, n)
          join public.sync_pairs c on c.id = e.s->>'pairId'), 'Team'),
        'slots', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'pairId', e.s->>'pairId', 'alternates', public.guest_pairs(e.s->'alternates')) order by e.n), '[]'::jsonb)
          from jsonb_array_elements(t.slots) with ordinality e(s, n)
          join public.sync_pairs c on c.id = e.s->>'pairId'),
        'estimates', t.estimates, 'notes', case when t.guest_name is null then '' else t.notes end, 'updated_at', t.updated_at
      ) order by t.type, t.id), '[]'::jsonb)
      from public.gym_team_templates t where t.gym_id = v_gym),

    -- The gym's own builds, which rotations are worked out with. Members' builds stay private.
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
-- Gym Battle gets a generic name, unless a guest wrote it. The recorded battle isn't included: its steps are enough to play it again.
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
      'guest_name', n.guest_name,
      'name', case when n.guest_name is not null then n.name when n.shared is not null then n.shared->>'chain' else coalesce((
        select string_agg(c.pokemon_name, ' / ' order by e.i) from unnest(n.pair_ids) with ordinality e(pair_id, i)
        join public.sync_pairs c on c.id = e.pair_id), 'Rotation') || ' · C' || n.circuit end,
      'gvgplanner', jsonb_strip_nulls(jsonb_build_object(
          'found', n.recipe->'found', 'rows', n.recipe->'rows',
          'line', case when n.line ~ '^(saved|shared|known):' then n.line else 'line:' || md5(n.line) end,
          'shared', case when n.shared is not null then n.shared || '{"note": ""}'::jsonb end))
        || jsonb_build_object(
          'enemySetup', n.recipe->'enemySetup', 'builds', n.recipe->'builds',
          'steps', case when n.guest_name is not null then n.recipe->'steps' else (
            select coalesce(jsonb_agg(case when x ? 'note' then x || '{"note": ""}'::jsonb else x end order by i), '[]'::jsonb)
            from jsonb_array_elements(n.recipe->'steps') with ordinality e(x, i)) end)
    ) order by n.created_at desc), '[]'::jsonb)
    from named n);
end $$;
revoke all on function public.read_guest_rotations(uuid) from public, anon;
grant execute on function public.read_guest_rotations(uuid) to authenticated;

-- Makes a team, or changes one made under the same name. Damage estimates stay the gym's to enter.
create function public.save_guest_team(p_guest_name text, p_team jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_gym uuid := public.guest_gym_id();
  v_guest text := public.clean_guest_name(p_guest_name);
  v_id uuid := (p_team->>'id')::uuid;
  v_old public.gym_team_templates;
  v_types text[];
  v_slots jsonb;
  v_pairs text[];
  v_challenge uuid := (p_team->>'challenge_id')::uuid;
begin
  if v_gym is null then raise exception 'Guest access required'; end if;
  if v_id is null or jsonb_typeof(p_team->'slots') is distinct from 'array' or jsonb_typeof(p_team->'types') is distinct from 'array' then
    raise exception 'Invalid team'; end if;
  if jsonb_array_length(p_team->'slots') not between 1 and 3 then raise exception 'A team has one to three pairs'; end if;
  if exists (select 1 from jsonb_array_elements(p_team->'slots') s where jsonb_typeof(s->'alternates') is distinct from 'array') then
    raise exception 'Invalid team'; end if;
  if char_length(coalesce(p_team->>'notes', '')) > 500 then raise exception 'Notes can be at most 500 characters'; end if;

  select array_agg(distinct t) into v_types from jsonb_array_elements_text(p_team->'types') t;
  v_types := coalesce(v_types, '{}');
  if not v_types <@ array['Normal','Fire','Water','Electric','Grass','Ice','Fighting','Poison','Ground','Flying','Psychic','Bug','Rock','Ghost','Dragon','Dark','Steel','Fairy'] then
    raise exception 'Unknown type'; end if;
  select array_agg(p) into v_pairs from (
    select s->>'pairId' as p from jsonb_array_elements(p_team->'slots') s
    union all select a from jsonb_array_elements(p_team->'slots') s, jsonb_array_elements_text(s->'alternates') a) x;
  if cardinality(v_pairs) > 30 or exists (select 1 from unnest(v_pairs) p where p is null or not exists (select 1 from public.sync_pairs c where c.id = p)) then
    raise exception 'Unknown sync pair'; end if;
  select jsonb_agg(jsonb_build_object('pairId', s->>'pairId', 'alternates', s->'alternates', 'minMoveLevel', 1, 'requireEx', false, 'requireExRole', false) order by i)
    into v_slots from jsonb_array_elements(p_team->'slots') with ordinality e(s, i);
  if v_challenge is not null and not exists (select 1 from public.gym_challenges c where c.id = v_challenge and c.gym_id = v_gym) then
    raise exception 'Challenge is not in this gym'; end if;

  -- One guest write at a time, so the limit below holds.
  perform pg_advisory_xact_lock(hashtext('guest-writes:' || v_gym));
  select * into v_old from public.gym_team_templates t where t.id = v_id;
  if v_old.id is not null and (v_old.gym_id <> v_gym or lower(v_old.guest_name) is distinct from lower(v_guest)) then
    raise exception 'Guests can only change teams made under their own name. Save a copy instead.'; end if;
  if v_old.id is null and (select count(*) from public.gym_team_templates t where t.gym_id = v_gym and t.guest_name is not null) >= 200 then
    raise exception 'There are already 200 guest teams. Delete some first.'; end if;

  insert into public.gym_team_templates as t (id, gym_id, guest_name, name, type, types, challenge_id, leader_slot, purpose, damage_kind, slots, notes, default_gear)
  values (v_id, v_gym, v_guest, btrim(p_team->>'name'), case when cardinality(v_types) = 1 then v_types[1] else 'Off-type' end, v_types,
    v_challenge, (p_team->>'leader_slot')::integer, p_team->>'purpose', 'mixed', v_slots, coalesce(p_team->>'notes', ''), coalesce(p_team->>'default_gear', 'moves'))
  on conflict (id) do update set name = excluded.name, type = excluded.type, types = excluded.types, challenge_id = excluded.challenge_id,
    leader_slot = excluded.leader_slot, purpose = excluded.purpose, slots = excluded.slots, notes = excluded.notes, default_gear = excluded.default_gear;
end $$;
revoke all on function public.save_guest_team(text, jsonb) from public, anon;
grant execute on function public.save_guest_team(text, jsonb) to authenticated;

create function public.delete_guest_team(p_guest_name text, p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.gym_team_templates t
    where t.id = p_id and t.gym_id = public.guest_gym_id() and lower(t.guest_name) = lower(public.clean_guest_name(p_guest_name));
  if not found then raise exception 'Guests can only delete teams made under their own name.'; end if;
end $$;
revoke all on function public.delete_guest_team(text, uuid) from public, anon;
grant execute on function public.delete_guest_team(text, uuid) to authenticated;

-- Saves a rotation for one leader of a Gym Battle: a new one, or a new version of one made under the same name. Only its steps and
-- builds are kept, not the recorded battle, and it can't become one for every Gym Battle.
create function public.save_guest_rotation(p_guest_name text, p_rotation jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_gym uuid := public.guest_gym_id();
  v_guest text := public.clean_guest_name(p_guest_name);
  v_recipe jsonb := p_rotation->'recipe';
  v_line text := p_rotation->'recipe'->>'line';
  v_pairs text[];
  v_team uuid := (p_rotation->>'team_template_id')::uuid;
  v_id uuid;
begin
  if v_gym is null then raise exception 'Guest access required'; end if;
  if jsonb_typeof(v_recipe) is distinct from 'object' or jsonb_typeof(v_recipe->'steps') is distinct from 'array'
    or jsonb_typeof(v_recipe->'builds') is distinct from 'array' or jsonb_typeof(v_recipe->'enemySetup') is distinct from 'object'
    or jsonb_typeof(p_rotation->'pair_ids') is distinct from 'array' or p_rotation->>'challenge_id' is null or p_rotation->>'leader_slot' is null then
    raise exception 'Invalid rotation'; end if;
  if jsonb_array_length(v_recipe->'steps') not between 1 and 300 or octet_length(p_rotation::text) > 300000 then
    raise exception 'This rotation is too long to save'; end if;
  select array_agg(p order by i) into v_pairs from jsonb_array_elements_text(p_rotation->'pair_ids') with ordinality e(p, i);
  if exists (select 1 from unnest(v_pairs) p where not exists (select 1 from public.sync_pairs c where c.id = p)) then raise exception 'Unknown sync pair'; end if;

  perform pg_advisory_xact_lock(hashtext('guest-writes:' || v_gym));
  if v_line is not null and (
    not exists (select 1 from public.gym_battle_simulations s where s.gym_id = v_gym and public.rotation_line(s.id, s.reference) = v_line)
    or exists (select 1 from public.gym_battle_simulations s where s.gym_id = v_gym and public.rotation_line(s.id, s.reference) = v_line
      and lower(s.guest_name) is distinct from lower(v_guest))) then
    raise exception 'Guests can only change rotations made under their own name. Save a copy instead.'; end if;
  if (select count(*) from public.gym_battle_simulations s where s.gym_id = v_gym and s.guest_name is not null) >= 500 then
    raise exception 'There are already 500 saved guest rotations. Delete some first.'; end if;

  -- A team made or deleted meanwhile isn't worth refusing the rotation for.
  if not exists (select 1 from public.gym_team_templates t where t.id = v_team and t.gym_id = v_gym) then v_team := null; end if;
  insert into public.gym_battle_simulations (gym_id, guest_name, challenge_id, leader_slot, circuit, team_template_id, pair_ids, tickets, name,
    per_enemy, total_max, battleplanner_commit, data_version, reference)
  values (v_gym, v_guest, (p_rotation->>'challenge_id')::uuid, (p_rotation->>'leader_slot')::integer, (p_rotation->>'circuit')::integer, v_team, v_pairs,
    (p_rotation->>'tickets')::integer, btrim(coalesce(p_rotation->>'name', '')), coalesce(p_rotation->'per_enemy', '[]'::jsonb),
    coalesce((p_rotation->>'total_max')::bigint, 0), left(p_rotation->>'battleplanner_commit', 60), 'steps only',
    jsonb_build_object('schemaVersion', 2, 'app', 'GVGPlanner', 'gvgplanner', v_recipe - 'shared'))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.save_guest_rotation(text, jsonb) from public, anon;
grant execute on function public.save_guest_rotation(text, jsonb) to authenticated;

-- Deletes a rotation made under the same name, with all its versions.
create function public.delete_guest_rotation(p_guest_name text, p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_line text;
begin
  select public.rotation_line(s.id, s.reference) into v_line from public.gym_battle_simulations s
    where s.id = p_id and s.gym_id = public.guest_gym_id() and lower(s.guest_name) = lower(public.clean_guest_name(p_guest_name));
  if v_line is null then raise exception 'Guests can only delete rotations made under their own name.'; end if;
  delete from public.gym_battle_simulations s where s.gym_id = public.guest_gym_id() and public.rotation_line(s.id, s.reference) = v_line;
end $$;
revoke all on function public.delete_guest_rotation(text, uuid) from public, anon;
grant execute on function public.delete_guest_rotation(text, uuid) to authenticated;

notify pgrst, 'reload schema';

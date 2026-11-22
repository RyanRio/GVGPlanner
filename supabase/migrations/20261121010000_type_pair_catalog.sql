-- Reusable usefulness is gym-scoped and independent of a pair's native type.
create table public.gym_type_pair_catalog (
  gym_id uuid not null references public.gyms(id) on delete cascade,
  useful_type text not null check (useful_type in ('Bug','Dark','Dragon','Electric','Fairy','Fighting','Fire','Flying','Ghost','Grass','Ground','Ice','Normal','Poison','Psychic','Rock','Steel','Water')),
  pair_id text not null references public.sync_pairs(id) on delete restrict,
  damage_category text not null check (damage_category in ('physical','special','both','sub_dps','unclassified')),
  notes text not null default '',
  updated_at timestamptz not null default now(),
  primary key (gym_id, useful_type, pair_id)
);
alter table public.gym_type_pair_catalog enable row level security;
create policy "members read own gym type catalog" on public.gym_type_pair_catalog
  for select to authenticated using (gym_id = public.current_gym_id());
grant select on public.gym_type_pair_catalog to authenticated;

create function public.save_type_pair_catalog(p_entries jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_gym uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.current_profile_role() is distinct from 'admin' then raise exception 'Admin role required'; end if;
  v_gym := public.current_gym_id();
  if v_gym is null then raise exception 'Gym membership required'; end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then raise exception 'Entries must be an array'; end if;
  insert into public.gym_type_pair_catalog(gym_id, useful_type, pair_id, damage_category, notes)
    select v_gym, useful_type, pair_id, damage_category, coalesce(notes, '')
    from jsonb_to_recordset(p_entries) as e(useful_type text, pair_id text, damage_category text, notes text)
    on conflict(gym_id, useful_type, pair_id) do update set
      damage_category = excluded.damage_category, notes = excluded.notes, updated_at = now();
end;
$$;
create function public.delete_type_pair_catalog(p_useful_type text, p_pair_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.current_profile_role() is distinct from 'admin' then raise exception 'Admin role required'; end if;
  if public.current_gym_id() is null then raise exception 'Gym membership required'; end if;
  delete from public.gym_type_pair_catalog where gym_id = public.current_gym_id() and useful_type = p_useful_type and pair_id = p_pair_id;
end;
$$;
revoke all on function public.save_type_pair_catalog(jsonb), public.delete_type_pair_catalog(text, text) from public, anon;
grant execute on function public.save_type_pair_catalog(jsonb), public.delete_type_pair_catalog(text, text) to authenticated;

create function public.valid_catalog_selection(s jsonb) returns boolean
language sql immutable set search_path = public as $$
  select case when s is null then true
    when jsonb_typeof(s) = 'object' and jsonb_typeof(s->'types') = 'array'
      and s->>'damage' in ('physical','special','both')
      and jsonb_typeof(s->'includeSubDps') = 'boolean'
      and jsonb_typeof(s->'excludedPairIds') = 'array'
      and jsonb_typeof(s->'baseline') = 'array'
    then not exists (select 1 from jsonb_array_elements(s->'types') t
        where jsonb_typeof(t) <> 'string' or t #>> '{}' not in
          ('Bug','Dark','Dragon','Electric','Fairy','Fighting','Fire','Flying','Ghost','Grass','Ground','Ice','Normal','Poison','Psychic','Rock','Steel','Water'))
      and not exists (select 1 from jsonb_array_elements(s->'excludedPairIds') p where jsonb_typeof(p) <> 'string')
      and not exists (select 1 from jsonb_array_elements(s->'baseline') p where not coalesce(
        jsonb_typeof(p) = 'object' and jsonb_typeof(p->'pairId') = 'string'
        and p->>'damageCategory' in ('physical','special','both','sub_dps','unclassified'), false))
    else false end;
$$;
alter table public.gym_challenge_leaders add column catalog_selection jsonb
  constraint gym_challenge_leaders_catalog_selection_check check (public.valid_catalog_selection(catalog_selection));

-- Keep leader identities while replacing their saved pair snapshots.
create or replace function public.save_gym_challenge(
  p_challenge_id uuid,
  p_name text,
  p_notes text,
  p_leaders jsonb,
  p_modifier_1 text,
  p_modifier_2 text,
  p_modifier_3 text,
  p_setup_pairs jsonb,
  p_round_stats jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gym_id uuid;
  v_challenge_id uuid;
  v_existing_gym_id uuid;
  v_leader_count integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if public.current_profile_role() is distinct from 'admin' then
    raise exception 'Admin role required';
  end if;

  v_gym_id := public.current_gym_id();
  if v_gym_id is null then
    raise exception 'Current user is not assigned to a gym';
  end if;

  if coalesce(trim(p_name), '') = '' then
    raise exception 'Challenge name is required';
  end if;

  if coalesce(trim(p_modifier_1), '') = '' or coalesce(trim(p_modifier_2), '') = '' or coalesce(trim(p_modifier_3), '') = '' then
    raise exception 'All three modifiers are required';
  end if;

  select count(*)
  into v_leader_count
  from jsonb_to_recordset(coalesce(p_leaders, '[]'::jsonb)) as leaders(
    slot_number integer,
    leader_name text,
    boss_type text,
    weakness_type text,
    battle_1_effect text,
    battle_2_effect text,
    battle_3_effect text,
    catalog_selection jsonb,
    important_pair_ids jsonb,
    rebuff_pair_ids jsonb
  );

  if (select count(distinct (value->>'slot_number')::integer) from jsonb_array_elements(p_leaders)
      where (value->>'slot_number')::integer between 1 and 8
        and coalesce(trim(value->>'leader_name'), '') <> ''
        and coalesce(trim(value->>'weakness_type'), '') <> '') <> 8 then
    raise exception 'Each leader slot must have a name and weakness type';
  end if;
  if v_leader_count <> 8 then
    raise exception 'Exactly 8 leaders are required';
  end if;

  if p_challenge_id is null then
    insert into public.gym_challenges (gym_id, name, notes)
    values (v_gym_id, trim(p_name), coalesce(p_notes, ''))
    returning id into v_challenge_id;
  else
    select gym_id
    into v_existing_gym_id
    from public.gym_challenges
    where id = p_challenge_id;

    if v_existing_gym_id is null then
      raise exception 'Challenge not found';
    end if;

    if v_existing_gym_id <> v_gym_id then
      raise exception 'Challenge does not belong to the current gym';
    end if;

    update public.gym_challenges
    set
      name = trim(p_name),
      notes = coalesce(p_notes, '')
    where id = p_challenge_id;

    v_challenge_id := p_challenge_id;

    delete from public.gym_challenge_leader_pairs where leader_id in
      (select id from public.gym_challenge_leaders where challenge_id = v_challenge_id);
    delete from public.gym_challenge_leader_setup_pairs where leader_id in
      (select id from public.gym_challenge_leaders where challenge_id = v_challenge_id);

    delete from public.gym_challenge_modifiers
    where challenge_id = v_challenge_id;

    delete from public.gym_challenge_setup_pairs
    where challenge_id = v_challenge_id;

    if p_round_stats is not null then
      delete from public.gym_challenge_round_stats
      where challenge_id = v_challenge_id;
    end if;
  end if;

  insert into public.gym_challenge_leaders (
    challenge_id,
    slot_number,
    leader_name,
    boss_type,
    weakness_type,
    battle_1_effect,
    battle_2_effect,
    battle_3_effect,
    catalog_selection
  )
  select
    v_challenge_id,
    leaders.slot_number,
    trim(leaders.leader_name),
    coalesce(trim(leaders.boss_type), ''),
    trim(leaders.weakness_type),
    coalesce(trim(leaders.battle_1_effect), ''),
    coalesce(trim(leaders.battle_2_effect), ''),
    coalesce(trim(leaders.battle_3_effect), ''),
    leaders.catalog_selection
  from jsonb_to_recordset(coalesce(p_leaders, '[]'::jsonb)) as leaders(
    slot_number integer,
    leader_name text,
    boss_type text,
    weakness_type text,
    battle_1_effect text,
    battle_2_effect text,
    battle_3_effect text,
    catalog_selection jsonb,
    important_pair_ids jsonb,
    rebuff_pair_ids jsonb
  )
  where leaders.slot_number between 1 and 8
    and coalesce(trim(leaders.leader_name), '') <> ''
    and coalesce(trim(leaders.weakness_type), '') <> ''
  on conflict (challenge_id, slot_number) do update set
    leader_name = excluded.leader_name, boss_type = excluded.boss_type,
    weakness_type = excluded.weakness_type, battle_1_effect = excluded.battle_1_effect,
    battle_2_effect = excluded.battle_2_effect, battle_3_effect = excluded.battle_3_effect,
    catalog_selection = excluded.catalog_selection;

  if (select count(*) from public.gym_challenge_leaders where challenge_id = v_challenge_id) <> 8 then
    raise exception 'Each leader slot must have a name and weakness type';
  end if;

  insert into public.gym_challenge_leader_pairs (leader_id, pair_id)
  select
    gcl.id,
    important_pair_ids.value
  from jsonb_to_recordset(coalesce(p_leaders, '[]'::jsonb)) as leaders(
    slot_number integer,
    leader_name text,
    boss_type text,
    weakness_type text,
    battle_1_effect text,
    battle_2_effect text,
    battle_3_effect text,
    catalog_selection jsonb,
    important_pair_ids jsonb,
    rebuff_pair_ids jsonb
  )
  join public.gym_challenge_leaders gcl
    on gcl.challenge_id = v_challenge_id
   and gcl.slot_number = leaders.slot_number
  cross join lateral jsonb_array_elements_text(coalesce(leaders.important_pair_ids, '[]'::jsonb)) as important_pair_ids(value)
  join public.sync_pairs sp on sp.id = important_pair_ids.value;

  update public.gym_challenge_leader_pairs lp
  set damage_category = coalesce(pair->>'damage_category', 'unclassified')
  from public.gym_challenge_leaders l,
    jsonb_array_elements(p_leaders) as leader,
    lateral jsonb_array_elements(coalesce(leader->'important_pairs', '[]'::jsonb)) as pair
  where l.challenge_id = v_challenge_id
    and l.slot_number = (leader->>'slot_number')::integer
    and lp.leader_id = l.id and lp.pair_id = pair->>'pair_id';

  insert into public.gym_challenge_leader_setup_pairs (leader_id, pair_id, setup_category)
  select
    gcl.id,
    rebuff_pair_ids.value,
    'rebuff'
  from jsonb_to_recordset(coalesce(p_leaders, '[]'::jsonb)) as leaders(
    slot_number integer,
    leader_name text,
    boss_type text,
    weakness_type text,
    battle_1_effect text,
    battle_2_effect text,
    battle_3_effect text,
    catalog_selection jsonb,
    important_pair_ids jsonb,
    rebuff_pair_ids jsonb
  )
  join public.gym_challenge_leaders gcl
    on gcl.challenge_id = v_challenge_id
   and gcl.slot_number = leaders.slot_number
  cross join lateral jsonb_array_elements_text(coalesce(leaders.rebuff_pair_ids, '[]'::jsonb)) as rebuff_pair_ids(value)
  join public.sync_pairs sp on sp.id = rebuff_pair_ids.value;

  insert into public.gym_challenge_setup_pairs (challenge_id, pair_id, setup_category)
  select
    v_challenge_id,
    setup_pairs.value,
    setup_pairs.setup_category
  from (
    select 'physical_breaks'::text as setup_category, value
    from jsonb_array_elements_text(coalesce(p_setup_pairs -> 'physical_breaks', '[]'::jsonb))
    union all
    select 'special_breaks'::text as setup_category, value
    from jsonb_array_elements_text(coalesce(p_setup_pairs -> 'special_breaks', '[]'::jsonb))
    union all
    select 'debuffs_chip'::text as setup_category, value
    from jsonb_array_elements_text(coalesce(p_setup_pairs -> 'debuffs_chip', '[]'::jsonb))
    union all
    select 'off_type'::text as setup_category, value
    from jsonb_array_elements_text(coalesce(p_setup_pairs -> 'off_type', '[]'::jsonb))
  ) as setup_pairs
  join public.sync_pairs sp on sp.id = setup_pairs.value;

  insert into public.gym_challenge_modifiers (challenge_id, modifier_1, modifier_2, modifier_3)
  values (
    v_challenge_id,
    trim(p_modifier_1),
    trim(p_modifier_2),
    trim(p_modifier_3)
  );

  if p_round_stats is not null then
    insert into public.gym_challenge_round_stats (
      challenge_id,
      round_number,
      points,
      cumulative_points,
      middle_hp,
      middle_offenses,
      middle_defenses,
      middle_speed,
      side_hp,
      side_offenses,
      side_defenses,
      side_speed
    )
    select
      v_challenge_id,
      stats.round_number,
      coalesce(stats.points, 0),
      coalesce(stats.cumulative_points, 0),
      coalesce(stats.middle_hp, 0),
      coalesce(stats.middle_offenses, 0),
      coalesce(stats.middle_defenses, 0),
      coalesce(stats.middle_speed, 0),
      coalesce(stats.side_hp, 0),
      coalesce(stats.side_offenses, 0),
      coalesce(stats.side_defenses, 0),
      coalesce(stats.side_speed, 0)
    from jsonb_to_recordset(coalesce(p_round_stats, '[]'::jsonb)) as stats(
      round_number integer,
      points integer,
      cumulative_points bigint,
      middle_hp bigint,
      middle_offenses integer,
      middle_defenses integer,
      middle_speed integer,
      side_hp bigint,
      side_offenses integer,
      side_defenses integer,
      side_speed integer
    )
    where stats.round_number between 1 and 30;
  end if;

  return v_challenge_id;
end;
$$;

revoke all on function public.save_gym_challenge(uuid, text, text, jsonb, text, text, text, jsonb, jsonb) from public;
grant execute on function public.save_gym_challenge(uuid, text, text, jsonb, text, text, text, jsonb, jsonb) to authenticated;

grant select on public.gym_challenge_round_stats to authenticated;

-- Pair Catalog: a pair in a type section can hold more than one role. damage_category stays the
-- main role (physical / special / both / support / rebuff); extra_roles adds support and/or
-- rebuff on top, e.g. a Water physical attacker that also applies rebuff.
alter table public.gym_type_pair_catalog
  add column if not exists extra_roles text[] not null default '{}';
alter table public.gym_type_pair_catalog drop constraint if exists gym_type_pair_catalog_extra_roles_check;
alter table public.gym_type_pair_catalog add constraint gym_type_pair_catalog_extra_roles_check
  check (extra_roles <@ array['sub_dps','rebuff']::text[]);

-- Saves accept extra_roles; when a caller omits it (older clients) an existing entry keeps its extras.
-- An extra equal to the main role is dropped.
create or replace function public.save_type_pair_catalog(p_entries jsonb) returns void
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
  -- Entries that send extra_roles replace them; others keep theirs. Never repeat the main role.
  update public.gym_type_pair_catalog c set extra_roles = array(
      select distinct r from jsonb_array_elements_text(x->'extra_roles') r
      where r in ('sub_dps','rebuff') order by r)
    from jsonb_array_elements(p_entries) x
    where c.gym_id = v_gym and c.useful_type = x->>'useful_type' and c.pair_id = x->>'pair_id'
      and jsonb_typeof(x->'extra_roles') = 'array';
  update public.gym_type_pair_catalog c set extra_roles = array_remove(c.extra_roles, c.damage_category)
    from jsonb_array_elements(p_entries) x
    where c.gym_id = v_gym and c.useful_type = x->>'useful_type' and c.pair_id = x->>'pair_id'
      and c.damage_category = any(c.extra_roles);
end;
$$;

-- Leader lists: attackers/support as before (a rebuff-main pair with extra support counts as support);
-- rebuff = main role rebuff or extra rebuff.
create or replace function public.sync_challenge_leader_catalog(p_leader_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l public.gym_challenge_leaders; v_gym uuid;
begin
  select * into strict l from public.gym_challenge_leaders where id = p_leader_id for update;
  select gym_id into v_gym from public.gym_challenges where id = l.challenge_id;
  delete from public.gym_challenge_leader_pairs where leader_id = l.id;
  insert into public.gym_challenge_leader_pairs (leader_id, pair_id, damage_category)
    select l.id, c.pair_id, case when c.damage_category = 'rebuff' then 'sub_dps' else c.damage_category end
    from public.gym_type_pair_catalog c
    where c.gym_id = v_gym and c.useful_type = l.weakness_type
      and (c.damage_category in ('physical','special','both','sub_dps')
        or (c.damage_category = 'rebuff' and 'sub_dps' = any(c.extra_roles)));
  delete from public.gym_challenge_leader_setup_pairs where leader_id = l.id;
  insert into public.gym_challenge_leader_setup_pairs (leader_id, pair_id, setup_category)
    select l.id, c.pair_id, 'rebuff' from public.gym_type_pair_catalog c
    where c.gym_id = v_gym and c.useful_type = l.weakness_type
      and (c.damage_category = 'rebuff' or 'rebuff' = any(c.extra_roles));
  perform public.sync_challenge_setup_catalog(l.challenge_id);
end $$;
revoke all on function public.sync_challenge_leader_catalog(uuid) from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';

-- A folder can belong to a linked guest. What a guest makes goes into theirs by itself, which is made with the first rotation. Guests see
-- each other's rotations, also during a private Gym Battle: those guests made and whatever is in a guest's folder. One that the private
-- plan or a report uses is still only for the guest it belongs to.

alter table public.gym_rotation_folders add column guest_id uuid references public.gym_roster_members(id) on delete set null;
create unique index gym_rotation_folders_guest_idx on public.gym_rotation_folders (guest_id);

-- Puts a rotation, by its name in the list, in the guest's folder.
create function public.file_guest_rotation(p_gym uuid, p_guest uuid, p_name text, p_rotation text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_folder uuid; v_try integer := 1;
begin
  loop
    select f.id into v_folder from public.gym_rotation_folders f where f.guest_id = p_guest;
    exit when v_folder is not null;
    if v_try > 50 then raise exception 'No free name for the folder of %', p_name; end if;
    -- A name that is taken gets a number.
    insert into public.gym_rotation_folders (gym_id, guest_id, name)
      values (p_gym, p_guest, btrim(left(p_name, 25)) || '''s Rotations' || case when v_try > 1 then ' ' || v_try else '' end) on conflict do nothing;
    v_try := v_try + 1;
  end loop;
  insert into public.gym_rotation_folder_entries (folder_id, rotation) values (v_folder, p_rotation) on conflict do nothing;
end $$;
revoke all on function public.file_guest_rotation(uuid, uuid, text, text) from public, anon, authenticated;

create function public.file_new_guest_rotation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.guest_id is null then return null; end if;
  if tg_table_name = 'gym_attack_chains' then
    perform public.file_guest_rotation(new.gym_id, new.guest_id, new.guest_name, 'chain:' || new.id);
  -- A new version is where the rotation is.
  elsif to_jsonb(new)->'reference'->'gvgplanner'->>'line' is null then
    perform public.file_guest_rotation(new.gym_id, new.guest_id, new.guest_name, 'saved:' || new.id);
  end if;
  return null;
end $$;
revoke all on function public.file_new_guest_rotation() from public, anon, authenticated;
create trigger gym_battle_simulations_guest_folder after insert on public.gym_battle_simulations
  for each row execute function public.file_new_guest_rotation();
create trigger gym_attack_chains_guest_folder after insert on public.gym_attack_chains
  for each row execute function public.file_new_guest_rotation();

-- Folders that were made for a guest by hand, then what guests made so far.
update public.gym_rotation_folders f set guest_id = m.id
  from public.gym_roster_members m where m.gym_id = f.gym_id and m.is_guest and lower(f.name) = lower(btrim(left(m.display_name, 25)) || '''s Rotations');
select public.file_guest_rotation(r.gym_id, r.guest_id, r.guest_name, r.rotation) from (
  select s.gym_id, s.guest_id, s.guest_name, public.rotation_line(s.id, s.reference) as rotation from public.gym_battle_simulations s where s.guest_id is not null
  union select c.gym_id, c.guest_id, c.guest_name, 'chain:' || c.id from public.gym_attack_chains c where c.guest_id is not null) r;

-- As they were (20261228020000_private_plans.sql), with what belongs to guests.
create or replace function public.private_rotations(p_gym uuid, p_guest uuid) returns table (id uuid, line text)
language sql stable security definer set search_path = '' as $$
  with battles as materialized (
    select c.id, public.battle_started_at(c.id) as started from public.gym_challenges c where c.gym_id = p_gym and not c.guests_see_plan
  ), saved as materialized (
    select s.id, s.challenge_id, s.created_at, s.guest_id, s.guest_name, coalesce(g.recipe->>'line', 'saved:' || s.id) as line, g.recipe->'shared'->>'chain' as chain
    from public.gym_battle_simulations s cross join lateral (select s.reference->'gvgplanner' as recipe offset 0) g
    where s.gym_id = p_gym
  ), filed as materialized (
    select e.rotation, f.guest_id from public.gym_rotation_folders f join public.gym_rotation_folder_entries e on e.folder_id = f.id where f.gym_id = p_gym and f.guest_id is not null
  ), guests as materialized (
    select f.rotation as line, f.guest_id from filed f
    union select s.line, f.guest_id from filed f join saved s on f.rotation = 'shared:' || s.chain
    -- The attacks of a rotation of the gym's that was put there. One a guest made can have attacks of the gym's in it; those stay the gym's.
    union select regexp_replace(a->'play'->>'rotation', '#[0-9]+$', ''), f.guest_id from filed f join public.gym_attack_chains c on f.rotation = 'chain:' || c.id and c.guest_name is null
      cross join lateral jsonb_array_elements(c.attempts) a where a->'play' ? 'rotation'
  ), attempts as (
    select a from battles b join public.gym_battle_plan_cells c on c.challenge_id = b.id cross join lateral jsonb_array_elements(c.attempts) a
    union all
    select a from battles b join public.gym_battle_plans p on p.challenge_id = b.id cross join lateral jsonb_array_elements(p.presets) x
      cross join lateral jsonb_array_elements(case when jsonb_typeof(x->'attempts') = 'array' then x->'attempts' else '[]'::jsonb end) a
  ), used as materialized (
    -- "<line>#2" is the second attack of a rotation saved with several.
    select a->'play'->>'rotation' as line from attempts where a->'play' ? 'rotation'
    union select regexp_replace(a->'play'->>'rotation', '#[0-9]+$', '') from attempts where a->'play' ? 'rotation'
    union select s.line from battles b join public.gym_battle_reports r on r.challenge_id = b.id join saved s on s.id = r.rotation_simulation_id
  ), used_chains as materialized (
    select s.chain from saved s join used u on u.line = s.line where s.chain is not null
  )
  select s.id, s.line from saved s
  where (p_guest is null or (s.guest_id is distinct from p_guest and not exists (select 1 from guests g where g.line = s.line and g.guest_id = p_guest))) and (
    exists (select 1 from used u where u.line = s.line)
    or exists (select 1 from used_chains u where u.chain = s.chain)
    or (s.guest_name is null and not exists (select 1 from guests g where g.line = s.line) and exists (select 1 from battles b where b.started <= now()
      and (b.id = s.challenge_id or (s.challenge_id is null and s.created_at >= b.started and s.created_at < b.started + interval '7 days')))))
$$;

create or replace function public.private_attack_chains(p_gym uuid, p_guest uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  with hidden as materialized (select distinct h.line from public.private_rotations(p_gym, p_guest) h),
  filed as materialized (
    select e.rotation, f.guest_id from public.gym_rotation_folders f join public.gym_rotation_folder_entries e on e.folder_id = f.id where f.gym_id = p_gym and f.guest_id is not null
  )
  select c.id from public.gym_attack_chains c join public.gym_challenges b on b.id = c.challenge_id
  where c.gym_id = p_gym and (p_guest is null or (c.guest_id is distinct from p_guest and not exists (select 1 from filed f where f.rotation = 'chain:' || c.id and f.guest_id = p_guest))) and (
    (not b.guests_see_plan and public.battle_started_at(b.id) <= now() and c.guest_name is null and not exists (select 1 from filed f where f.rotation = 'chain:' || c.id))
    or exists (select 1 from jsonb_array_elements(c.attempts) a join hidden h on h.line in (a->'play'->>'rotation', regexp_replace(a->'play'->>'rotation', '#[0-9]+$', ''))))
$$;

notify pgrst, 'reload schema';

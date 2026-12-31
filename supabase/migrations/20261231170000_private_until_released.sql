-- What the gym saves for a private Gym Battle is hidden from guests at once, not only from its start: the plan is made of it.
-- Only the last conditions of both functions change. Guests keep what guests made or what is in a guest's folder, and rotations for
-- every Gym Battle stay readable until the event starts.

CREATE OR REPLACE FUNCTION public.private_rotations(p_gym uuid, p_guest uuid)
 RETURNS TABLE(id uuid, line text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    or (s.guest_name is null and not exists (select 1 from guests g where g.line = s.line) and exists (select 1 from battles b where b.id = s.challenge_id
      or (b.started <= now() and s.challenge_id is null and s.created_at >= b.started and s.created_at < b.started + interval '7 days'))))
$function$;

CREATE OR REPLACE FUNCTION public.private_attack_chains(p_gym uuid, p_guest uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with hidden as materialized (select distinct h.line from public.private_rotations(p_gym, p_guest) h),
  filed as materialized (
    select e.rotation, f.guest_id from public.gym_rotation_folders f join public.gym_rotation_folder_entries e on e.folder_id = f.id where f.gym_id = p_gym and f.guest_id is not null
  )
  select c.id from public.gym_attack_chains c join public.gym_challenges b on b.id = c.challenge_id
  where c.gym_id = p_gym and (p_guest is null or (c.guest_id is distinct from p_guest and not exists (select 1 from filed f where f.rotation = 'chain:' || c.id and f.guest_id = p_guest))) and (
    (not b.guests_see_plan and c.guest_name is null and not exists (select 1 from filed f where f.rotation = 'chain:' || c.id))
    or exists (select 1 from jsonb_array_elements(c.attempts) a join hidden h on h.line in (a->'play'->>'rotation', regexp_replace(a->'play'->>'rotation', '#[0-9]+$', ''))))
$function$;

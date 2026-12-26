-- A rotation can have gear of its own (src/lib/rotation-replay.ts RotationGear). The shared guest login gets it too, without its name,
-- which can be a member's; nothing else changes.

-- The newest version of each rotation for a Gym Battle and of those for every one. Notes are blank, and one that belongs to a single
-- Gym Battle gets a generic name. The recorded battle isn't included: its steps are enough to play it again.
create or replace function public.read_guest_rotations(p_challenge_id uuid)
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
        || case when jsonb_typeof(n.recipe->'gear'->'slots') = 'object' then jsonb_build_object('gear', jsonb_build_object('slots', n.recipe->'gear'->'slots')) else '{}'::jsonb end
        || case when jsonb_typeof(n.recipe->'next') = 'array' then jsonb_build_object('next', (
            select coalesce(jsonb_agg(jsonb_build_object(
              'tickets', a->'tickets', 'teamId', a->'teamId', 'enemySetup', a->'enemySetup', 'builds', a->'builds', 'rows', a->'rows',
              'gear', case when jsonb_typeof(a->'gear'->'slots') = 'object' then jsonb_build_object('slots', a->'gear'->'slots') end,
              'steps', (
                select coalesce(jsonb_agg(case when x ? 'note' then x || '{"note": ""}'::jsonb else x end order by i), '[]'::jsonb)
                from jsonb_array_elements(case when jsonb_typeof(a->'steps') = 'array' then a->'steps' else '[]'::jsonb end) with ordinality e(x, i))) order by k), '[]'::jsonb)
            from jsonb_array_elements(n.recipe->'next') with ordinality l(a, k))) else '{}'::jsonb end
    ) order by n.created_at desc), '[]'::jsonb)
    from named n);
end $$;
revoke all on function public.read_guest_rotations(uuid) from public, anon;
grant execute on function public.read_guest_rotations(uuid) to authenticated;

notify pgrst, 'reload schema';

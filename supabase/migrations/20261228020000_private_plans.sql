-- A Gym Battle's plan is the gym's own until an admin releases it. Until then no guest (linked, or the shared guest login) and nobody in
-- the Discord server who isn't linked to a player reads its plan, reports, scores or discussion, or a rotation the plan or a report uses.
-- Once the event has started, everything saved for that Gym Battle is private too, and so is every rotation for all Gym Battles that is
-- saved during its seven days. Before that, guests see tentative rotations. A guest always keeps what they made.
-- Which rotations are private is decided in private_rotations and private_attack_chains alone.

alter table public.gym_challenges add column guests_see_plan boolean not null default false;

create function public.set_guests_see_plan(p_challenge_id uuid, p_visible boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_battle_admin(p_challenge_id);
  update public.gym_challenges set guests_see_plan = p_visible where id = p_challenge_id;
end $$;
revoke all on function public.set_guests_see_plan(uuid, boolean) from public, anon;
grant execute on function public.set_guests_see_plan(uuid, boolean) to authenticated;

-- When the event starts: the plan's start, else the datamine's, else its first report. Null: not known, so not started.
create function public.battle_started_at(p_challenge uuid) returns timestamptz
language plpgsql stable security definer set search_path = '' as $$
declare v_start timestamptz; d text[];
begin
  select p.start_at into v_start from public.gym_battle_plans p where p.challenge_id = p_challenge;
  if v_start is not null then return v_start; end if;
  -- "3/12/2026 06:00:00", day first, in UTC, as shared/event-start.mjs reads it.
  select regexp_match(s->>'start', '^(\d{1,2})/(\d{1,2})/(\d{4})\s+(\d{1,2}):(\d{2})') into d
    from public.gym_challenges c, jsonb_array_elements(case when jsonb_typeof(c.datamine->'schedule') = 'array' then c.datamine->'schedule' else '[]'::jsonb end) s
    where c.id = p_challenge and s->>'phase' ~* '^battle$' limit 1;
  if d is not null then
    begin
      return make_timestamptz(d[3]::integer, d[2]::integer, d[1]::integer, d[4]::integer, d[5]::integer, 0, 'UTC');
    exception when others then null; -- not a date
    end;
  end if;
  return (select min(h.changed_at) from public.gym_battle_report_history h join public.gym_battle_reports r on r.id = h.report_id where r.challenge_id = p_challenge);
end $$;
revoke all on function public.battle_started_at(uuid) from public, anon, authenticated;

-- Guests see what they see today of the Gym Battles that are over or running; the next one starts private.
update public.gym_challenges c set guests_see_plan = true where public.battle_started_at(c.id) <= now();

-- The rows of gym_battle_simulations that this guest doesn't see; without a guest, that no outsider sees.
create function public.private_rotations(p_gym uuid, p_guest uuid) returns table (id uuid, line text)
language sql stable security definer set search_path = '' as $$
  with battles as materialized (
    select c.id, public.battle_started_at(c.id) as started from public.gym_challenges c where c.gym_id = p_gym and not c.guests_see_plan
  ), saved as materialized (
    select s.id, s.challenge_id, s.created_at, s.guest_id, coalesce(g.recipe->>'line', 'saved:' || s.id) as line, g.recipe->'shared'->>'chain' as chain
    from public.gym_battle_simulations s cross join lateral (select s.reference->'gvgplanner' as recipe offset 0) g
    where s.gym_id = p_gym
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
  where (p_guest is null or s.guest_id is distinct from p_guest) and (
    exists (select 1 from used u where u.line = s.line)
    or exists (select 1 from used_chains u where u.chain = s.chain)
    or exists (select 1 from battles b where b.started <= now()
      and (b.id = s.challenge_id or (s.challenge_id is null and s.created_at >= b.started and s.created_at < b.started + interval '7 days'))))
$$;
revoke all on function public.private_rotations(uuid, uuid) from public, anon, authenticated;

-- The same for gym_attack_chains, which are private with any of their rotations.
create function public.private_attack_chains(p_gym uuid, p_guest uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  with hidden as materialized (select distinct h.line from public.private_rotations(p_gym, p_guest) h)
  select c.id from public.gym_attack_chains c join public.gym_challenges b on b.id = c.challenge_id
  where c.gym_id = p_gym and (p_guest is null or c.guest_id is distinct from p_guest) and (
    (not b.guests_see_plan and public.battle_started_at(b.id) <= now())
    or exists (select 1 from jsonb_array_elements(c.attempts) a join hidden h on h.line in (a->'play'->>'rotation', regexp_replace(a->'play'->>'rotation', '#[0-9]+$', ''))))
$$;
revoke all on function public.private_attack_chains(uuid, uuid) from public, anon, authenticated;

/* ---------- linked guests: row level security ---------- */
create function public.rotations_hidden_from_me() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select h.id from public.private_rotations(public.current_gym_id(), public.current_guest_id()) h where public.current_guest_id() is not null
$$;
create function public.attack_chains_hidden_from_me() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select h from public.private_attack_chains(public.current_gym_id(), public.current_guest_id()) h where public.current_guest_id() is not null
$$;
-- What the rotation list calls the ones this guest sees (rotationId in shared/rotation-versions.mjs), for the folders.
create function public.rotation_names_shown_to_me() returns setof text
language sql stable security definer set search_path = '' as $$
  with shown as (
    select s.id, s.reference->'gvgplanner' as recipe from public.gym_battle_simulations s
    where s.gym_id = public.current_gym_id() and s.id not in (select public.rotations_hidden_from_me())
  )
  select coalesce(recipe->>'line', 'saved:' || id) from shown
  union select 'shared:' || (recipe->'shared'->>'chain') from shown where recipe->'shared' ? 'chain'
  union select 'chain:' || c.id from public.gym_attack_chains c where c.gym_id = public.current_gym_id() and c.id not in (select public.attack_chains_hidden_from_me())
$$;
revoke all on function public.rotations_hidden_from_me(), public.attack_chains_hidden_from_me(), public.rotation_names_shown_to_me() from public, anon;
grant execute on function public.rotations_hidden_from_me(), public.attack_chains_hidden_from_me(), public.rotation_names_shown_to_me() to authenticated;

create policy "guests do not see private rotations" on public.gym_battle_simulations as restrictive for select to authenticated
  using ((select public.current_guest_id()) is null or id not in (select public.rotations_hidden_from_me()));
create policy "guests do not see private attack chains" on public.gym_attack_chains as restrictive for select to authenticated
  using ((select public.current_guest_id()) is null or id not in (select public.attack_chains_hidden_from_me()));
create policy "guests do not see private rotations" on public.gym_rotation_folder_entries as restrictive for select to authenticated
  using ((select public.current_guest_id()) is null or rotation in (select public.rotation_names_shown_to_me()));
create policy "guests do not see private rotations" on public.gym_rotation_time_reports as restrictive for select to authenticated
  using ((select public.current_guest_id()) is null or exists (select 1 from public.gym_battle_simulations s where s.id = simulation_id));

do $$
declare v_table text;
begin
  foreach v_table in array array['gym_battle_plans', 'gym_battle_plan_cells', 'gym_battle_reports', 'gym_battle_run_evidence', 'gym_report_reviews',
    'gym_battle_comments', 'gym_team_calculated_estimates', 'gym_challenge_setup_duty_members', 'gym_challenge_manual_assignments'] loop
    execute format('create policy "guests see released plans" on public.%I as restrictive for select to authenticated
      using ((select public.current_guest_id()) is null or challenge_id in (select c.id from public.gym_challenges c where c.guests_see_plan))', v_table);
  end loop;
end $$;
create policy "guests see released plans" on public.gym_battle_report_history as restrictive for select to authenticated
  using ((select public.current_guest_id()) is null or exists (select 1 from public.gym_battle_reports r where r.id = report_id));
-- A team kept for one Gym Battle is part of its plan. The team library stays visible.
create policy "guests see released plans" on public.gym_team_templates as restrictive for select to authenticated
  using ((select public.current_guest_id()) is null or guest_id = (select public.current_guest_id()) or challenge_id is null
    or challenge_id in (select c.id from public.gym_challenges c where c.guests_see_plan));

-- Its live channel tells who looks at which battle and when the plan changes.
create or replace function public.can_join_gvg_topic(p_topic text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is not null
      and p_topic ~ '^gvg:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then exists (
    select 1 from public.gym_challenges c
    where c.id = substr(p_topic, 5)::uuid and c.gym_id = public.current_gym_id()
      and (c.guests_see_plan or public.current_guest_id() is null)
  ) else false end
$$;

/* ---------- the shared guest login ---------- */
-- read_guest_snapshot_all builds the copy; what a private plan has in it is taken out here.
alter function public.read_guest_snapshot() rename to read_guest_snapshot_all;
revoke all on function public.read_guest_snapshot_all() from public, anon, authenticated;
create function public.read_guest_snapshot() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_all jsonb := public.read_guest_snapshot_all(); v_released boolean;
begin
  if jsonb_typeof(v_all->'challenge') is distinct from 'object' then return v_all; end if;
  select c.guests_see_plan into v_released from public.gym_challenges c where c.id = (v_all->'challenge'->>'id')::uuid;
  v_all := jsonb_set(v_all, '{challenge,guests_see_plan}', to_jsonb(coalesce(v_released, false)))
    || jsonb_build_object('templates', (
      select coalesce(jsonb_agg(t order by n), '[]'::jsonb) from jsonb_array_elements(v_all->'templates') with ordinality e(t, n)
      where t->>'challenge_id' is null or exists (select 1 from public.gym_challenges c where c.id = (t->>'challenge_id')::uuid and c.guests_see_plan)));
  if v_released then return v_all; end if;
  return v_all || jsonb_build_object(
    'challenge', v_all->'challenge' || '{"gym_challenge_setup_duty_members": [], "gym_challenge_manual_assignments": []}'::jsonb,
    'workspace', '{"plan": null, "cells": [], "reports": []}'::jsonb, 'runScores', '[]'::jsonb);
end $$;
revoke all on function public.read_guest_snapshot() from public, anon;
grant execute on function public.read_guest_snapshot() to authenticated;

-- As it was, without the private ones. A rotation changed since then shows as it was before.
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
      where s.gym_id = v_gym and (s.challenge_id is null or s.challenge_id = p_challenge_id)
        and s.id not in (select h.id from public.private_rotations(v_gym, null) h) and jsonb_typeof(s.reference->'gvgplanner'->'steps') = 'array'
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

/* ---------- the bot ---------- */
-- Someone who isn't linked to a player of the gym, and is no officer either.
create function public.discord_outsider(context jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select not coalesce((context->>'officer')::boolean, false) and (context->>'memberId' is null or coalesce((context->>'guest')::boolean, false))
$$;
revoke all on function public.discord_outsider(jsonb) from public, anon, authenticated;

alter function public.read_discord_battle_context(text, text, text, text[], bigint) rename to read_discord_battle_context_all;
revoke all on function public.read_discord_battle_context_all(text, text, text, text[], bigint) from public, anon, authenticated, service_role;
create function public.read_discord_battle_context(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_all jsonb := public.read_discord_battle_context_all(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
begin
  if not public.discord_outsider(v_all->'actor') or jsonb_typeof(v_all->'challenge') is distinct from 'object'
    or exists (select 1 from public.gym_challenges c where c.id = (v_all->'challenge'->>'id')::uuid and c.guests_see_plan) then return v_all; end if;
  return v_all || jsonb_build_object(
    'actor', v_all->'actor' || '{"planPrivate": true}'::jsonb,
    'challenge', v_all->'challenge' || '{"pairLabels": {}}'::jsonb,
    'workspace', jsonb_build_object('cells', '[]'::jsonb, 'reports', '[]'::jsonb, 'plan',
      case when jsonb_typeof(v_all->'workspace'->'plan') = 'object' then (v_all->'workspace'->'plan') - 'strategy' || '{"presets": []}'::jsonb end));
end $$;
revoke all on function public.read_discord_battle_context(text, text, text, text[], bigint) from public, anon, authenticated;
grant execute on function public.read_discord_battle_context(text, text, text, text[], bigint) to service_role;

-- The bot reads saved rotations itself; these are the ones not to show to this person. None for players and officers.
create function public.read_discord_private_rotations(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  context jsonb := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  v_gym uuid := (context->>'gymId')::uuid;
  v_guest uuid;
begin
  if not public.discord_outsider(context) then return '{"rotations": [], "chains": []}'::jsonb; end if;
  select m.id into v_guest from public.gym_roster_members m where m.gym_id = v_gym and m.member_slug = context->>'memberId' and m.is_guest;
  return jsonb_build_object(
    'rotations', (select coalesce(jsonb_agg(h.id), '[]'::jsonb) from public.private_rotations(v_gym, v_guest) h),
    'chains', (select coalesce(jsonb_agg(h), '[]'::jsonb) from public.private_attack_chains(v_gym, v_guest) h));
end $$;
revoke all on function public.read_discord_private_rotations(text, text, text, text[], bigint) from public, anon, authenticated;
grant execute on function public.read_discord_private_rotations(text, text, text, text[], bigint) to service_role;

notify pgrst, 'reload schema';

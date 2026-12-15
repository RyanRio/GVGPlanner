-- Discord bot (/gvg build, /gvg team): edit saved sync pair builds and the team library from Discord with the
-- same rules as the website (gym_member_builds / gym_team_templates RLS):
-- * builds: a member changes only their own linked roster player's builds; officers change anyone's.
--   Gym standard builds (member_id null) stay website/admin-only.
-- * team library: officers only (the website allows admins only).
-- The worker calls these with the service role; every function re-checks the Discord actor through
-- require_discord_context (enabled guild, channel, officer roles/permissions, roster link). Reads stay plain
-- service-role selects scoped to the configured gym, like the bot's other read-only queries.
-- Writes run as the integration's reporting profile so updated_by/created_by name a real profile.

-- The roster member (id) whose builds the actor may change.
create function public.discord_build_owner(context jsonb, p_member_slug text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_id uuid; v_active boolean; v_officer boolean := coalesce((context->>'officer')::boolean, false);
begin
  if nullif(p_member_slug, '') is null then
    raise exception 'Standard builds are edited on the planner website';
  end if;
  if not v_officer then
    if context->>'memberId' is null then raise exception 'Link your Discord account to a roster player first (an officer can use /gvg link)'; end if;
    if p_member_slug is distinct from context->>'memberId' then
      raise exception 'You can only change your own builds (officers can change anyone''s)';
    end if;
  end if;
  select id, is_active into v_id, v_active from public.gym_roster_members
   where gym_id = (context->>'gymId')::uuid and member_slug = p_member_slug;
  if v_id is null then raise exception 'Unknown roster player %', p_member_slug; end if;
  if not v_officer and not v_active then raise exception 'Your roster player is inactive'; end if;
  return v_id;
end $$;

create function public.discord_member_build_json(b public.gym_member_builds)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', b.id, 'memberSlug', (select member_slug from public.gym_roster_members where id = b.member_id),
    'pairId', b.pair_id, 'name', b.name, 'isDefault', b.is_default, 'moveLevel', b.move_level, 'isEx', b.is_ex,
    'exRoleUnlocked', b.ex_role_unlocked, 'superawakening', b.superawakening, 'potential', b.potential, 'level', b.level,
    'luckySkillId', b.lucky_skill_id, 'gridCellIds', to_jsonb(b.grid_cell_ids), 'gridLink', b.grid_link, 'gear', b.gear,
    'notes', b.notes, 'copiedFromId', b.copied_from, 'updatedAt', b.updated_at)
$$;

-- Create or update one build (shape as shared/member-builds.mjs). isDefault true also makes it the default
-- for its owner and pair. Moving a build to another owner needs the right to change both.
create function public.save_discord_member_build(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_build jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; v_gym uuid; v_owner uuid; v_id uuid; existing public.gym_member_builds; saved public.gym_member_builds;
  v_gear jsonb; v_key text; v_max numeric; v_cells bigint[]; previous_sub text;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  v_gym := (context->>'gymId')::uuid;
  if jsonb_typeof(p_build) is distinct from 'object' then raise exception 'Build required'; end if;
  begin
    v_id := (p_build->>'id')::uuid;
  exception when others then raise exception 'Invalid build id';
  end;
  if v_id is null then raise exception 'Invalid build id'; end if;
  v_owner := public.discord_build_owner(context, p_build->>'memberSlug');
  select * into existing from public.gym_member_builds where id = v_id;
  if existing.id is not null then
    if existing.gym_id <> v_gym then raise exception 'Build not found'; end if;
    if existing.member_id is null then raise exception 'Standard builds are edited on the planner website'; end if;
    if existing.member_id <> v_owner then
      perform public.discord_build_owner(context, (select member_slug from public.gym_roster_members where id = existing.member_id));
    end if;
  end if;
  if not exists (select 1 from public.sync_pairs where id = p_build->>'pairId') then raise exception 'Unknown sync pair'; end if;
  v_gear := coalesce(p_build->'gear', '{}'::jsonb);
  if jsonb_typeof(v_gear) <> 'object' then raise exception 'Gear must be an object'; end if;
  foreach v_key in array array['attack','specialAttack','moveDamagePercent','syncDamagePercent'] loop
    v_max := case when v_key like '%Percent' then 100 else 999 end;
    if jsonb_typeof(v_gear->v_key) is distinct from 'number' or (v_gear->>v_key)::numeric < 0 or (v_gear->>v_key)::numeric > v_max then
      raise exception 'Gear % must be a number from 0 to %', v_key, v_max;
    end if;
  end loop;
  if jsonb_typeof(coalesce(p_build->'gridCellIds', '[]'::jsonb)) <> 'array' then raise exception 'Grid cells must be a list'; end if;
  select coalesce(array_agg(c::bigint), '{}') into v_cells from jsonb_array_elements_text(coalesce(p_build->'gridCellIds', '[]'::jsonb)) c;

  previous_sub := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claim.sub', context->>'reportingProfileId', true);
  insert into public.gym_member_builds as b (id, gym_id, member_id, pair_id, name, move_level, is_ex, ex_role_unlocked, superawakening,
      potential, level, lucky_skill_id, grid_cell_ids, grid_link, gear, notes, copied_from)
    values (v_id, v_gym, v_owner, p_build->>'pairId', btrim(coalesce(p_build->>'name', '')),
      (p_build->>'moveLevel')::smallint, (p_build->>'isEx')::boolean, (p_build->>'exRoleUnlocked')::boolean, (p_build->>'superawakening')::smallint,
      coalesce((p_build->>'potential')::smallint, 0), coalesce((p_build->>'level')::smallint, 200), (p_build->>'luckySkillId')::bigint,
      v_cells, coalesce(p_build->>'gridLink', ''), v_gear, coalesce(p_build->>'notes', ''),
      (select id from public.gym_member_builds where id = nullif(p_build->>'copiedFromId', '')::uuid and gym_id = v_gym))
  on conflict (id) do update set member_id = excluded.member_id, pair_id = excluded.pair_id, name = excluded.name,
    move_level = excluded.move_level, is_ex = excluded.is_ex, ex_role_unlocked = excluded.ex_role_unlocked,
    superawakening = excluded.superawakening, potential = excluded.potential, level = excluded.level,
    lucky_skill_id = excluded.lucky_skill_id, grid_cell_ids = excluded.grid_cell_ids, grid_link = excluded.grid_link,
    gear = excluded.gear, notes = excluded.notes, copied_from = excluded.copied_from
  returning * into saved;
  if coalesce((p_build->>'isDefault')::boolean, false) and not saved.is_default then
    update public.gym_member_builds set is_default = false
      where member_id = saved.member_id and pair_id = saved.pair_id and is_default and id <> saved.id;
    update public.gym_member_builds set is_default = true where id = saved.id returning * into saved;
  end if;
  perform set_config('request.jwt.claim.sub', coalesce(previous_sub, ''), true);
  return public.discord_member_build_json(saved);
end $$;

create function public.set_default_discord_member_build(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_build_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; b public.gym_member_builds; previous_sub text;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  select * into b from public.gym_member_builds where id = p_build_id and gym_id = (context->>'gymId')::uuid;
  if b.id is null then raise exception 'That build no longer exists'; end if;
  perform public.discord_build_owner(context, (select member_slug from public.gym_roster_members where id = b.member_id));
  previous_sub := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claim.sub', context->>'reportingProfileId', true);
  update public.gym_member_builds set is_default = false
    where member_id = b.member_id and pair_id = b.pair_id and is_default and id <> b.id;
  update public.gym_member_builds set is_default = true where id = b.id returning * into b;
  perform set_config('request.jwt.claim.sub', coalesce(previous_sub, ''), true);
  return public.discord_member_build_json(b);
end $$;

create function public.delete_discord_member_build(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_build_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare context jsonb; b public.gym_member_builds;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  select * into b from public.gym_member_builds where id = p_build_id and gym_id = (context->>'gymId')::uuid;
  if b.id is null then return false; end if;
  perform public.discord_build_owner(context, (select member_slug from public.gym_roster_members where id = b.member_id));
  delete from public.gym_member_builds where id = b.id;
  return true;
end $$;

-- Team library edits (officers): name, notes and/or slots [{pairId, alternates[]}] (1-3 slots). p_expected_updated_at
-- is the version the officer was looking at; a newer save elsewhere is a conflict (PT409) instead of being overwritten.
create function public.save_discord_team_template(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_team_id uuid, p_expected_updated_at timestamptz, p_changes jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; t public.gym_team_templates; v_slots jsonb; v_slot jsonb; v_pair text; previous_sub text; v_ids text[];
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  if not coalesce((context->>'officer')::boolean, false) then raise exception 'Only gym officers can edit the team library'; end if;
  select * into t from public.gym_team_templates where id = p_team_id and gym_id = (context->>'gymId')::uuid for update;
  if t.id is null then raise exception 'That team no longer exists'; end if;
  if p_expected_updated_at is null or t.updated_at is distinct from p_expected_updated_at then
    raise exception 'The team changed since you opened it; open it again' using errcode = 'PT409';
  end if;
  if jsonb_typeof(p_changes) is distinct from 'object' then raise exception 'Changes required'; end if;
  if p_changes ? 'name' then
    t.name := btrim(coalesce(p_changes->>'name', ''));
    if char_length(t.name) not between 1 and 80 then raise exception 'Team name must be 1-80 characters'; end if;
  end if;
  if p_changes ? 'notes' then
    t.notes := coalesce(p_changes->>'notes', '');
    if char_length(t.notes) > 2000 then raise exception 'Team notes must be at most 2000 characters'; end if;
  end if;
  if p_changes ? 'slots' then
    v_slots := '[]'::jsonb;
    if jsonb_typeof(p_changes->'slots') <> 'array' or jsonb_array_length(p_changes->'slots') not between 1 and 3 then
      raise exception 'A team has 1-3 slots';
    end if;
    for v_slot in select value from jsonb_array_elements(p_changes->'slots') loop
      v_ids := array[v_slot->>'pairId'] || coalesce((select array_agg(a) from jsonb_array_elements_text(coalesce(v_slot->'alternates', '[]'::jsonb)) a), '{}');
      foreach v_pair in array v_ids loop
        if v_pair is null or not exists (select 1 from public.sync_pairs where id = v_pair) then raise exception 'Unknown sync pair %', coalesce(v_pair, '(empty)'); end if;
      end loop;
      -- Same row shape as the website's saveTeamTemplate.
      v_slots := v_slots || jsonb_build_array(jsonb_build_object('pairId', v_slot->>'pairId',
        'alternates', to_jsonb(v_ids[2:]), 'minMoveLevel', 1, 'requireEx', false, 'requireExRole', false));
    end loop;
    t.slots := v_slots;
  end if;
  previous_sub := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claim.sub', context->>'reportingProfileId', true);
  update public.gym_team_templates set name = t.name, notes = t.notes, slots = t.slots where id = t.id returning * into t;
  perform set_config('request.jwt.claim.sub', coalesce(previous_sub, ''), true);
  return jsonb_build_object('id', t.id, 'name', t.name, 'notes', t.notes, 'slots', t.slots, 'updatedAt', t.updated_at);
end $$;

revoke all on function public.discord_build_owner(jsonb, text), public.discord_member_build_json(public.gym_member_builds) from public, anon, authenticated;
revoke all on function
  public.save_discord_member_build(text,text,text,text[],bigint,jsonb),
  public.set_default_discord_member_build(text,text,text,text[],bigint,uuid),
  public.delete_discord_member_build(text,text,text,text[],bigint,uuid),
  public.save_discord_team_template(text,text,text,text[],bigint,uuid,timestamptz,jsonb)
  from public, anon, authenticated;
grant execute on function
  public.save_discord_member_build(text,text,text,text[],bigint,jsonb),
  public.set_default_discord_member_build(text,text,text,text[],bigint,uuid),
  public.delete_discord_member_build(text,text,text,text[],bigint,uuid),
  public.save_discord_team_template(text,text,text,text[],bigint,uuid,timestamptz,jsonb)
  to service_role;

notify pgrst, 'reload schema';

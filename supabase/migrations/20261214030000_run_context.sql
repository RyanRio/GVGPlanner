-- Run context on battle reports, for comparing the engine's calculated damage per run with the
-- recorded damage (recorded damage stays the source of truth):
-- * setup_before: whether a setup ran before this run in the same battle. The bot and the planner
--   default it from the battle's report chain; the submitter can override it. Null = not recorded.
-- * cheer_member_slug / cheer_pair_id: the roster player who cheered the run and the cheering sync pair
--   (SyncPairsTracker canonical id). Either may be null when it couldn't be determined.
-- * rotation_simulation_id / rotation_text: the rotation used, optional: a saved simulator battle for this
--   leader and/or a short free-form note.
-- All nullable: older reports are unchanged. Reports stay readable through the existing row policy
-- ("gym reads battle reports") and writable only through record_battle_report /
-- record_discord_battle_report. The guest snapshot keeps its explicit field list, so guests don't see these.

alter table public.gym_battle_reports
  add column if not exists setup_before boolean,
  add column if not exists cheer_member_slug text,
  add column if not exists cheer_pair_id text references public.sync_pairs(id) on delete set null,
  add column if not exists rotation_simulation_id uuid references public.gym_battle_simulations(id) on delete set null,
  add column if not exists rotation_text text check (rotation_text is null or char_length(rotation_text) between 1 and 500);
create index if not exists gym_battle_reports_rotation_simulation_idx on public.gym_battle_reports(rotation_simulation_id) where rotation_simulation_id is not null;

-- record_battle_report keeps its validation and history; the run context is checked and stored on top.
-- A payload key that is absent keeps the stored value (older clients and /gvg correct don't send them);
-- an explicit null clears it.
alter function public.record_battle_report(uuid,uuid,integer,jsonb) rename to record_battle_report_core;
revoke all on function public.record_battle_report_core(uuid,uuid,integer,jsonb) from public, anon, authenticated, service_role;

create function public.record_battle_report(p_challenge_id uuid, p_report_id uuid, p_expected_revision integer, p_report jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare v_revision integer; v_gym uuid; r public.gym_battle_reports; v_text text;
begin
  v_revision := public.record_battle_report_core(p_challenge_id, p_report_id, p_expected_revision, p_report);
  select gym_id into v_gym from public.gym_challenges where id = p_challenge_id;
  select * into r from public.gym_battle_reports where id = p_report_id;
  if p_report ? 'setupBefore' then
    if jsonb_typeof(p_report->'setupBefore') not in ('boolean','null') then raise exception 'Setup before must be true, false or unknown'; end if;
    r.setup_before := (p_report->>'setupBefore')::boolean;
  end if;
  if p_report ? 'cheerMemberId' then
    if jsonb_typeof(p_report->'cheerMemberId') not in ('string','null') then raise exception 'Invalid cheer player'; end if;
    r.cheer_member_slug := nullif(p_report->>'cheerMemberId', '');
    if r.cheer_member_slug is not null and not exists(select 1 from public.gym_roster_members where gym_id = v_gym and member_slug = r.cheer_member_slug)
      then raise exception 'Cheer player is not on this gym''s roster'; end if;
  end if;
  if p_report ? 'cheerPairId' then
    if jsonb_typeof(p_report->'cheerPairId') not in ('string','null') then raise exception 'Invalid cheer pair'; end if;
    r.cheer_pair_id := nullif(p_report->>'cheerPairId', '');
    if r.cheer_pair_id is not null and not exists(select 1 from public.sync_pairs where id = r.cheer_pair_id) then raise exception 'Unknown cheer pair'; end if;
  end if;
  if p_report ? 'rotationSimulationId' then
    v_text := nullif(p_report->>'rotationSimulationId', '');
    if jsonb_typeof(p_report->'rotationSimulationId') not in ('string','null')
      or (v_text is not null and v_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then raise exception 'Invalid rotation simulation'; end if;
    if v_text is not null and not exists(select 1 from public.gym_battle_simulations s
      where s.id = v_text::uuid and s.challenge_id = p_challenge_id and s.leader_slot = r.leader_slot)
      then raise exception 'Rotation simulation must be saved for this challenge and leader'; end if;
    r.rotation_simulation_id := v_text::uuid;
  end if;
  if p_report ? 'rotationText' then
    if jsonb_typeof(p_report->'rotationText') not in ('string','null') then raise exception 'Invalid rotation'; end if;
    r.rotation_text := nullif(btrim(p_report->>'rotationText'), '');
    if char_length(r.rotation_text) > 500 then raise exception 'Rotation must be at most 500 characters'; end if;
  end if;
  update public.gym_battle_reports g set setup_before = r.setup_before, cheer_member_slug = r.cheer_member_slug, cheer_pair_id = r.cheer_pair_id,
      rotation_simulation_id = r.rotation_simulation_id, rotation_text = r.rotation_text
    where g.id = p_report_id
      and (g.setup_before, g.cheer_member_slug, g.cheer_pair_id, g.rotation_simulation_id, g.rotation_text)
        is distinct from (r.setup_before, r.cheer_member_slug, r.cheer_pair_id, r.rotation_simulation_id, r.rotation_text);
  return v_revision;
end $$;
revoke all on function public.record_battle_report(uuid,uuid,integer,jsonb) from public, anon, authenticated;
grant execute on function public.record_battle_report(uuid,uuid,integer,jsonb) to authenticated;

-- Bot: the cheer pairs a roster player can field (gym Pair Catalog "Cheer" section plus the pairs of
-- saved cheer teams, alternates included, that are in the player's current roster). [{pairId, label}]
create function public.read_discord_cheer_pairs(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint, p_member_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare context jsonb; v_gym uuid;
begin
  context := public.require_discord_context(p_guild_id,p_channel_id,p_actor_id,p_role_ids,p_permissions);
  v_gym := (context->>'gymId')::uuid;
  return coalesce((
    select jsonb_agg(jsonb_build_object('pairId', p.id, 'label', p.display_label) order by p.display_label, p.id)
    from public.sync_pairs p
    where p.id in (
        select c.pair_id from public.gym_type_pair_catalog c where c.gym_id = v_gym and c.useful_type = 'Cheer'
        union
        select x.pair_id from public.gym_team_templates t
          cross join lateral jsonb_array_elements(t.slots) s
          cross join lateral (select s->>'pairId' as pair_id union all select a from jsonb_array_elements_text(coalesce(s->'alternates','[]'::jsonb)) a) x
          where t.gym_id = v_gym and t.purpose = 'cheer')
      and exists(select 1 from public.member_current_roster r join public.gym_roster_members m on m.id = r.member_id
        where m.gym_id = v_gym and m.member_slug = p_member_slug and r.pair_id = p.id)), '[]'::jsonb);
end $$;
revoke all on function public.read_discord_cheer_pairs(text,text,text,text[],bigint,text) from public, anon, authenticated;
grant execute on function public.read_discord_cheer_pairs(text,text,text,text[],bigint,text) to service_role;

notify pgrst, 'reload schema';

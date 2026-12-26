-- A report can be marked uncertain: it may be wrong (another team, damage that doesn't fit). It stays in the log, and its tickets
-- and HP still count, but it is left out of what a team's damage is worked out from, like unplanned runs (shared/damage-chain.mjs).
alter table public.gym_battle_reports add column if not exists uncertain boolean not null default false;

-- As in 20261224070000_shared_rotations.sql, plus the 'uncertain' key. Absent keeps the stored value.
create or replace function public.record_battle_report(p_challenge_id uuid, p_report_id uuid, p_expected_revision integer, p_report jsonb) returns integer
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
      where s.id = v_text::uuid and s.gym_id = v_gym and (s.challenge_id is null or (s.challenge_id = p_challenge_id and s.leader_slot = r.leader_slot)))
      then raise exception 'Rotation simulation must be saved for this challenge and leader, or for every Gym Battle'; end if;
    r.rotation_simulation_id := v_text::uuid;
  end if;
  if p_report ? 'rotationText' then
    if jsonb_typeof(p_report->'rotationText') not in ('string','null') then raise exception 'Invalid rotation'; end if;
    r.rotation_text := nullif(btrim(p_report->>'rotationText'), '');
    if char_length(r.rotation_text) > 500 then raise exception 'Rotation must be at most 500 characters'; end if;
  end if;
  if p_report ? 'uncertain' then
    if jsonb_typeof(p_report->'uncertain') <> 'boolean' then raise exception 'Uncertain must be true or false'; end if;
    r.uncertain := (p_report->>'uncertain')::boolean;
  end if;
  update public.gym_battle_reports g set setup_before = r.setup_before, cheer_member_slug = r.cheer_member_slug, cheer_pair_id = r.cheer_pair_id,
      rotation_simulation_id = r.rotation_simulation_id, rotation_text = r.rotation_text, uncertain = r.uncertain
    where g.id = p_report_id
      and (g.setup_before, g.cheer_member_slug, g.cheer_pair_id, g.rotation_simulation_id, g.rotation_text, g.uncertain)
        is distinct from (r.setup_before, r.cheer_member_slug, r.cheer_pair_id, r.rotation_simulation_id, r.rotation_text, r.uncertain);
  return v_revision;
end $$;

notify pgrst, 'reload schema';

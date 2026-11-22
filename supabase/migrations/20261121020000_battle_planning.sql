-- Versioned planning drafts, ordered rotations, and independent audited results.
create table public.gym_battle_plans (
  challenge_id uuid primary key references public.gym_challenges(id) on delete cascade,
  version integer not null default 0,
  start_at timestamptz,
  circuit_count integer not null default 15 check (circuit_count between 1 and 60),
  presets jsonb not null default '[]',
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);
create table public.gym_battle_plan_cells (
  challenge_id uuid not null references public.gym_battle_plans(challenge_id) on delete cascade,
  leader_slot integer not null check (leader_slot between 1 and 8),
  circuit integer not null check (circuit between 1 and 60),
  overridden boolean not null default false,
  notes text not null default '',
  attempts jsonb not null default '[]',
  primary key (challenge_id, leader_slot, circuit)
);
create table public.gym_battle_reports (
  id uuid primary key,
  challenge_id uuid not null references public.gym_battle_plans(challenge_id) on delete cascade,
  attempt_id uuid not null,
  revision integer not null default 1,
  leader_slot integer not null check (leader_slot between 1 and 8),
  circuit integer not null check (circuit between 1 and 60),
  member_slug text not null,
  purpose text not null check (purpose in ('setup','attack')),
  tickets integer not null check (tickets between 0 and 3),
  event_day integer not null check (event_day between 1 and 7),
  team jsonb not null default '[]',
  status text not null check (status in ('in_progress','completed','skipped','void')),
  cleared boolean not null default false,
  hp jsonb not null default '{"center":null,"left":null,"right":null}',
  notes text not null default '',
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  unique(challenge_id, attempt_id),
  check ((status in ('skipped','void') and tickets = 0 and not cleared) or
    (status in ('in_progress','completed') and tickets between 1 and 3 and (not cleared or status = 'completed')))
);
create table public.gym_battle_report_history (
  report_id uuid not null references public.gym_battle_reports(id) on delete cascade,
  revision integer not null,
  payload jsonb not null,
  changed_by uuid references public.profiles(id),
  changed_at timestamptz not null default now(),
  primary key(report_id, revision)
);
alter table public.gym_battle_plans enable row level security;
alter table public.gym_battle_plan_cells enable row level security;
alter table public.gym_battle_reports enable row level security;
alter table public.gym_battle_report_history enable row level security;
create policy "gym reads battle plans" on public.gym_battle_plans for select to authenticated using
  (exists(select 1 from public.gym_challenges c where c.id = challenge_id and c.gym_id = public.current_gym_id()));
create policy "gym reads battle cells" on public.gym_battle_plan_cells for select to authenticated using
  (exists(select 1 from public.gym_challenges c where c.id = challenge_id and c.gym_id = public.current_gym_id()));
create policy "gym reads battle reports" on public.gym_battle_reports for select to authenticated using
  (exists(select 1 from public.gym_challenges c where c.id = challenge_id and c.gym_id = public.current_gym_id()));
create policy "gym reads battle report history" on public.gym_battle_report_history for select to authenticated using
  (exists(select 1 from public.gym_battle_reports r join public.gym_challenges c on c.id = r.challenge_id where r.id = report_id and c.gym_id = public.current_gym_id()));
revoke all on public.gym_battle_plans, public.gym_battle_plan_cells, public.gym_battle_reports, public.gym_battle_report_history from anon, authenticated;
grant select on public.gym_battle_plans, public.gym_battle_plan_cells, public.gym_battle_reports, public.gym_battle_report_history to authenticated;

create function public.assert_battle_admin(p_challenge uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_gym uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.current_profile_role() is distinct from 'admin' then raise exception 'Admin role required'; end if;
  select gym_id into v_gym from public.gym_challenges where id = p_challenge and gym_id = public.current_gym_id();
  if v_gym is null then raise exception 'Challenge not found for current gym'; end if;
  return v_gym;
end $$;

create function public.validate_battle_attempts(p_attempts jsonb, p_gym uuid) returns void
language plpgsql set search_path = public as $$
declare a jsonb;
begin
  if jsonb_typeof(p_attempts) is distinct from 'array' or jsonb_array_length(p_attempts) > 30 then raise exception 'A rotation must contain at most 30 attempts'; end if;
  for a in select value from jsonb_array_elements(p_attempts) loop
    if not coalesce(jsonb_typeof(a) = 'object' and a ?& array['id','memberId','purpose','tickets','day','team','notes']
      and jsonb_typeof(a->'memberId') = 'string' and a->>'purpose' in ('setup','attack')
      and jsonb_typeof(a->'tickets') = 'number' and (a->>'tickets')::integer between 1 and 3
      and (a->'day' = 'null'::jsonb or (jsonb_typeof(a->'day') = 'number' and (a->>'day')::integer between 1 and 7))
      and jsonb_typeof(a->'team') = 'array' and jsonb_typeof(a->'notes') = 'string', false) then raise exception 'Invalid rotation attempt'; end if;
    perform (a->>'id')::uuid;
    if a->>'id' is null then raise exception 'Attempt ID required'; end if;
    if a->>'memberId' <> '' and not exists(select 1 from public.gym_roster_members m where m.gym_id = p_gym and m.member_slug = a->>'memberId') then raise exception 'Player not in current gym'; end if;
    if jsonb_array_length(a->'team') > 3 or
      (select count(*) <> count(distinct value) from jsonb_array_elements(a->'team')) or
      exists(select 1 from jsonb_array_elements(a->'team') p where jsonb_typeof(p) <> 'string' or not exists(select 1 from public.sync_pairs s where s.id = p #>> '{}')) then raise exception 'Invalid team: choose up to three distinct catalog pairs'; end if;
  end loop;
end $$;

create function public.save_battle_plan(p_challenge_id uuid, p_expected_version integer, p_plan jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare v_gym uuid; v_version integer; v_count integer; cell jsonb; preset jsonb; locked record;
begin
  v_gym := public.assert_battle_admin(p_challenge_id);
  if not coalesce(jsonb_typeof(p_plan) = 'object' and jsonb_typeof(p_plan->'cells') = 'array'
    and jsonb_typeof(p_plan->'presets') = 'array' and (p_plan->>'circuitCount')::integer between 1 and 60, false) then raise exception 'Invalid battle plan'; end if;
  v_count := (p_plan->>'circuitCount')::integer;
  if jsonb_array_length(p_plan->'cells') > 480 or jsonb_array_length(p_plan->'presets') > 128 then raise exception 'Battle plan too large'; end if;
  insert into public.gym_battle_plans(challenge_id) values(p_challenge_id) on conflict do nothing;
  select version into v_version from public.gym_battle_plans where challenge_id = p_challenge_id for update;
  if p_expected_version is distinct from v_version then raise exception 'Plan changed in another session. Reload before saving.' using errcode = '40001'; end if;
  for cell in select value from jsonb_array_elements(p_plan->'cells') loop
    if not coalesce((cell->>'leaderSlot')::integer between 1 and 8 and (cell->>'circuit')::integer between 1 and v_count
      and jsonb_typeof(cell->'overridden') = 'boolean' and jsonb_typeof(cell->'notes') = 'string', false) then raise exception 'Invalid plan cell'; end if;
    perform public.validate_battle_attempts(cell->'attempts', v_gym);
  end loop;
  if (select count(*) <> count(distinct ((c->>'leaderSlot') || ':' || (c->>'circuit'))) from jsonb_array_elements(p_plan->'cells') c) then raise exception 'Duplicate plan cells'; end if;
  if (select count(*) <> count(distinct a->>'id') from jsonb_array_elements(p_plan->'cells') c cross join lateral jsonb_array_elements(c->'attempts') a) then raise exception 'Duplicate attempt IDs'; end if;
  for preset in select value from jsonb_array_elements(p_plan->'presets') loop
    if not coalesce(jsonb_typeof(preset->'name') = 'string' and (preset->>'leaderSlot')::integer between 1 and 8
      and jsonb_typeof(preset->'rule') = 'string', false) then raise exception 'Invalid rotation preset'; end if;
    perform (preset->>'id')::uuid;
    if preset->>'id' is null then raise exception 'Preset ID required'; end if;
    perform public.validate_battle_attempts(preset->'attempts', v_gym);
  end loop;
  if (select count(*) <> count(distinct p->>'id') from jsonb_array_elements(p_plan->'presets') p) then raise exception 'Duplicate preset IDs'; end if;
  -- All recorded planned attempts retain identity, order, content and location.
  for locked in select c.leader_slot, c.circuit, a.value as attempt, a.ordinality as position
    from public.gym_battle_plan_cells c cross join lateral jsonb_array_elements(c.attempts) with ordinality a(value, ordinality)
    join public.gym_battle_reports r on r.challenge_id = c.challenge_id and r.attempt_id = (a.value->>'id')::uuid and r.status <> 'void'
    where c.challenge_id = p_challenge_id loop
    if not exists(select 1 from jsonb_array_elements(p_plan->'cells') c
      cross join lateral jsonb_array_elements(c->'attempts') with ordinality a(value, ordinality)
      where (c->>'leaderSlot')::integer = locked.leader_slot and (c->>'circuit')::integer = locked.circuit
        and a.value = locked.attempt and a.ordinality = locked.position) then raise exception 'Reported attempts are protected. Void the report before changing its assignment.'; end if;
  end loop;
  if exists(select 1 from public.gym_battle_reports where challenge_id = p_challenge_id and circuit > v_count and status <> 'void') then raise exception 'Circuit range would hide reported history'; end if;
  delete from public.gym_battle_plan_cells where challenge_id = p_challenge_id;
  insert into public.gym_battle_plan_cells(challenge_id, leader_slot, circuit, overridden, notes, attempts)
    select p_challenge_id, (c->>'leaderSlot')::integer, (c->>'circuit')::integer, (c->>'overridden')::boolean, c->>'notes', c->'attempts'
    from jsonb_array_elements(p_plan->'cells') c;
  update public.gym_battle_plans set version = v_version + 1, start_at = nullif(p_plan->>'startAt','')::timestamptz,
    circuit_count = v_count, presets = p_plan->'presets', updated_by = auth.uid(), updated_at = now() where challenge_id = p_challenge_id;
  return v_version + 1;
end $$;

create function public.record_battle_report(p_challenge_id uuid, p_report_id uuid, p_expected_revision integer, p_report jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare v_gym uuid; existing public.gym_battle_reports; attempt jsonb; location record; v_revision integer; v_hp jsonb; v_status text;
begin
  v_gym := public.assert_battle_admin(p_challenge_id);
  if p_report_id is null then raise exception 'Report ID required'; end if;
  insert into public.gym_battle_plans(challenge_id) values(p_challenge_id) on conflict do nothing;
  perform 1 from public.gym_battle_plans where challenge_id = p_challenge_id for update;
  v_status := p_report->>'status';
  if not coalesce(v_status in ('in_progress','completed','skipped','void') and (p_report->>'day')::integer between 1 and 7
    and (p_report->>'leaderSlot')::integer between 1 and 8
    and (p_report->>'circuit')::integer between 1 and (select circuit_count from public.gym_battle_plans where challenge_id = p_challenge_id)
    and jsonb_typeof(p_report->'cleared') = 'boolean'
    and (not (p_report->>'cleared')::boolean or v_status = 'completed'), false) then raise exception 'Invalid report'; end if;
  attempt := jsonb_build_object('id', p_report->>'attemptId', 'memberId', p_report->>'memberId', 'purpose', p_report->>'purpose',
    'tickets', case when v_status in ('skipped','void') then '1'::jsonb else p_report->'tickets' end,
    'day', p_report->'day', 'team', p_report->'team', 'notes', p_report->'notes');
  perform public.validate_battle_attempts(jsonb_build_array(attempt), v_gym);
  if coalesce(p_report->>'memberId','') = '' then raise exception 'Report player required'; end if;
  if v_status in ('skipped','void') and (p_report->>'tickets')::integer is distinct from 0 then raise exception 'Skipped/void reports spend zero tickets'; end if;
  v_hp := p_report->'hp';
  if not coalesce(jsonb_typeof(v_hp) = 'object' and v_hp ?& array['center','left','right'], false) then raise exception 'HP fields required'; end if;
  if exists(select 1 from jsonb_each(v_hp) e where e.key not in ('center','left','right') or
    (e.value <> 'null'::jsonb and (jsonb_typeof(e.value) <> 'number' or (e.value #>> '{}')::bigint < 0))) then raise exception 'HP must be a nonnegative integer or unknown'; end if;
  if (p_report->>'cleared')::boolean then v_hp := '{"center":0,"left":0,"right":0}'; end if;
  select * into existing from public.gym_battle_reports where id = p_report_id;
  if existing.id is not null and (existing.challenge_id <> p_challenge_id or existing.attempt_id <> (p_report->>'attemptId')::uuid) then raise exception 'Report identity cannot change'; end if;
  -- Same UUID + expected previous revision + identical payload is a safe retry.
  if existing.id is not null and existing.revision = p_expected_revision + 1 and exists(
    select 1 from public.gym_battle_report_history h where h.report_id = p_report_id and h.revision = existing.revision and h.payload = p_report) then return existing.revision; end if;
  if p_expected_revision is distinct from coalesce(existing.revision, 0) then raise exception 'Report changed in another session. Reload before correcting.' using errcode = '40001'; end if;
  if existing.id is not null and (existing.leader_slot <> (p_report->>'leaderSlot')::integer or existing.circuit <> (p_report->>'circuit')::integer) then raise exception 'Report location cannot change; void it and record a new attempt'; end if;
  select c.leader_slot, c.circuit, a.value into location from public.gym_battle_plan_cells c
    cross join lateral jsonb_array_elements(c.attempts) a(value)
    where c.challenge_id = p_challenge_id and a.value->>'id' = p_report->>'attemptId';
  if found and (location.leader_slot <> (p_report->>'leaderSlot')::integer or location.circuit <> (p_report->>'circuit')::integer
    or location.value->>'memberId' <> p_report->>'memberId' or location.value->>'purpose' <> p_report->>'purpose') then raise exception 'Report must match its planned player, purpose and battle'; end if;
  v_revision := coalesce(existing.revision, 0) + 1;
  insert into public.gym_battle_reports(id, challenge_id, attempt_id, revision, leader_slot, circuit, member_slug, purpose, tickets, event_day, team, status, cleared, hp, notes, updated_by)
    values(p_report_id, p_challenge_id, (p_report->>'attemptId')::uuid, v_revision, (p_report->>'leaderSlot')::integer, (p_report->>'circuit')::integer,
      p_report->>'memberId', p_report->>'purpose', (p_report->>'tickets')::integer, (p_report->>'day')::integer, p_report->'team', v_status, (p_report->>'cleared')::boolean, v_hp, p_report->>'notes', auth.uid())
    on conflict(id) do update set revision = excluded.revision, member_slug = excluded.member_slug, purpose = excluded.purpose,
      tickets = excluded.tickets, event_day = excluded.event_day, team = excluded.team, status = excluded.status,
      cleared = excluded.cleared, hp = excluded.hp, notes = excluded.notes, updated_by = auth.uid(), updated_at = now();
  insert into public.gym_battle_report_history(report_id, revision, payload, changed_by) values(p_report_id, v_revision, p_report, auth.uid());
  return v_revision;
end $$;
revoke all on function public.assert_battle_admin(uuid), public.validate_battle_attempts(jsonb,uuid), public.save_battle_plan(uuid,integer,jsonb), public.record_battle_report(uuid,uuid,integer,jsonb) from public, anon, authenticated;
grant execute on function public.save_battle_plan(uuid,integer,jsonb), public.record_battle_report(uuid,uuid,integer,jsonb) to authenticated;

-- One snapshot avoids mixing a new plan version with old cells during a concurrent save.
create function public.read_battle_workspace(p_challenge_id uuid) returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object('plan', (select to_jsonb(p) from public.gym_battle_plans p where p.challenge_id = p_challenge_id),
    'cells', coalesce((select jsonb_agg(to_jsonb(c) order by leader_slot, circuit) from public.gym_battle_plan_cells c where c.challenge_id = p_challenge_id), '[]'),
    'reports', coalesce((select jsonb_agg(to_jsonb(r) order by updated_at, id) from public.gym_battle_reports r where r.challenge_id = p_challenge_id), '[]'))
  where exists(select 1 from public.gym_challenges where id = p_challenge_id);
$$;
revoke all on function public.read_battle_workspace(uuid) from public, anon;
grant execute on function public.read_battle_workspace(uuid) to authenticated;

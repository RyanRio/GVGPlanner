-- Saved BattlePlanner simulations and calculated team estimates.
-- * gym_battle_simulations: a recorded simulator battle (BattlePlanner battle reference, schemaVersion 2) with the
--   engine commit / data version it was calculated with, the battle (challenge, leader, circuit), the team and the
--   member whose roster it used. Readable by the gym; any gym member saves their own; authors and admins delete.
-- * gym_team_calculated_estimates: an admin-chosen simulation total for a team on one leader/circuit/ticket count.
--   Kept apart from gym_team_templates.estimates (manual) and from reports (recorded damage, the source of truth):
--   nothing here overwrites either.

create table public.gym_battle_simulations (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  challenge_id uuid not null references public.gym_challenges(id) on delete cascade,
  leader_slot integer not null check (leader_slot between 1 and 8),
  circuit integer not null check (circuit >= 1),
  team_template_id uuid references public.gym_team_templates(id) on delete set null,
  member_id uuid references public.gym_roster_members(id) on delete set null,
  pair_ids text[] not null check (cardinality(pair_ids) = 3),
  tickets integer not null check (tickets between 1 and 3),
  name text not null default '' check (char_length(name) <= 80),
  reference jsonb not null check (jsonb_typeof(reference) = 'object' and reference->>'schemaVersion' = '2'
    and pg_column_size(reference) <= 4000000),
  -- Calculated damage dealt per enemy: [{ "enemyId", "label", "min", "max", "maxHp" }], summed over the turns.
  per_enemy jsonb not null default '[]' check (jsonb_typeof(per_enemy) = 'array'),
  total_max bigint not null default 0 check (total_max >= 0),
  battleplanner_commit text,
  data_version text not null,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now()
);
create index gym_battle_simulations_battle_idx on public.gym_battle_simulations (challenge_id, leader_slot, circuit, created_at desc);

create function public.check_battle_simulation() returns trigger
language plpgsql set search_path = public as $$
begin
  if not exists (select 1 from public.gym_challenges c where c.id = new.challenge_id and c.gym_id = new.gym_id) then
    raise exception 'Challenge is not in this gym';
  end if;
  if new.team_template_id is not null and not exists (select 1 from public.gym_team_templates t where t.id = new.team_template_id and t.gym_id = new.gym_id) then
    raise exception 'Team is not in this gym';
  end if;
  if new.member_id is not null and not exists (select 1 from public.gym_roster_members m where m.id = new.member_id and m.gym_id = new.gym_id) then
    raise exception 'Member is not in this gym';
  end if;
  new.created_by := coalesce(auth.uid(), new.created_by);
  new.created_at := now();
  return new;
end $$;
create trigger gym_battle_simulations_check before insert on public.gym_battle_simulations
  for each row execute function public.check_battle_simulation();

alter table public.gym_battle_simulations enable row level security;
create policy "gym reads simulations" on public.gym_battle_simulations for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "members save simulations" on public.gym_battle_simulations for insert to authenticated
  with check (gym_id = public.current_gym_id() and created_by = auth.uid());
create policy "authors and admins delete simulations" on public.gym_battle_simulations for delete to authenticated
  using (gym_id = public.current_gym_id() and (created_by = auth.uid() or public.current_profile_role() = 'admin'));
revoke all on public.gym_battle_simulations from anon, authenticated;
grant select, insert, delete on public.gym_battle_simulations to authenticated;

create table public.gym_team_calculated_estimates (
  team_template_id uuid not null references public.gym_team_templates(id) on delete cascade,
  challenge_id uuid not null references public.gym_challenges(id) on delete cascade,
  leader_slot integer not null check (leader_slot between 1 and 8),
  circuit integer not null check (circuit >= 1),
  tickets integer not null check (tickets between 1 and 3),
  -- Calculated damage (max roll) to the center and to each side in one attempt.
  center bigint not null check (center >= 0),
  side bigint not null check (side >= 0),
  simulation_id uuid references public.gym_battle_simulations(id) on delete set null,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  primary key (team_template_id, challenge_id, leader_slot, circuit, tickets)
);

create function public.team_in_current_gym(p_team uuid, p_challenge uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.gym_team_templates t where t.id = p_team and t.gym_id = public.current_gym_id())
    and exists (select 1 from public.gym_challenges c where c.id = p_challenge and c.gym_id = public.current_gym_id())
$$;
revoke all on function public.team_in_current_gym(uuid, uuid) from public, anon;
grant execute on function public.team_in_current_gym(uuid, uuid) to authenticated;

create function public.touch_calculated_estimate() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
create trigger gym_team_calculated_estimates_touch before insert or update on public.gym_team_calculated_estimates
  for each row execute function public.touch_calculated_estimate();

alter table public.gym_team_calculated_estimates enable row level security;
create policy "gym reads calculated estimates" on public.gym_team_calculated_estimates for select to authenticated
  using (public.team_in_current_gym(team_template_id, challenge_id));
create policy "admins write calculated estimates" on public.gym_team_calculated_estimates for all to authenticated
  using (public.team_in_current_gym(team_template_id, challenge_id) and public.current_profile_role() = 'admin')
  with check (public.team_in_current_gym(team_template_id, challenge_id) and public.current_profile_role() = 'admin');
revoke all on public.gym_team_calculated_estimates from anon, authenticated;
grant select, insert, update, delete on public.gym_team_calculated_estimates to authenticated;

notify pgrst, 'reload schema';

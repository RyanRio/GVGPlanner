-- Team library: reusable three-pair teams per type (optionally pinned to one leader of a
-- challenge), with per-slot requirements, rule compatibility and damage estimates.
-- Used by the Teams & Cascade planner. Readable by gym members, editable by admins.

create table public.gym_team_templates (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  type text not null,
  -- Null challenge = reusable for any leader with this weakness type.
  challenge_id uuid references public.gym_challenges(id) on delete cascade,
  leader_slot integer check (leader_slot between 1 and 8),
  purpose text not null check (purpose in ('attack', 'setup', 'cheer')),
  damage_kind text not null default 'physical' check (damage_kind in ('physical', 'special', 'mixed', 'none')),
  -- Rule tags this team can be used under (see src/lib/team-planning.ts ruleTags()).
  rule_tags text[] not null default '{}',
  -- [{ pairId, alternates: [pairId], minMoveLevel 1-10, requireEx, requireExRole }] x up to 3
  slots jsonb not null default '[]',
  -- Total damage across all three opponents per attempt, keyed by ticket count: {"1":..,"2":..,"3":..}
  estimates jsonb not null default '{}',
  needs_setup boolean not null default false,
  needs_cheer boolean not null default false,
  notes text not null default '',
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  check ((challenge_id is null) = (leader_slot is null)),
  check (jsonb_typeof(slots) = 'array' and jsonb_array_length(slots) between 1 and 3),
  check (jsonb_typeof(estimates) = 'object')
);
create index gym_team_templates_gym_idx on public.gym_team_templates (gym_id, type);

alter table public.gym_team_templates enable row level security;
create policy "gym reads team templates" on public.gym_team_templates for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "admins insert team templates" on public.gym_team_templates for insert to authenticated
  with check (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin');
create policy "admins update team templates" on public.gym_team_templates for update to authenticated
  using (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin')
  with check (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin');
create policy "admins delete team templates" on public.gym_team_templates for delete to authenticated
  using (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin');
revoke all on public.gym_team_templates from anon, authenticated;
grant select, insert, update, delete on public.gym_team_templates to authenticated;

create function public.touch_team_template() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
create trigger gym_team_templates_touch before insert or update on public.gym_team_templates
  for each row execute function public.touch_team_template();

notify pgrst, 'reload schema';

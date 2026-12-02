-- Cheer teams per member: the cheer runs each player can field. Cheer runs aren't tied to a
-- leader's weakness type, so these are kept per person rather than in the typed team library.
-- A team copied to another member is an independent row (it can then be edited per person).
-- Readable by gym members, editable by admins (same as the team library).

create table public.gym_member_cheer_teams (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null default public.current_gym_id(),
  member_slug text not null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  -- [{ pairId, alternates: [pairId] }] x 1–3, SyncPairsTracker canonical ids
  slots jsonb not null default '[]',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  foreign key (gym_id, member_slug) references public.gym_roster_members (gym_id, member_slug)
    on update cascade on delete cascade,
  check (jsonb_typeof(slots) = 'array' and jsonb_array_length(slots) between 1 and 3)
);
create index gym_member_cheer_teams_member_idx on public.gym_member_cheer_teams (gym_id, member_slug);

alter table public.gym_member_cheer_teams enable row level security;
create policy "gym reads cheer teams" on public.gym_member_cheer_teams for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "admins insert cheer teams" on public.gym_member_cheer_teams for insert to authenticated
  with check (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin');
create policy "admins update cheer teams" on public.gym_member_cheer_teams for update to authenticated
  using (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin')
  with check (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin');
create policy "admins delete cheer teams" on public.gym_member_cheer_teams for delete to authenticated
  using (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin');
revoke all on public.gym_member_cheer_teams from anon, authenticated;
grant select, insert, update, delete on public.gym_member_cheer_teams to authenticated;
grant select on public.gym_member_cheer_teams to service_role;

create function public.touch_member_cheer_team() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
create trigger gym_member_cheer_teams_touch before insert or update on public.gym_member_cheer_teams
  for each row execute function public.touch_member_cheer_team();

notify pgrst, 'reload schema';

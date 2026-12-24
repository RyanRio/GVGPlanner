-- The gym's own folders for saved rotations, on the site's Rotations tab and in the bot's /rotation. Every rotation is also in the folder
-- of its type, which nobody has to file (shared/rotation-folders.mjs), so only the gym's own are stored. A rotation can be in any number.
create table public.gym_rotation_folders (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  -- The circuits it is meant for; both or neither.
  first_circuit integer check (first_circuit >= 1),
  last_circuit integer,
  created_by uuid default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  check ((first_circuit is null) = (last_circuit is null) and last_circuit >= first_circuit)
);
create unique index gym_rotation_folders_name_idx on public.gym_rotation_folders (gym_id, lower(name));

-- `rotation` names a rotation in the list, not one of its versions (rows of gym_battle_simulations never change, and saving again adds one):
-- "shared:<chain>", or its line (rotationId in shared/rotation-versions.mjs).
create table public.gym_rotation_folder_entries (
  folder_id uuid not null references public.gym_rotation_folders(id) on delete cascade,
  rotation text not null check (char_length(rotation) between 1 and 300),
  primary key (folder_id, rotation)
);

-- Members make folders and file rotations, as they save rotations. Deleting a folder is for whoever made it and admins.
alter table public.gym_rotation_folders enable row level security;
create policy "gym reads rotation folders" on public.gym_rotation_folders for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "members make rotation folders" on public.gym_rotation_folders for insert to authenticated
  with check (gym_id = public.current_gym_id() and created_by = auth.uid());
create policy "members change rotation folders" on public.gym_rotation_folders for update to authenticated
  using (gym_id = public.current_gym_id()) with check (gym_id = public.current_gym_id());
create policy "authors and admins delete rotation folders" on public.gym_rotation_folders for delete to authenticated
  using (gym_id = public.current_gym_id() and (created_by = auth.uid() or public.current_profile_role() = 'admin'));

alter table public.gym_rotation_folder_entries enable row level security;
create policy "gym files rotations" on public.gym_rotation_folder_entries for all to authenticated
  using (exists (select 1 from public.gym_rotation_folders f where f.id = folder_id and f.gym_id = public.current_gym_id()))
  with check (exists (select 1 from public.gym_rotation_folders f where f.id = folder_id and f.gym_id = public.current_gym_id()));

revoke all on public.gym_rotation_folders, public.gym_rotation_folder_entries from anon, authenticated;
grant select, insert, delete on public.gym_rotation_folders, public.gym_rotation_folder_entries to authenticated;
grant update (name, first_circuit, last_circuit) on public.gym_rotation_folders to authenticated;
-- The bot lists them.
grant select on public.gym_rotation_folders, public.gym_rotation_folder_entries to service_role;

notify pgrst, 'reload schema';

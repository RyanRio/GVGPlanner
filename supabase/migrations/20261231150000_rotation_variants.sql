-- Variants of a rotation: the same idea for less investment, or with other moves or tickets. The Rotations tab lists them as one. Each is
-- a rotation of its own, and here is only which belong together, so nothing here changes or deletes a rotation.
-- `rotation` and `variant_of` name them as the list does, like gym_rotation_folder_entries: "saved:<id>" or another line, "shared:<chain>",
-- or "chain:<id>" for gym_attack_chains. Those with the same variant_of belong together, also after the one it names was deleted.
create table public.gym_rotation_variants (
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  rotation text not null check (char_length(rotation) between 1 and 300),
  variant_of text not null check (char_length(variant_of) between 1 and 300),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (gym_id, rotation),
  check (rotation <> variant_of)
);

-- Whether a guest saved this rotation themselves.
create function public.is_my_rotation(p_rotation text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.current_guest_id() is not null and (
    exists (select 1 from public.gym_battle_simulations s where s.gym_id = public.current_gym_id() and s.guest_id = public.current_guest_id() and public.rotation_line(s.id, s.reference) = p_rotation)
    or exists (select 1 from public.gym_attack_chains c where c.gym_id = public.current_gym_id() and c.guest_id = public.current_guest_id() and 'chain:' || c.id = p_rotation))
$$;
revoke all on function public.is_my_rotation(text) from public, anon;
grant execute on function public.is_my_rotation(text) to authenticated;

-- Members put rotations together, as they file them in folders; guests only their own. Guests see nothing of a private rotation.
alter table public.gym_rotation_variants enable row level security;
create policy "gym reads rotation variants" on public.gym_rotation_variants for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "guests do not see private rotations" on public.gym_rotation_variants as restrictive for select to authenticated
  using ((select public.current_guest_id()) is null
    or (rotation in (select public.rotation_names_shown_to_me()) and variant_of in (select public.rotation_names_shown_to_me())));
create policy "members and guests add rotation variants" on public.gym_rotation_variants for insert to authenticated
  with check (gym_id = public.current_gym_id() and created_by = auth.uid() and (public.current_guest_id() is null or public.is_my_rotation(rotation)));
create policy "members and guests change rotation variants" on public.gym_rotation_variants for update to authenticated
  using (gym_id = public.current_gym_id() and (public.current_guest_id() is null or public.is_my_rotation(rotation)))
  with check (gym_id = public.current_gym_id() and (public.current_guest_id() is null or public.is_my_rotation(rotation)));
create policy "members and guests remove rotation variants" on public.gym_rotation_variants for delete to authenticated
  using (gym_id = public.current_gym_id() and (public.current_guest_id() is null or public.is_my_rotation(rotation)));

revoke all on public.gym_rotation_variants from anon, authenticated;
grant select, insert, delete on public.gym_rotation_variants to authenticated;
grant update (rotation, variant_of) on public.gym_rotation_variants to authenticated;
grant select on public.gym_rotation_variants to service_role;

notify pgrst, 'reload schema';

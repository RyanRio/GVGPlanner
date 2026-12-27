-- Attack chains outside the battle plan: attempts in a row that someone put together to see whether they clear a battle
-- (Builds & Damage > Chains). Every attempt is stored as in gym_battle_plan_cells.attempts and points to a saved rotation, has moves of its
-- own, or only says what it leaves. Members and linked guests keep their own; the plan itself stays with the admins.
create table public.gym_attack_chains (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  challenge_id uuid not null references public.gym_challenges(id) on delete cascade,
  leader_slot integer not null check (leader_slot between 1 and 8),
  circuit integer not null check (circuit >= 1),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 80),
  attempts jsonb not null check (jsonb_typeof(attempts) = 'array' and jsonb_array_length(attempts) between 1 and 30 and octet_length(attempts::text) <= 300000),
  -- As on teams and rotations: whose it is, and the tag, which stays when the guest is removed.
  guest_id uuid references public.gym_roster_members(id) on delete set null,
  guest_name text,
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index gym_attack_chains_challenge_idx on public.gym_attack_chains (gym_id, challenge_id);

create function public.set_attack_chain() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_guest uuid := public.current_guest_id();
begin
  if not exists (select 1 from public.gym_challenges c where c.id = new.challenge_id and c.gym_id = new.gym_id) then raise exception 'Gym Battle not in current gym'; end if;
  if tg_op = 'UPDATE' then
    -- Removing a guest from the roster clears guest_id.
    new.guest_name := old.guest_name;
    new.guest_id := (select m.id from public.gym_roster_members m where m.id = old.guest_id);
    new.updated_at := now();
    return new;
  end if;
  new.guest_id := v_guest;
  new.guest_name := (select m.display_name from public.gym_roster_members m where m.id = v_guest);
  return new;
end $$;
revoke all on function public.set_attack_chain() from public, anon, authenticated;
create trigger gym_attack_chains_set before insert or update on public.gym_attack_chains
  for each row execute function public.set_attack_chain();

alter table public.gym_attack_chains enable row level security;
create policy "gym reads attack chains" on public.gym_attack_chains for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "members and guests save attack chains" on public.gym_attack_chains for insert to authenticated
  with check (gym_id = public.current_gym_id() and created_by = auth.uid());
create policy "authors and admins change attack chains" on public.gym_attack_chains for update to authenticated
  using (gym_id = public.current_gym_id() and (created_by = auth.uid() or public.current_profile_role() = 'admin'))
  with check (gym_id = public.current_gym_id());
create policy "authors and admins delete attack chains" on public.gym_attack_chains for delete to authenticated
  using (gym_id = public.current_gym_id() and (created_by = auth.uid() or public.current_profile_role() = 'admin'));

revoke all on public.gym_attack_chains from anon, authenticated;
grant select, delete on public.gym_attack_chains to authenticated;
grant insert (challenge_id, leader_slot, circuit, name, attempts) on public.gym_attack_chains to authenticated;
grant update (leader_slot, circuit, name, attempts) on public.gym_attack_chains to authenticated;

notify pgrst, 'reload schema';

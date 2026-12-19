-- Legendary Gauntlet planning: which of a member's sync pairs are spoken for in a gauntlet.
-- * 'used'     = the pair already cleared a boss in this gauntlet (a pair can be used once per gauntlet).
-- * 'reserved' = keep the pair out of the plan (for gym battles, or because the member won't invest in it).
-- The solo data itself is community reference data cached as a static file (public/gauntlet/lg.json), not stored here.
-- One mark per member, gauntlet and pair. The gym reads everyone's marks; a Discord-linked member writes their own and
-- admins write any (same rule as member builds). Guests read nothing (current_gym_id() is null for them).

create table public.gym_gauntlet_marks (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  member_id uuid not null references public.gym_roster_members(id) on delete cascade,
  -- The sheet's gauntlet name, e.g. 'LG29'.
  lg_key text not null check (char_length(btrim(lg_key)) between 1 and 40),
  pair_id text not null references public.sync_pairs(id) on delete restrict,
  mark text not null check (mark in ('used', 'reserved')),
  -- The boss the pair cleared (used marks only).
  boss text check (boss is null or char_length(btrim(boss)) between 1 and 40),
  note text not null default '' check (char_length(note) <= 200),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (member_id, lg_key, pair_id),
  check (mark <> 'used' or boss is not null)
);
create index gym_gauntlet_marks_gym_idx on public.gym_gauntlet_marks (gym_id, lg_key);

alter table public.gym_gauntlet_marks enable row level security;
create policy "gym reads gauntlet marks" on public.gym_gauntlet_marks for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "owners and admins insert gauntlet marks" on public.gym_gauntlet_marks for insert to authenticated
  with check (public.can_write_member_build(gym_id, member_id));
create policy "owners and admins update gauntlet marks" on public.gym_gauntlet_marks for update to authenticated
  using (public.can_write_member_build(gym_id, member_id))
  with check (public.can_write_member_build(gym_id, member_id));
create policy "owners and admins delete gauntlet marks" on public.gym_gauntlet_marks for delete to authenticated
  using (public.can_write_member_build(gym_id, member_id));
revoke all on public.gym_gauntlet_marks from anon, authenticated;
grant select, insert, update, delete on public.gym_gauntlet_marks to authenticated;

create function public.touch_gauntlet_mark() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if tg_op = 'UPDATE' then new.created_at := old.created_at; end if;
  return new;
end $$;
create trigger gym_gauntlet_marks_touch before insert or update on public.gym_gauntlet_marks
  for each row execute function public.touch_gauntlet_mark();

notify pgrst, 'reload schema';

-- Legendary Gauntlet clears: a member's own record of the team that beat a boss (1-3 sync pairs), shared with the gym.
-- Every pair in a clear counts as used for that gauntlet. Each slot keeps the pair id, the sync grid link and lucky skill
-- the member used; investment (move level, EX, role, energy) is read live from their roster, not stored here.
-- Same access rule as member builds: the gym reads everything; the member (or an admin) writes.

create table public.gym_gauntlet_clears (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  member_id uuid not null references public.gym_roster_members(id) on delete cascade,
  lg_key text not null check (char_length(btrim(lg_key)) between 1 and 40),
  boss text not null check (char_length(btrim(boss)) between 1 and 40),
  -- [{ "pairId": "029|0214", "grid": "https://...", "lucky": "Vigilance", "note": "" }], 1-3 slots.
  team jsonb not null check (jsonb_typeof(team) = 'array' and jsonb_array_length(team) between 1 and 3),
  note text not null default '' check (char_length(note) <= 500),
  video text check (video is null or char_length(video) <= 300),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index gym_gauntlet_clears_gym_idx on public.gym_gauntlet_clears (gym_id, lg_key, boss);
create index gym_gauntlet_clears_member_idx on public.gym_gauntlet_clears (member_id, lg_key);

alter table public.gym_gauntlet_clears enable row level security;
create policy "gym reads gauntlet clears" on public.gym_gauntlet_clears for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "owners and admins insert gauntlet clears" on public.gym_gauntlet_clears for insert to authenticated
  with check (public.can_write_member_build(gym_id, member_id));
create policy "owners and admins update gauntlet clears" on public.gym_gauntlet_clears for update to authenticated
  using (public.can_write_member_build(gym_id, member_id))
  with check (public.can_write_member_build(gym_id, member_id));
create policy "owners and admins delete gauntlet clears" on public.gym_gauntlet_clears for delete to authenticated
  using (public.can_write_member_build(gym_id, member_id));
revoke all on public.gym_gauntlet_clears from anon, authenticated;
grant select, insert, update, delete on public.gym_gauntlet_clears to authenticated;

create trigger gym_gauntlet_clears_touch before insert or update on public.gym_gauntlet_clears
  for each row execute function public.touch_gauntlet_mark();

-- Update (or add) one pair in a member's current roster without re-importing everything. Used when a pair was upgraded
-- for a clear and the last import is out of date. The roster is shared with the GVG planner, so this is what it sees.
create function public.update_member_roster_pair(
  p_member_id uuid,
  p_pair_id text,
  p_raw_value text,
  p_sync_level integer,
  p_is_ex boolean
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_gym uuid;
  v_import uuid;
begin
  select gym_id into v_gym from public.gym_roster_members where id = p_member_id;
  if v_gym is null or not public.can_write_member_build(v_gym, p_member_id) then
    raise exception 'Not allowed to edit this roster';
  end if;
  if p_raw_value !~ '^[0-9]+\|[0-9]+\|[0-9]+\|[0-9]+\|[01]\|[0-9]+$' then
    raise exception 'Invalid roster value';
  end if;
  if not exists (select 1 from public.sync_pairs where id = p_pair_id) then
    raise exception 'Unknown pair';
  end if;
  select last_import_id into v_import from public.member_current_roster where member_id = p_member_id limit 1;
  if v_import is null then
    select id into v_import from public.roster_imports where member_id = p_member_id order by created_at desc limit 1;
  end if;
  if v_import is null then
    raise exception 'Import a roster first';
  end if;
  insert into public.member_current_roster (member_id, pair_id, sync_level, is_ex, last_import_id, metadata)
  values (p_member_id, p_pair_id, greatest(1, least(5, p_sync_level)), p_is_ex, v_import, jsonb_build_object('raw_value', p_raw_value))
  on conflict (member_id, pair_id) do update
    set sync_level = excluded.sync_level, is_ex = excluded.is_ex, metadata = excluded.metadata, updated_at = now();
end $$;
revoke all on function public.update_member_roster_pair(uuid, text, text, integer, boolean) from public, anon;
grant execute on function public.update_member_roster_pair(uuid, text, text, integer, boolean) to authenticated;

notify pgrst, 'reload schema';

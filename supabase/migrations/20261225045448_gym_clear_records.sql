-- How other gyms cleared a battle in a past Gym Battle, read from their videos: every run they used, with its team and tickets, and
-- the gear they had. The site's Records page sets the cheapest full clear of each battle next to ours (src/lib/clear-records.ts).
-- One row is one gym's battle against one leader in one circuit; a gym fights each only once per Gym Battle.
create table public.gym_clear_records (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  challenge_id uuid not null references public.gym_challenges(id) on delete cascade,
  leader_slot integer not null check (leader_slot between 1 and 8),
  circuit integer not null check (circuit between 1 and 60),
  -- The other gym, as text: it has no account here.
  gym_name text not null check (gym_name = btrim(gym_name) and char_length(gym_name) between 1 and 60),
  -- null: only some of its runs were seen, so the tickets don't say what a clear took.
  cleared boolean,
  -- [{ "tickets": 3 | null, "purpose": "attack" | "setup", "team": ["029|0214", "?"], "damage": { "center", "left", "right" } | null,
  --    "score": 0 | null, "rotation": "", "note": "" }] in play order. "?" is a pair nobody could make out.
  runs jsonb not null check (jsonb_typeof(runs) = 'array' and jsonb_array_length(runs) between 1 and 20),
  -- Percent of extra move and sync damage from gear. gear_seen false: an estimate, not shown in the source.
  gear_move numeric check (gear_move between 0 and 100),
  gear_sync numeric check (gear_sync between 0 and 100),
  gear_seen boolean not null default false,
  video text not null default '' check (video = '' or (video ~ '^https://' and char_length(video) <= 300)),
  note text not null default '' check (char_length(note) <= 1000),
  created_by uuid default auth.uid() references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (challenge_id, leader_slot, circuit, gym_name)
);

-- Members add and correct records. Deleting one is for whoever added it and admins.
alter table public.gym_clear_records enable row level security;
create policy "gym reads clear records" on public.gym_clear_records for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "members add clear records" on public.gym_clear_records for insert to authenticated
  with check (gym_id = public.current_gym_id() and created_by = auth.uid()
    and exists (select 1 from public.gym_challenges c where c.id = challenge_id and c.gym_id = public.current_gym_id()));
create policy "members change clear records" on public.gym_clear_records for update to authenticated
  using (gym_id = public.current_gym_id())
  with check (gym_id = public.current_gym_id()
    and exists (select 1 from public.gym_challenges c where c.id = challenge_id and c.gym_id = public.current_gym_id()));
create policy "authors and admins delete clear records" on public.gym_clear_records for delete to authenticated
  using (gym_id = public.current_gym_id() and (created_by = auth.uid() or public.current_profile_role() = 'admin'));

revoke all on public.gym_clear_records from anon, authenticated;
grant select, insert, delete on public.gym_clear_records to authenticated;
grant update (challenge_id, leader_slot, circuit, gym_name, cleared, runs, gear_move, gear_sync, gear_seen, video, note)
  on public.gym_clear_records to authenticated;

create trigger gym_clear_records_touch before insert or update on public.gym_clear_records
  for each row execute function public.touch_gauntlet_mark();

notify pgrst, 'reload schema';

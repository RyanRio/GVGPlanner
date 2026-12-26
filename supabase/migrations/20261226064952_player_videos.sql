-- Videos of battles from players, by weakness type (the site's Records page, Videos). Only facts about a video and its link are kept.
create table public.gym_player_videos (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  -- YouTube links are saved as https://youtu.be/<id> (videoLink in src/lib/player-videos.ts), so a video is in the list once.
  url text not null check (url ~ '^https://[^[:space:]]+$' and char_length(url) <= 300),
  title text not null check (title = btrim(title) and char_length(title) between 1 and 200),
  player text not null check (player = btrim(player) and char_length(player) between 1 and 80),
  published_on date,
  -- The enemies' weakness types, as in the type catalog: "Fairy".
  types text[] not null check (cardinality(types) between 1 and 18 and types <@ array['Bug', 'Dark', 'Dragon', 'Electric', 'Fairy', 'Fighting', 'Fire', 'Flying',
    'Ghost', 'Grass', 'Ground', 'Ice', 'Normal', 'Poison', 'Psychic', 'Rock', 'Steel', 'Water']),
  -- Damage challenge enemies act less and can be flinched without limit, so its damage never compares with a Gym Battle's.
  kind text not null check (kind in ('gym-battle', 'damage-challenge')),
  -- Tickets of each run on the battle, in play order. Empty: not known, or a damage challenge.
  tickets smallint[] not null default '{}' check (cardinality(tickets) <= 20 and tickets <@ array[1, 2, 3]::smallint[]),
  -- What the video's main run did, all enemies together.
  damage bigint check (damage > 0),
  -- Pair ids of the main run. "?" is a pair nobody could make out.
  team text[] not null default '{}' check (cardinality(team) <= 3),
  note text not null default '' check (char_length(note) <= 1000),
  created_by uuid default auth.uid() references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (gym_id, url)
);

-- Members add and correct videos. Deleting one is for whoever added it and admins.
alter table public.gym_player_videos enable row level security;
create policy "gym reads player videos" on public.gym_player_videos for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "members add player videos" on public.gym_player_videos for insert to authenticated
  with check (gym_id = public.current_gym_id() and created_by = auth.uid());
create policy "members change player videos" on public.gym_player_videos for update to authenticated
  using (gym_id = public.current_gym_id()) with check (gym_id = public.current_gym_id());
create policy "authors and admins delete player videos" on public.gym_player_videos for delete to authenticated
  using (gym_id = public.current_gym_id() and (created_by = auth.uid() or public.current_profile_role() = 'admin'));

revoke all on public.gym_player_videos from anon, authenticated;
grant select, insert, delete on public.gym_player_videos to authenticated;
grant update (url, title, player, published_on, types, kind, tickets, damage, team, note) on public.gym_player_videos to authenticated;

create trigger gym_player_videos_touch before insert or update on public.gym_player_videos
  for each row execute function public.touch_gauntlet_mark();

notify pgrst, 'reload schema';

-- /gvg plan ping_online: pings queued for when each player's online window starts. The bot
-- (service role) writes and delivers them; nobody else can read or write the table.
create table public.gym_discord_scheduled_pings (
  id uuid primary key default gen_random_uuid(),
  guild_id text not null,
  channel_id text not null,
  challenge_id uuid not null references public.gym_challenges(id) on delete cascade,
  member_slug text not null,
  discord_user_id text not null,
  due_at timestamptz not null,
  content text not null check (char_length(content) <= 2000),
  -- Attempts the ping is about; it is skipped once all of them are reported.
  attempt_ids uuid[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','sending','sent','skipped','replaced','expired','failed')),
  created_by text not null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index gym_discord_scheduled_pings_due_idx on public.gym_discord_scheduled_pings (due_at) where status = 'pending';
alter table public.gym_discord_scheduled_pings enable row level security;
revoke all on public.gym_discord_scheduled_pings from public, anon, authenticated;
grant all on public.gym_discord_scheduled_pings to service_role;

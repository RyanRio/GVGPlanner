-- "Takes too long": what a player says in the bot about a saved rotation, or one move of it, that doesn't fit the time of an attack. The
-- damage engine has no clock, so these are collected for a better one later; nothing reads them yet but the site's Rotations tab.
create table public.gym_rotation_time_reports (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  -- The version that was looked at. A report outlives it, so what it was about is also here in words.
  simulation_id uuid references public.gym_battle_simulations(id) on delete set null,
  rotation_name text not null,
  pair_ids text[] not null,
  tickets integer not null,
  -- The move (BattlePlanner ids, as in reference.gvgplanner.steps); all null when it is about the whole rotation.
  move_name text,
  actor_id text,
  action_id text,
  -- With a move: how long it takes. Without: how much too long the rotation is.
  seconds integer check (seconds between 1 and 600),
  note text not null default '' check (char_length(note) <= 500),
  -- The linked member's name, else the Discord one.
  reported_by text not null,
  discord_user_id text not null,
  created_at timestamptz not null default now(),
  check ((move_name is null) = (action_id is null) and (move_name is null) = (actor_id is null))
);
create index gym_rotation_time_reports_gym_idx on public.gym_rotation_time_reports (gym_id, created_at desc);

alter table public.gym_rotation_time_reports enable row level security;
create policy "gym reads rotation time reports" on public.gym_rotation_time_reports for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "admins delete rotation time reports" on public.gym_rotation_time_reports for delete to authenticated
  using (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin');
revoke all on public.gym_rotation_time_reports from anon, authenticated;
grant select, delete on public.gym_rotation_time_reports to authenticated;

-- p_step = the step (from 0) of the version whose move it is about; null = the whole rotation. Returns the move's name.
create function public.report_discord_rotation_time(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_simulation_id uuid, p_step integer, p_seconds integer, p_note text, p_actor_name text)
returns text language plpgsql security definer set search_path = public as $$
declare context jsonb; v_gym uuid; sim public.gym_battle_simulations; step jsonb;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  v_gym := (context->>'gymId')::uuid;
  select * into sim from public.gym_battle_simulations where id = p_simulation_id and gym_id = v_gym;
  if sim.id is null then raise exception 'This rotation was deleted. Run /rotation again.'; end if;
  if p_step is not null then
    step := sim.reference->'gvgplanner'->'steps'->p_step;
    if p_step < 0 or step is null or step->>'actionId' is null then raise exception 'This move is not in the rotation'; end if;
  end if;
  insert into public.gym_rotation_time_reports (gym_id, simulation_id, rotation_name, pair_ids, tickets, move_name, actor_id, action_id, seconds, note, reported_by, discord_user_id)
  values (v_gym, sim.id, coalesce(sim.reference->'gvgplanner'->'shared'->>'chain', nullif(sim.name, ''), 'Untitled'), sim.pair_ids, sim.tickets,
    step->>'label', step->>'actorId', step->>'actionId', p_seconds, btrim(coalesce(p_note, '')),
    coalesce((select display_name from public.gym_roster_members where gym_id = v_gym and member_slug = context->>'memberId'), left(p_actor_name, 80), 'Unknown'), p_actor_id);
  return step->>'label';
end $$;
revoke all on function public.report_discord_rotation_time(text,text,text,text[],bigint,uuid,integer,integer,text,text) from public, anon, authenticated;
grant execute on function public.report_discord_rotation_time(text,text,text,text[],bigint,uuid,integer,integer,text,text) to service_role;

notify pgrst, 'reload schema';

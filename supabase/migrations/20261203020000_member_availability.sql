-- Member availability (shared/availability.mjs resolves it). Each roster player has a timezone
-- (IANA name) and a note; schedule entries are their usual free windows, date-specific free
-- windows (a whitelist for that day), and busy/tentative blocks. Players edit their own through
-- the Discord RPCs (officers edit anyone); gym admins edit through RLS (agent CLI import).

create table public.gym_member_availability (
  gym_id uuid not null,
  member_slug text not null,
  timezone text,
  note text check (char_length(note) <= 500),
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (gym_id, member_slug),
  foreign key (gym_id, member_slug) references public.gym_roster_members (gym_id, member_slug)
    on delete cascade on update cascade
);

create table public.gym_member_schedule_entries (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null,
  member_slug text not null,
  kind text not null check (kind in ('free', 'busy', 'tentative')),
  -- Local rule: weekdays (0 = Sunday; null = every day), inclusive local dates (either open),
  -- local start/end time (end 24:00 = midnight; end <= start wraps past midnight).
  days smallint[] check (days is null or (cardinality(days) between 1 and 7 and days <@ array[0,1,2,3,4,5,6]::smallint[])),
  start_date date,
  end_date date,
  start_time time,
  end_time time,
  -- Exact block (from Discord timestamps).
  start_at timestamptz,
  end_at timestamptz,
  note text check (char_length(note) <= 300),
  source text not null default 'discord' check (source in ('discord', 'import', 'web')),
  created_by text,
  created_at timestamptz not null default now(),
  foreign key (gym_id, member_slug) references public.gym_roster_members (gym_id, member_slug)
    on delete cascade on update cascade,
  check (start_date is null or end_date is null or end_date >= start_date),
  constraint schedule_entry_shape check (
    (start_at is not null and end_at is not null and end_at > start_at and end_at - start_at <= interval '14 days'
      and days is null and start_date is null and end_date is null and start_time is null and end_time is null)
    or (start_at is null and end_at is null and start_time is not null and end_time is not null
      and start_time <> end_time and start_time < '24:00'::time and end_time > '00:00'::time)
  )
);
create index gym_member_schedule_entries_member_idx on public.gym_member_schedule_entries (gym_id, member_slug);

alter table public.gym_member_availability enable row level security;
alter table public.gym_member_schedule_entries enable row level security;
create policy "gym reads availability" on public.gym_member_availability for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "admins write availability" on public.gym_member_availability for all to authenticated
  using (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin')
  with check (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin');
create policy "gym reads schedule entries" on public.gym_member_schedule_entries for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "admins write schedule entries" on public.gym_member_schedule_entries for all to authenticated
  using (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin')
  with check (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin');
revoke all on public.gym_member_availability, public.gym_member_schedule_entries from public, anon, authenticated;
grant select, insert, update, delete on public.gym_member_availability, public.gym_member_schedule_entries to authenticated;
grant all on public.gym_member_availability, public.gym_member_schedule_entries to service_role;

-- Whose schedule a Discord actor may change: their own linked player, or anyone for officers.
create function public.discord_schedule_target(context jsonb, p_member_slug text)
returns text language plpgsql stable security definer set search_path = public as $$
declare target text := coalesce(nullif(p_member_slug, ''), context->>'memberId');
begin
  if target is null then raise exception 'Link your Discord account to a roster player first (an officer can use /gvg link)'; end if;
  if target is distinct from context->>'memberId' and not coalesce((context->>'officer')::boolean, false) then
    raise exception 'Only gym officers can change another player''s availability';
  end if;
  if not exists (select 1 from public.gym_roster_members where gym_id = (context->>'gymId')::uuid and member_slug = target) then
    raise exception 'Unknown roster player %', target;
  end if;
  return target;
end $$;

-- Timezone and/or note. p_timezone null keeps it; p_note null keeps it, '' clears it.
create function public.set_discord_member_availability(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_member_slug text, p_timezone text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; target text; gym uuid; saved public.gym_member_availability;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  target := public.discord_schedule_target(context, p_member_slug);
  gym := (context->>'gymId')::uuid;
  if p_timezone is not null and not exists (select 1 from pg_timezone_names where name = p_timezone) then
    raise exception 'Unknown timezone %', p_timezone;
  end if;
  insert into public.gym_member_availability (gym_id, member_slug, timezone, note, updated_by, updated_at)
    values (gym, target, p_timezone, nullif(left(p_note, 500), ''), p_actor_id, now())
  on conflict (gym_id, member_slug) do update set
    timezone = coalesce(excluded.timezone, gym_member_availability.timezone),
    note = case when p_note is null then gym_member_availability.note else nullif(left(p_note, 500), '') end,
    updated_by = excluded.updated_by, updated_at = now()
  returning * into saved;
  return jsonb_build_object('memberId', saved.member_slug, 'timezone', saved.timezone, 'note', saved.note);
end $$;

-- Add one entry (shape as shared/availability.mjs buildEntry). p_replace_usual first removes the
-- player's usual (undated, recurring) entries of the same kind.
create function public.add_discord_schedule_entry(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_member_slug text, p_entry jsonb, p_replace_usual boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare context jsonb; target text; gym uuid; new_id uuid;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  target := public.discord_schedule_target(context, p_member_slug);
  gym := (context->>'gymId')::uuid;
  if p_replace_usual then
    delete from public.gym_member_schedule_entries
     where gym_id = gym and member_slug = target and kind = p_entry->>'kind'
       and start_at is null and start_date is null and end_date is null;
  end if;
  if (select count(*) from public.gym_member_schedule_entries where gym_id = gym and member_slug = target) >= 60 then
    raise exception 'That player already has 60 schedule entries; remove some with /gvg schedule';
  end if;
  insert into public.gym_member_schedule_entries
    (gym_id, member_slug, kind, days, start_date, end_date, start_time, end_time, start_at, end_at, note, source, created_by)
  values (gym, target, p_entry->>'kind',
    case when jsonb_typeof(p_entry->'days') = 'array'
      then (select array_agg(d::smallint order by d::smallint) from jsonb_array_elements_text(p_entry->'days') d) end,
    (p_entry->>'startDate')::date, (p_entry->>'endDate')::date,
    (p_entry->>'startTime')::time, (p_entry->>'endTime')::time,
    (p_entry->>'startAt')::timestamptz, (p_entry->>'endAt')::timestamptz,
    nullif(left(p_entry->>'note', 300), ''), 'discord', p_actor_id)
  returning id into new_id;
  return new_id;
end $$;

create function public.remove_discord_schedule_entry(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_entry_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare context jsonb; owner text;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  select member_slug into owner from public.gym_member_schedule_entries
   where id = p_entry_id and gym_id = (context->>'gymId')::uuid;
  if owner is null then raise exception 'That schedule entry no longer exists'; end if;
  perform public.discord_schedule_target(context, owner);
  delete from public.gym_member_schedule_entries where id = p_entry_id;
  return true;
end $$;

-- Same as 20261203010000 plus availability (timezones/notes) and live schedule entries.
create or replace function public.read_discord_battle_context(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; challenge uuid; gym uuid;
begin
  context := public.require_discord_context(p_guild_id,p_channel_id,p_actor_id,p_role_ids,p_permissions);
  gym := (context->>'gymId')::uuid;
  select id into challenge from public.gym_challenges where gym_id = gym and is_current;
  return jsonb_build_object('actor',context,'challenge',
    (select jsonb_build_object('id',c.id,'name',c.name,
      'leaders',(select jsonb_agg(jsonb_build_object('slot',slot_number,'name',leader_name,'weakness',weakness_type) order by slot_number) from public.gym_challenge_leaders where challenge_id = c.id),
      'roundStats',(select coalesce(jsonb_agg(jsonb_build_object('roundNumber',round_number,'points',points,'middleHp',middle_hp,'sideHp',side_hp) order by round_number),'[]') from public.gym_challenge_round_stats where challenge_id = c.id),
      'circuitCount',(select circuit_count from public.gym_battle_plans where challenge_id = c.id),
      'schedule',coalesce(c.datamine->'schedule','[]'::jsonb))
     from public.gym_challenges c where c.id = challenge),
    'workspace',case when challenge is null then null else public.read_battle_workspace(challenge) end,
    'members',(select coalesce(jsonb_agg(jsonb_build_object('id',member_slug,'name',display_name,'active',is_active) order by display_name),'[]') from public.gym_roster_members where gym_id = gym),
    'links',(select coalesce(jsonb_agg(jsonb_build_object('userId',discord_user_id,'memberId',member_slug)),'[]') from public.gym_discord_member_links where guild_id = p_guild_id),
    'availability',(select coalesce(jsonb_agg(jsonb_build_object('memberId',member_slug,'timezone',timezone,'note',note)),'[]') from public.gym_member_availability where gym_id = gym),
    'scheduleEntries',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'memberId',member_slug,'kind',kind,'days',days,
        'startDate',start_date,'endDate',end_date,'startTime',to_char(start_time,'HH24:MI'),'endTime',to_char(end_time,'HH24:MI'),
        'startAt',start_at,'endAt',end_at,'note',note,'source',source) order by member_slug, created_at),'[]')
      from public.gym_member_schedule_entries
      where gym_id = gym and (end_at is null or end_at > now()) and (end_date is null or end_date >= current_date - 2)));
end $$;

revoke all on function public.discord_schedule_target(jsonb, text) from public, anon, authenticated;
revoke all on function
  public.set_discord_member_availability(text,text,text,text[],bigint,text,text,text),
  public.add_discord_schedule_entry(text,text,text,text[],bigint,text,jsonb,boolean),
  public.remove_discord_schedule_entry(text,text,text,text[],bigint,uuid)
  from public, anon, authenticated;
grant execute on function
  public.set_discord_member_availability(text,text,text,text[],bigint,text,text,text),
  public.add_discord_schedule_entry(text,text,text,text[],bigint,text,jsonb,boolean),
  public.remove_discord_schedule_entry(text,text,text,text[],bigint,uuid)
  to service_role;
notify pgrst, 'reload schema';

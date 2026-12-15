-- Gear sets (BattlePlanner docs/GEAR.md): a member's named team gear — three slots (Bandana, Bracelet, Pin), each
-- empty, type gear {kind:'type', typeId 1-18 or null = the team's attack type; always 3★ Lv 15} or skill gear
-- {kind:'skill', featherId?, themeIds[1-3], stats[{stat, value}] (≤3, multiples of 5), effectIds[≤3]} — and which set a
-- member uses for each team template.
-- * The shape is checked here; catalog checks (theme/effect ids exist, stat in the slot's pool range) are done by the
--   planner and the bot with BattlePlanner's teamGearSetProblems before saving.
-- * Gear choice for a team: the member's row in gym_member_team_gear (a set, or gear_set_id null = the builds' manual
--   numbers), else the member's default set, else the builds' manual numbers.
-- * RLS mirrors gym_member_builds: the gym reads everything; a linked member writes their own; admins anyone's.

create function public.gear_piece_valid(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare e jsonb; stats text[] := array['hp','attack','defense','specialAttack','specialDefense','speed'];
begin
  if p is null or jsonb_typeof(p) = 'null' then return true; end if;
  if jsonb_typeof(p) <> 'object' then return false; end if;
  if p->>'kind' = 'type' then
    return (jsonb_typeof(p->'typeId') = 'null' or p->'typeId' is null)
      or (jsonb_typeof(p->'typeId') = 'number' and (p->>'typeId')::numeric in (1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18));
  end if;
  if p->>'kind' <> 'skill' then return false; end if;
  if jsonb_typeof(p->'themeIds') is distinct from 'array' or jsonb_array_length(p->'themeIds') not between 1 and 3
    or jsonb_typeof(p->'stats') is distinct from 'array' or jsonb_array_length(p->'stats') > 3
    or jsonb_typeof(p->'effectIds') is distinct from 'array' or jsonb_array_length(p->'effectIds') > 3 then return false; end if;
  if p ? 'featherId' and jsonb_typeof(p->'featherId') not in ('null', 'string') then return false; end if;
  if exists (select 1 from jsonb_array_elements(p->'themeIds') v where jsonb_typeof(v) <> 'number')
    or exists (select 1 from jsonb_array_elements(p->'effectIds') v where jsonb_typeof(v) <> 'number') then return false; end if;
  for e in select value from jsonb_array_elements(p->'stats') loop
    if jsonb_typeof(e) <> 'object' or not (e->>'stat' = any(stats)) or jsonb_typeof(e->'value') <> 'number'
      or (e->>'value')::numeric < 5 or (e->>'value')::numeric > 100 or mod((e->>'value')::numeric, 5) <> 0 then return false; end if;
  end loop;
  return true;
end $$;

create function public.gear_slots_valid(s jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(s) = 'object'
    and not exists (select 1 from jsonb_object_keys(s) k where k not in ('Bandana', 'Bracelet', 'Pin'))
    and public.gear_piece_valid(s->'Bandana') and public.gear_piece_valid(s->'Bracelet') and public.gear_piece_valid(s->'Pin')
$$;

create table public.gym_member_gear_sets (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  member_id uuid not null references public.gym_roster_members(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  is_default boolean not null default false,
  slots jsonb not null default '{"Bandana":null,"Bracelet":null,"Pin":null}' check (public.gear_slots_valid(slots)),
  notes text not null default '' check (char_length(notes) <= 500),
  created_by uuid references public.profiles(id) default auth.uid(),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, member_id)
);
create index gym_member_gear_sets_member_idx on public.gym_member_gear_sets (member_id);
create unique index gym_member_gear_sets_one_default on public.gym_member_gear_sets (member_id) where is_default;

-- Which gear a member uses for a team template: a set of theirs, or null = the builds' manual gear numbers.
create table public.gym_member_team_gear (
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  member_id uuid not null references public.gym_roster_members(id) on delete cascade,
  team_id uuid not null references public.gym_team_templates(id) on delete cascade,
  gear_set_id uuid,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  primary key (member_id, team_id),
  -- The set must be the same member's; deleting the set drops the choice (the member's default applies again).
  foreign key (gear_set_id, member_id) references public.gym_member_gear_sets (id, member_id) on delete cascade
);
create index gym_member_team_gear_team_idx on public.gym_member_team_gear (team_id);

-- Member, set and team all belong to the row's gym.
create function public.check_gear_gym() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.gym_roster_members m where m.id = new.member_id and m.gym_id = new.gym_id) then
    raise exception 'Roster player is not in this gym';
  end if;
  if tg_table_name = 'gym_member_team_gear'
    and not exists (select 1 from public.gym_team_templates t where t.id = (to_jsonb(new)->>'team_id')::uuid and t.gym_id = new.gym_id) then
    raise exception 'Team is not in this gym';
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  if tg_table_name = 'gym_member_gear_sets' and tg_op = 'UPDATE' then
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  return new;
end $$;
create trigger gym_member_gear_sets_check before insert or update on public.gym_member_gear_sets
  for each row execute function public.check_gear_gym();
create trigger gym_member_team_gear_check before insert or update on public.gym_member_team_gear
  for each row execute function public.check_gear_gym();

alter table public.gym_member_gear_sets enable row level security;
alter table public.gym_member_team_gear enable row level security;
create policy "gym reads gear sets" on public.gym_member_gear_sets for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "owners and admins insert gear sets" on public.gym_member_gear_sets for insert to authenticated
  with check (public.can_write_member_build(gym_id, member_id));
create policy "owners and admins update gear sets" on public.gym_member_gear_sets for update to authenticated
  using (public.can_write_member_build(gym_id, member_id)) with check (public.can_write_member_build(gym_id, member_id));
create policy "owners and admins delete gear sets" on public.gym_member_gear_sets for delete to authenticated
  using (public.can_write_member_build(gym_id, member_id));
create policy "gym reads team gear" on public.gym_member_team_gear for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "owners and admins insert team gear" on public.gym_member_team_gear for insert to authenticated
  with check (public.can_write_member_build(gym_id, member_id));
create policy "owners and admins update team gear" on public.gym_member_team_gear for update to authenticated
  using (public.can_write_member_build(gym_id, member_id)) with check (public.can_write_member_build(gym_id, member_id));
create policy "owners and admins delete team gear" on public.gym_member_team_gear for delete to authenticated
  using (public.can_write_member_build(gym_id, member_id));
revoke all on public.gym_member_gear_sets, public.gym_member_team_gear from anon, authenticated;
grant select, insert, update, delete on public.gym_member_gear_sets, public.gym_member_team_gear to authenticated;

-- Make a set the member's default (or, p_default false, clear it).
create function public.set_default_member_gear_set(p_set_id uuid, p_default boolean default true)
returns void language plpgsql security invoker set search_path = '' as $$
declare s public.gym_member_gear_sets;
begin
  select * into s from public.gym_member_gear_sets where id = p_set_id;
  if s.id is null then raise exception 'Gear set not found'; end if;
  if p_default then
    update public.gym_member_gear_sets set is_default = false where member_id = s.member_id and is_default and id <> s.id;
  end if;
  update public.gym_member_gear_sets set is_default = p_default where id = s.id;
  if not found then raise exception 'Not allowed to change this gear set'; end if;
end $$;
revoke all on function public.set_default_member_gear_set(uuid, boolean) from public, anon;
grant execute on function public.set_default_member_gear_set(uuid, boolean) to authenticated;

/* ---------------- Discord bot (/gvg gear), same conventions as 20261214040000 ---------------- */

create function public.discord_gear_set_json(s public.gym_member_gear_sets)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', s.id, 'memberSlug', (select member_slug from public.gym_roster_members where id = s.member_id),
    'name', s.name, 'isDefault', s.is_default, 'slots', s.slots, 'notes', s.notes, 'updatedAt', s.updated_at)
$$;

-- Create or update a gear set (shape as shared/gear-sets.mjs). isDefault true also makes it the member's default.
create function public.save_discord_gear_set(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_set jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; v_gym uuid; v_owner uuid; v_id uuid; existing public.gym_member_gear_sets; saved public.gym_member_gear_sets; previous_sub text;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  v_gym := (context->>'gymId')::uuid;
  if jsonb_typeof(p_set) is distinct from 'object' then raise exception 'Gear set required'; end if;
  begin
    v_id := (p_set->>'id')::uuid;
  exception when others then raise exception 'Invalid gear set id';
  end;
  if v_id is null then raise exception 'Invalid gear set id'; end if;
  v_owner := public.discord_build_owner(context, p_set->>'memberSlug');
  select * into existing from public.gym_member_gear_sets where id = v_id;
  if existing.id is not null then
    if existing.gym_id <> v_gym then raise exception 'Gear set not found'; end if;
    if existing.member_id <> v_owner then
      perform public.discord_build_owner(context, (select member_slug from public.gym_roster_members where id = existing.member_id));
    end if;
  end if;
  if not public.gear_slots_valid(coalesce(p_set->'slots', '{}'::jsonb)) then raise exception 'Gear slots are malformed'; end if;

  previous_sub := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claim.sub', context->>'reportingProfileId', true);
  insert into public.gym_member_gear_sets as s (id, gym_id, member_id, name, slots, notes)
    values (v_id, v_gym, v_owner, btrim(coalesce(p_set->>'name', '')), coalesce(p_set->'slots', '{}'::jsonb), coalesce(p_set->>'notes', ''))
  on conflict (id) do update set member_id = excluded.member_id, name = excluded.name, slots = excluded.slots, notes = excluded.notes
  returning * into saved;
  if coalesce((p_set->>'isDefault')::boolean, false) and not saved.is_default then
    update public.gym_member_gear_sets set is_default = false where member_id = saved.member_id and is_default and id <> saved.id;
    update public.gym_member_gear_sets set is_default = true where id = saved.id returning * into saved;
  end if;
  perform set_config('request.jwt.claim.sub', coalesce(previous_sub, ''), true);
  return public.discord_gear_set_json(saved);
end $$;

create function public.set_default_discord_gear_set(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_set_id uuid, p_default boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; s public.gym_member_gear_sets; previous_sub text;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  select * into s from public.gym_member_gear_sets where id = p_set_id and gym_id = (context->>'gymId')::uuid;
  if s.id is null then raise exception 'That gear set no longer exists'; end if;
  perform public.discord_build_owner(context, (select member_slug from public.gym_roster_members where id = s.member_id));
  previous_sub := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claim.sub', context->>'reportingProfileId', true);
  if p_default then
    update public.gym_member_gear_sets set is_default = false where member_id = s.member_id and is_default and id <> s.id;
  end if;
  update public.gym_member_gear_sets set is_default = coalesce(p_default, false) where id = s.id returning * into s;
  perform set_config('request.jwt.claim.sub', coalesce(previous_sub, ''), true);
  return public.discord_gear_set_json(s);
end $$;

create function public.delete_discord_gear_set(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_set_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare context jsonb; s public.gym_member_gear_sets;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  select * into s from public.gym_member_gear_sets where id = p_set_id and gym_id = (context->>'gymId')::uuid;
  if s.id is null then return false; end if;
  perform public.discord_build_owner(context, (select member_slug from public.gym_roster_members where id = s.member_id));
  delete from public.gym_member_gear_sets where id = s.id;
  return true;
end $$;

-- A member's gear for one team: p_choice 'set' (p_gear_set_id, one of theirs), 'manual' (builds' numbers) or
-- 'default' (remove the choice: their default set applies). Returns {memberSlug, teamId, choice, gearSetId}.
create function public.set_discord_team_gear(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_member_slug text, p_team_id uuid, p_choice text, p_gear_set_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; v_gym uuid; v_owner uuid; previous_sub text;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  v_gym := (context->>'gymId')::uuid;
  v_owner := public.discord_build_owner(context, p_member_slug);
  if not exists (select 1 from public.gym_team_templates where id = p_team_id and gym_id = v_gym) then raise exception 'That team no longer exists'; end if;
  if p_choice not in ('set', 'manual', 'default') then raise exception 'Choice must be set, manual or default'; end if;
  if p_choice = 'set' and not exists (select 1 from public.gym_member_gear_sets where id = p_gear_set_id and member_id = v_owner) then
    raise exception 'That gear set is not %''s', p_member_slug;
  end if;
  previous_sub := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claim.sub', context->>'reportingProfileId', true);
  if p_choice = 'default' then
    delete from public.gym_member_team_gear where member_id = v_owner and team_id = p_team_id;
  else
    insert into public.gym_member_team_gear (gym_id, member_id, team_id, gear_set_id)
      values (v_gym, v_owner, p_team_id, case when p_choice = 'set' then p_gear_set_id end)
    on conflict (member_id, team_id) do update set gear_set_id = excluded.gear_set_id;
  end if;
  perform set_config('request.jwt.claim.sub', coalesce(previous_sub, ''), true);
  return jsonb_build_object('memberSlug', p_member_slug, 'teamId', p_team_id, 'choice', p_choice,
    'gearSetId', case when p_choice = 'set' then p_gear_set_id end);
end $$;

revoke all on function public.discord_gear_set_json(public.gym_member_gear_sets) from public, anon, authenticated;
revoke all on function public.check_gear_gym() from public, anon, authenticated;
revoke all on function
  public.save_discord_gear_set(text,text,text,text[],bigint,jsonb),
  public.set_default_discord_gear_set(text,text,text,text[],bigint,uuid,boolean),
  public.delete_discord_gear_set(text,text,text,text[],bigint,uuid),
  public.set_discord_team_gear(text,text,text,text[],bigint,text,uuid,text,uuid)
  from public, anon, authenticated;
grant execute on function
  public.save_discord_gear_set(text,text,text,text[],bigint,jsonb),
  public.set_default_discord_gear_set(text,text,text,text[],bigint,uuid,boolean),
  public.delete_discord_gear_set(text,text,text,text[],bigint,uuid),
  public.set_discord_team_gear(text,text,text,text[],bigint,text,uuid,text,uuid)
  to service_role;

notify pgrst, 'reload schema';

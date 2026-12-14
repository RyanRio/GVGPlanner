-- Saved sync pair builds for the Teams tab damage check (BattlePlanner engine).
-- * A build belongs to a roster member, or to nobody: a gym "standard build" preset.
-- * Members may keep several builds per pair; at most one is their default for that pair.
-- * Move level / EX / EX role / superawakening may be null = follow the member's imported roster
--   (member_current_roster), so copied builds use the new owner's progress.
-- * Everyone in the gym reads all builds (to compare and copy). A Discord-linked member writes their
--   own builds; admins write any build, including standard builds. Guests read nothing (current_gym_id()
--   is null for them).

-- The roster member the signed-in Discord account is linked to (same link as discord_web_membership()).
create function public.current_roster_member_id()
returns uuid
language sql stable security definer set search_path = '' as $$
  select m.id
  from auth.identities d
  join public.gym_discord_member_links l on l.discord_user_id = d.provider_id
  join public.gym_discord_integrations i on i.guild_id = l.guild_id and i.enabled
  join public.gym_roster_members m on m.gym_id = i.gym_id and m.member_slug = l.member_slug and m.is_active
  where d.user_id = auth.uid() and d.provider = 'discord' and m.gym_id = public.current_gym_id()
  order by i.guild_id
  limit 1
$$;
revoke all on function public.current_roster_member_id() from public, anon;
grant execute on function public.current_roster_member_id() to authenticated;

create table public.gym_member_builds (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  member_id uuid references public.gym_roster_members(id) on delete cascade,
  pair_id text not null references public.sync_pairs(id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  is_default boolean not null default false,
  move_level smallint check (move_level between 1 and 5),
  is_ex boolean,
  ex_role_unlocked boolean,
  superawakening smallint check (superawakening between 0 and 5),
  potential smallint not null default 0 check (potential between 0 and 20),
  level smallint not null default 200 check (level between 1 and 200),
  lucky_skill_id bigint,
  -- BattlePlanner grid cell ids (StructuredPair.grid[].cellId), checked against the pair in the app/engine.
  grid_cell_ids bigint[] not null default '{}' check (cardinality(grid_cell_ids) <= 80),
  grid_link text not null default '' check (char_length(grid_link) <= 4000),
  gear jsonb not null default '{"attack":0,"specialAttack":0,"moveDamagePercent":0,"syncDamagePercent":0}'
    check (jsonb_typeof(gear) = 'object'),
  notes text not null default '' check (char_length(notes) <= 500),
  copied_from uuid references public.gym_member_builds(id) on delete set null,
  created_by uuid references public.profiles(id) default auth.uid(),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not (ex_role_unlocked and is_ex is false))
);
create index gym_member_builds_pair_idx on public.gym_member_builds (gym_id, pair_id);
create index gym_member_builds_member_idx on public.gym_member_builds (member_id);
create unique index gym_member_builds_one_default on public.gym_member_builds (member_id, pair_id)
  where is_default and member_id is not null;
create unique index gym_member_builds_one_default_preset on public.gym_member_builds (gym_id, pair_id)
  where is_default and member_id is null;

-- Writable by an admin, or by the member the build belongs to. Standard builds (member_id null) are admin-only.
create function public.can_write_member_build(p_gym_id uuid, p_member_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select p_gym_id = public.current_gym_id()
    and (p_member_id is null or exists (
      select 1 from public.gym_roster_members m where m.id = p_member_id and m.gym_id = p_gym_id))
    and (public.current_profile_role() = 'admin'
      or (p_member_id is not null and p_member_id = public.current_roster_member_id()))
$$;
revoke all on function public.can_write_member_build(uuid, uuid) from public, anon;
grant execute on function public.can_write_member_build(uuid, uuid) to authenticated;

alter table public.gym_member_builds enable row level security;
create policy "gym reads member builds" on public.gym_member_builds for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "owners and admins insert member builds" on public.gym_member_builds for insert to authenticated
  with check (public.can_write_member_build(gym_id, member_id));
create policy "owners and admins update member builds" on public.gym_member_builds for update to authenticated
  using (public.can_write_member_build(gym_id, member_id))
  with check (public.can_write_member_build(gym_id, member_id));
create policy "owners and admins delete member builds" on public.gym_member_builds for delete to authenticated
  using (public.can_write_member_build(gym_id, member_id));
revoke all on public.gym_member_builds from anon, authenticated;
grant select, insert, update, delete on public.gym_member_builds to authenticated;

create function public.touch_member_build() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  return new;
end $$;
create trigger gym_member_builds_touch before insert or update on public.gym_member_builds
  for each row execute function public.touch_member_build();

-- Make one build the default for its owner and pair (clears the previous default in the same statement order).
create function public.set_default_member_build(p_build_id uuid)
returns void
language plpgsql security invoker set search_path = '' as $$
declare b public.gym_member_builds;
begin
  select * into b from public.gym_member_builds where id = p_build_id;
  if b.id is null then raise exception 'Build not found'; end if;
  update public.gym_member_builds set is_default = false
    where gym_id = b.gym_id and pair_id = b.pair_id and is_default and id <> b.id
      and member_id is not distinct from b.member_id;
  update public.gym_member_builds set is_default = true where id = b.id;
  if not found then raise exception 'Not allowed to change this build'; end if;
end $$;
revoke all on function public.set_default_member_build(uuid) from public, anon;
grant execute on function public.set_default_member_build(uuid) to authenticated;

notify pgrst, 'reload schema';

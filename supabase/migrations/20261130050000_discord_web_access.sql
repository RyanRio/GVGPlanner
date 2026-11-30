-- Discord links are the source of gym access for Discord-authenticated users.
-- Existing explicitly provisioned memberships still support local development
-- and the Discord worker's delegated reporting profile.
create function public.discord_web_membership()
returns table (gym_id uuid, display_name text)
language sql stable security definer set search_path = '' as $$
  select i.gym_id, m.display_name
  from auth.identities d
  join public.gym_discord_member_links l on l.discord_user_id = d.provider_id
  join public.gym_discord_integrations i on i.guild_id = l.guild_id and i.enabled
  join public.gym_roster_members m
    on m.gym_id = i.gym_id and m.member_slug = l.member_slug and m.is_active
  where d.user_id = auth.uid() and d.provider = 'discord'
  order by i.guild_id
  limit 1
$$;
revoke all on function public.discord_web_membership() from public, anon, authenticated;

create or replace function public.current_gym_id()
returns uuid
language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is null then (
      select g.id from public.gyms g
      where current_setting('role') = 'service_role'
        or (current_setting('role') = 'none' and session_user in ('postgres', 'supabase_admin'))
      order by g.created_at, g.id limit 1
    )
    when exists (
      select 1 from auth.identities d where d.user_id = auth.uid() and d.provider = 'discord'
    ) then (select m.gym_id from public.discord_web_membership() m)
    else (
      select m.gym_id from public.gym_members m where m.profile_id = auth.uid()
      order by m.joined_at, m.gym_id limit 1
    )
  end
$$;

create or replace function public.current_profile_role()
returns public.app_role
language sql stable security definer set search_path = '' as $$
  select p.app_role from public.profiles p
  where p.id = auth.uid() and public.current_gym_id() is not null
$$;

-- Only trusted provisioning can write roles. Retain self-service display names.
revoke insert, update, delete, truncate, references, trigger on public.profiles from public, anon, authenticated;
grant update (display_name) on public.profiles to authenticated;

drop policy "authenticated can read sync pair catalog" on public.sync_pairs;
create policy "gym members can read sync pair catalog" on public.sync_pairs
  for select to authenticated using ((select public.current_gym_id()) is not null);

create function public.open_planner_session()
returns table (id uuid, display_name text, app_role public.app_role)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_display_name text;
begin
  if v_user is null or public.current_gym_id() is null then return; end if;

  select m.display_name into v_display_name from public.discord_web_membership() m;
  if v_display_name is not null then
    insert into public.profiles (id, display_name, app_role)
    values (v_user, v_display_name, 'member')
    on conflict on constraint profiles_pkey do nothing;
  end if;

  return query
    select p.id, p.display_name, p.app_role from public.profiles p where p.id = v_user;
end
$$;
revoke all on function public.open_planner_session() from public, anon, authenticated;
grant execute on function public.open_planner_session() to authenticated;

-- current_gym_id now verifies membership for both Discord and provisioned users.
create or replace function public.assert_battle_member(p_challenge uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_gym uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select c.gym_id into v_gym from public.gym_challenges c
    where c.id = p_challenge and c.gym_id = public.current_gym_id();
  if v_gym is null then raise exception 'Challenge not found for your gym'; end if;
  return v_gym;
end
$$;

create or replace function public.can_join_gvg_topic(p_topic text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is not null
      and p_topic ~ '^gvg:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then exists (
    select 1 from public.gym_challenges c
    where c.id = substr(p_topic, 5)::uuid and c.gym_id = public.current_gym_id()
  ) else false end
$$;

notify pgrst, 'reload schema';

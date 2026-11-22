-- The Discord worker is a trusted server. No service key or Discord identity
-- claims are accepted from the browser/shared member login.
create table public.gym_discord_integrations (
  guild_id text primary key check (guild_id ~ '^[0-9]{17,20}$'),
  gym_id uuid not null references public.gyms(id) on delete cascade,
  reporting_profile_id uuid not null references public.profiles(id) on delete restrict,
  channel_ids text[] not null check (cardinality(channel_ids) > 0),
  officer_role_ids text[] not null default '{}',
  officer_user_ids text[] not null default '{}',
  allow_manage_guild boolean not null default true,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
create table public.gym_discord_member_links (
  guild_id text not null references public.gym_discord_integrations(guild_id) on delete cascade,
  discord_user_id text not null check (discord_user_id ~ '^[0-9]{17,20}$'),
  member_slug text not null,
  linked_by text not null,
  updated_at timestamptz not null default now(),
  primary key(guild_id, discord_user_id),
  unique(guild_id, member_slug)
);
create table public.gym_discord_report_events (
  interaction_id text primary key check (interaction_id ~ '^[0-9]{17,20}$'),
  guild_id text not null references public.gym_discord_integrations(guild_id) on delete restrict,
  channel_id text not null,
  actor_discord_user_id text not null,
  report_id uuid not null references public.gym_battle_reports(id) on delete cascade,
  report_revision integer not null,
  expected_revision integer not null,
  payload jsonb not null,
  recorded_at timestamptz not null default now()
);
alter table public.gym_discord_integrations enable row level security;
alter table public.gym_discord_member_links enable row level security;
alter table public.gym_discord_report_events enable row level security;
revoke all on public.gym_discord_integrations, public.gym_discord_member_links, public.gym_discord_report_events from public, anon, authenticated;
grant all on public.gym_discord_integrations, public.gym_discord_member_links, public.gym_discord_report_events to service_role;

create function public.require_discord_context(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare integration public.gym_discord_integrations; member text; officer boolean;
begin
  select * into integration from public.gym_discord_integrations where guild_id = p_guild_id and enabled;
  if integration.guild_id is null then raise exception 'Discord guild is not enabled'; end if;
  if p_channel_id is null or not coalesce(p_channel_id = any(integration.channel_ids), false) then raise exception 'Use an approved reporting channel'; end if;
  if p_actor_id is null or p_actor_id !~ '^[0-9]{17,20}$' then raise exception 'Discord actor required'; end if;
  officer := coalesce(p_actor_id = any(integration.officer_user_ids) or p_role_ids && integration.officer_role_ids
    or (integration.allow_manage_guild and (p_permissions & 40) <> 0), false);
  select member_slug into member from public.gym_discord_member_links where guild_id = p_guild_id and discord_user_id = p_actor_id;
  if not exists(select 1 from public.profiles where id = integration.reporting_profile_id and app_role = 'admin') then raise exception 'Reporting profile must be an admin'; end if;
  return jsonb_build_object('gymId',integration.gym_id,'reportingProfileId',integration.reporting_profile_id,'memberId',member,'officer',officer);
end $$;

create function public.read_discord_battle_context(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; challenge uuid;
begin
  context := public.require_discord_context(p_guild_id,p_channel_id,p_actor_id,p_role_ids,p_permissions);
  select id into challenge from public.gym_challenges where gym_id = (context->>'gymId')::uuid and is_current;
  return jsonb_build_object('actor',context,'challenge',
    (select jsonb_build_object('id',c.id,'name',c.name,'leaders',(select jsonb_agg(jsonb_build_object('slot',slot_number,'name',leader_name,'weakness',weakness_type) order by slot_number) from public.gym_challenge_leaders where challenge_id = c.id)) from public.gym_challenges c where c.id = challenge),
    'workspace',case when challenge is null then null else public.read_battle_workspace(challenge) end,
    'members',(select coalesce(jsonb_agg(jsonb_build_object('id',member_slug,'name',display_name,'active',is_active) order by display_name),'[]') from public.gym_roster_members where gym_id = (context->>'gymId')::uuid),
    'links',(select coalesce(jsonb_agg(jsonb_build_object('userId',discord_user_id,'memberId',member_slug)),'[]') from public.gym_discord_member_links where guild_id = p_guild_id));
end $$;

create function public.link_discord_battle_member(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint, p_user_id text, p_member_slug text)
returns void language plpgsql security definer set search_path = public as $$
declare context jsonb;
begin
  context := public.require_discord_context(p_guild_id,p_channel_id,p_actor_id,p_role_ids,p_permissions);
  if not (context->>'officer')::boolean then raise exception 'Only gym officers can link Discord identities'; end if;
  if p_user_id is null or p_user_id !~ '^[0-9]{17,20}$' then raise exception 'Discord user required'; end if;
  if p_member_slug is null then
    delete from public.gym_discord_member_links where guild_id = p_guild_id and discord_user_id = p_user_id;
  else
    if not exists(select 1 from public.gym_roster_members where gym_id = (context->>'gymId')::uuid and member_slug = p_member_slug and is_active) then raise exception 'Choose an active roster member in this gym'; end if;
    insert into public.gym_discord_member_links(guild_id,discord_user_id,member_slug,linked_by) values(p_guild_id,p_user_id,p_member_slug,p_actor_id)
      on conflict(guild_id,discord_user_id) do update set member_slug = excluded.member_slug, linked_by = p_actor_id, updated_at = now();
  end if;
end $$;

create function public.record_discord_battle_report(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_interaction_id text, p_challenge_id uuid, p_report_id uuid, p_expected_revision integer, p_report jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare context jsonb; event public.gym_discord_report_events; existing public.gym_battle_reports; previous_sub text; revision integer;
begin
  context := public.require_discord_context(p_guild_id,p_channel_id,p_actor_id,p_role_ids,p_permissions);
  if not exists(select 1 from public.gym_challenges where id = p_challenge_id and gym_id = (context->>'gymId')::uuid) then raise exception 'Challenge does not belong to this Discord gym'; end if;
  if p_interaction_id is null or p_interaction_id !~ '^[0-9]{17,20}$' then raise exception 'Discord interaction required'; end if;
  select * into existing from public.gym_battle_reports where id = p_report_id;
  if not (context->>'officer')::boolean and (context->>'memberId' is null
    or p_report->>'memberId' is distinct from context->>'memberId'
    or (existing.id is not null and existing.member_slug is distinct from context->>'memberId')) then raise exception 'You may only report for your linked roster player'; end if;
  perform pg_advisory_xact_lock(hashtextextended('discord:' || p_interaction_id,0));
  select * into event from public.gym_discord_report_events where interaction_id = p_interaction_id;
  if event.interaction_id is not null then
    if event.guild_id <> p_guild_id or event.channel_id <> p_channel_id or event.actor_discord_user_id <> p_actor_id
      or event.report_id <> p_report_id or event.expected_revision is distinct from p_expected_revision or event.payload is distinct from p_report then
      raise exception 'Discord interaction already recorded with different content' using errcode = 'PT409';
    end if;
    return event.report_revision;
  end if;
  previous_sub := current_setting('request.jwt.claim.sub',true);
  perform set_config('request.jwt.claim.sub',context->>'reportingProfileId',true);
  revision := public.record_battle_report(p_challenge_id,p_report_id,p_expected_revision,p_report);
  perform set_config('request.jwt.claim.sub',coalesce(previous_sub,''),true);
  insert into public.gym_discord_report_events(interaction_id,guild_id,channel_id,actor_discord_user_id,report_id,report_revision,expected_revision,payload)
    values(p_interaction_id,p_guild_id,p_channel_id,p_actor_id,p_report_id,revision,p_expected_revision,p_report);
  return revision;
end $$;
revoke all on function public.require_discord_context(text,text,text,text[],bigint),public.read_discord_battle_context(text,text,text,text[],bigint),public.link_discord_battle_member(text,text,text,text[],bigint,text,text),public.record_discord_battle_report(text,text,text,text[],bigint,text,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.read_discord_battle_context(text,text,text,text[],bigint),public.link_discord_battle_member(text,text,text,text[],bigint,text,text),public.record_discord_battle_report(text,text,text,text[],bigint,text,uuid,uuid,integer,jsonb) to service_role;

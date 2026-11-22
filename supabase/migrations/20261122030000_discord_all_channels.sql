-- Explicit opt-in for commands throughout the configured Discord guild.
alter table public.gym_discord_integrations add column allow_all_channels boolean not null default false;
alter table public.gym_discord_integrations drop constraint gym_discord_integrations_channel_ids_check;
alter table public.gym_discord_integrations add constraint gym_discord_integrations_channel_policy_check
  check (allow_all_channels or cardinality(channel_ids) > 0);

create or replace function public.require_discord_context(p_guild_id text,p_channel_id text,p_actor_id text,p_role_ids text[],p_permissions bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare integration public.gym_discord_integrations; member text; officer boolean;
begin
  select * into integration from public.gym_discord_integrations where guild_id = p_guild_id and enabled;
  if integration.guild_id is null then raise exception 'Discord guild is not enabled'; end if;
  if p_channel_id is null or p_channel_id !~ '^[0-9]{17,20}$'
    or (not integration.allow_all_channels and not coalesce(p_channel_id = any(integration.channel_ids),false)) then
    raise exception 'Use an approved reporting channel';
  end if;
  if p_actor_id is null or p_actor_id !~ '^[0-9]{17,20}$' then raise exception 'Discord actor required'; end if;
  officer := coalesce(p_actor_id = any(integration.officer_user_ids) or p_role_ids && integration.officer_role_ids
    or (integration.allow_manage_guild and (p_permissions & 40) <> 0),false);
  select member_slug into member from public.gym_discord_member_links where guild_id = p_guild_id and discord_user_id = p_actor_id;
  if not exists(select 1 from public.profiles where id = integration.reporting_profile_id and app_role = 'admin') then raise exception 'Reporting profile must be an admin'; end if;
  return jsonb_build_object('gymId',integration.gym_id,'reportingProfileId',integration.reporting_profile_id,'memberId',member,'officer',officer);
end $$;
notify pgrst, 'reload schema';

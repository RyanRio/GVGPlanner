-- New hosted Supabase projects do not grant Data API table access by default.
-- The bot's discovery and configuration tools read the gym and delegated profile.
grant select on public.gyms, public.profiles to service_role;
grant select on public.gym_challenges, public.gym_roster_members, public.sync_pairs to service_role;

-- Member roster uploads are limited to the roster entry approved by the officer.
-- The explicitly provisioned local importer keeps its existing bulk workflow.
alter function public.import_member_roster(text, text, jsonb, jsonb, jsonb)
  rename to import_member_roster_internal;
revoke all on function public.import_member_roster_internal(text, text, jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;

create function public.import_member_roster(
  p_member_slug text,
  p_display_name text,
  p_raw_payload jsonb,
  p_imported_pairs jsonb,
  p_unmatched_keys jsonb default '[]'::jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.current_profile_role() is distinct from 'admin' and exists (
    select 1 from auth.identities d where d.user_id = auth.uid() and d.provider = 'discord'
  ) and not exists (
    select 1 from auth.identities d
    join public.gym_discord_member_links l on l.discord_user_id = d.provider_id
    join public.gym_discord_integrations i on i.guild_id = l.guild_id and i.enabled
    where d.user_id = auth.uid() and d.provider = 'discord'
      and i.gym_id = public.current_gym_id() and l.member_slug = btrim(p_member_slug)
  ) then
    raise exception 'You may only import your linked roster';
  end if;
  return public.import_member_roster_internal(
    p_member_slug, p_display_name, p_raw_payload, p_imported_pairs, p_unmatched_keys
  );
end
$$;
revoke all on function public.import_member_roster(text, text, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.import_member_roster(text, text, jsonb, jsonb, jsonb) to authenticated;
notify pgrst, 'reload schema';

-- Discord Activity (sync grid editor inside Discord, docs/DISCORD-ACTIVITY.md): one read for the Cloudflare Worker.
-- The Worker verifies the Discord access token itself, then calls this and the bot's existing write functions
-- (save_discord_member_build, ...) with the service role, so the activity has exactly the bot's permissions:
-- require_discord_context checks the enabled guild, channel, officer roles and roster link.
-- Everyone in the gym can read every build (as on the website and /gvg build), so p_member_slug may name any
-- roster player; it defaults to the actor's linked player.
create function public.read_discord_activity_context(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_member_slug text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare context jsonb; v_gym uuid; v_slug text; v_member public.gym_roster_members;
begin
  context := public.require_discord_context(p_guild_id, p_channel_id, p_actor_id, p_role_ids, p_permissions);
  v_gym := (context->>'gymId')::uuid;
  v_slug := coalesce(nullif(p_member_slug, ''), context->>'memberId');
  if v_slug is not null then
    select * into v_member from public.gym_roster_members where gym_id = v_gym and member_slug = v_slug;
    if v_member.id is null then raise exception 'Unknown roster player %', v_slug; end if;
  end if;
  return jsonb_build_object(
    'actor', jsonb_build_object('memberId', context->>'memberId', 'officer', coalesce((context->>'officer')::boolean, false)),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', member_slug, 'name', display_name, 'active', is_active) order by display_name), '[]')
      from public.gym_roster_members where gym_id = v_gym),
    'member', v_slug,
    'builds', case when v_member.id is null then '[]'::jsonb else
      (select coalesce(jsonb_agg(public.discord_member_build_json(b) order by b.updated_at desc), '[]') from public.gym_member_builds b
        where b.gym_id = v_gym and b.member_id = v_member.id) end,
    'roster', case when v_member.id is null then '[]'::jsonb else
      (select coalesce(jsonb_agg(jsonb_build_object('pairId', r.pair_id, 'label', p.display_label, 'syncLevel', r.sync_level, 'isEx', r.is_ex,
          'rawValue', coalesce(r.metadata->>'raw_value', '')) order by p.display_label), '[]')
        from public.member_current_roster r join public.sync_pairs p on p.id = r.pair_id where r.member_id = v_member.id) end,
    'labels', (select coalesce(jsonb_object_agg(p.id, p.display_label), '{}') from public.sync_pairs p
      where p.id in (select pair_id from public.gym_member_builds where gym_id = v_gym and member_id = v_member.id)));
end $$;

revoke all on function public.read_discord_activity_context(text,text,text,text[],bigint,text) from public, anon, authenticated;
grant execute on function public.read_discord_activity_context(text,text,text,text[],bigint,text) to service_role;

notify pgrst, 'reload schema';

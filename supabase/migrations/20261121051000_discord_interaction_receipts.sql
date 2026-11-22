-- Replay a confirmed receipt before rebuilding a report from newer planner state.
create function public.read_discord_battle_receipt(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint, p_interaction_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.require_discord_context(p_guild_id,p_channel_id,p_actor_id,p_role_ids,p_permissions);
  return (select jsonb_build_object('reportId',report_id,'revision',report_revision,'report',payload)
    from public.gym_discord_report_events where interaction_id = p_interaction_id
      and guild_id = p_guild_id and channel_id = p_channel_id and actor_discord_user_id = p_actor_id);
end $$;
revoke all on function public.read_discord_battle_receipt(text,text,text,text[],bigint,text) from public,anon,authenticated;
grant execute on function public.read_discord_battle_receipt(text,text,text,text[],bigint,text) to service_role;

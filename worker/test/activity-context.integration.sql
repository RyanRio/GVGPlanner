-- Local Supabase; the fake guild, links and builds all roll back. Needs migration 20261214060000_discord_activity.sql.
-- Get-Content -Raw worker/test/activity-context.integration.sql | docker exec -i supabase_db_gvgplanner psql -U postgres -d postgres -v ON_ERROR_STOP=1
begin;
do $$
declare admin_id uuid; member_ids text[]; pair_id text;
begin
  select id into strict admin_id from public.profiles where app_role = 'admin' limit 1;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  select array_agg(member_slug order by member_slug) into member_ids from
    (select member_slug from public.gym_roster_members where gym_id = public.current_gym_id() and is_active order by member_slug limit 2) m;
  if cardinality(member_ids) <> 2 then raise exception 'Import at least two roster players before running'; end if;
  select id into strict pair_id from public.sync_pairs order by id limit 1;
  insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, officer_role_ids, enabled)
    values ('999999999999999981', public.current_gym_id(), admin_id, array['999999999999999982'], array['999999999999999983'], array['999999999999999989'], true);
  insert into public.gym_discord_member_links (guild_id, discord_user_id, member_slug, linked_by) values
    ('999999999999999981', '999999999999999984', member_ids[1], '999999999999999983');
  perform set_config('test.member', member_ids[1], true);
  perform set_config('test.other', member_ids[2], true);
  perform set_config('test.pair', pair_id, true);
end $$;
set local role service_role;
do $$
declare
  g text := '999999999999999981'; ch text := '999999999999999982';
  me text := '999999999999999984'; stranger text := '999999999999999985'; officer text := '999999999999999983';
  member text := current_setting('test.member'); other text := current_setting('test.other'); pair text := current_setting('test.pair');
  b1 uuid := gen_random_uuid(); ctx jsonb; failed boolean;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  -- A linked member sees their own player, roster and builds (including one saved through the bot's function).
  perform public.save_discord_member_build(g, ch, me, '{}', 0, jsonb_build_object('id', b1, 'memberSlug', member, 'pairId', pair,
    'name', 'Activity test', 'potential', 0, 'level', 200, 'gridCellIds', '[1,2]'::jsonb,
    'gear', '{"attack":0,"specialAttack":0,"moveDamagePercent":0,"syncDamagePercent":0}'::jsonb));
  ctx := public.read_discord_activity_context(g, ch, me, '{}', 0);
  if ctx->>'member' <> member or (ctx->'actor'->>'officer')::boolean or ctx->'actor'->>'memberId' <> member then raise exception 'Own context wrong: %', ctx->'actor'; end if;
  if not exists (select 1 from jsonb_array_elements(ctx->'builds') b where b->>'id' = b1::text and b->'gridCellIds' = '[1,2]'::jsonb) then raise exception 'Own build missing'; end if;
  if ctx->'labels'->>pair is null then raise exception 'Pair label missing'; end if;
  if jsonb_array_length(ctx->'members') < 2 or jsonb_typeof(ctx->'roster') <> 'array' then raise exception 'Members/roster missing'; end if;
  -- Members may read another player's builds (as on the website); writes stay guarded by save_discord_member_build.
  ctx := public.read_discord_activity_context(g, ch, me, '{}', 0, other);
  if ctx->>'member' <> other or exists (select 1 from jsonb_array_elements(ctx->'builds') b where b->>'id' = b1::text) then raise exception 'Other player context wrong'; end if;
  -- Officers by user id or by role; an unlinked non-officer gets no player.
  if not (public.read_discord_activity_context(g, ch, officer, '{}', 0)->'actor'->>'officer')::boolean then raise exception 'Officer by id not recognised'; end if;
  if not (public.read_discord_activity_context(g, ch, stranger, array['999999999999999989'], 0)->'actor'->>'officer')::boolean then raise exception 'Officer by role not recognised'; end if;
  ctx := public.read_discord_activity_context(g, ch, stranger, '{}', 0);
  if ctx->>'member' is not null or jsonb_array_length(ctx->'builds') <> 0 or (ctx->'actor'->>'officer')::boolean then raise exception 'Stranger context wrong: %', ctx; end if;
  -- Wrong channel, disabled guild and unknown players are refused.
  failed := false; begin perform public.read_discord_activity_context(g, '999999999999999986', me, '{}', 0); exception when others then failed := true; end;
  if not failed then raise exception 'Unapproved channel accepted'; end if;
  failed := false; begin perform public.read_discord_activity_context('999999999999999987', ch, me, '{}', 0); exception when others then failed := true; end;
  if not failed then raise exception 'Unknown guild accepted'; end if;
  failed := false; begin perform public.read_discord_activity_context(g, ch, me, '{}', 0, 'no-such-player'); exception when others then failed := true; end;
  if not failed then raise exception 'Unknown player accepted'; end if;
  raise notice 'activity context integration: ok';
end $$;
rollback;

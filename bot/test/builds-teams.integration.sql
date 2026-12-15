-- Local Supabase; the fake guild, links, builds and team edits all roll back.
-- Get-Content -Raw bot/test/builds-teams.integration.sql | docker exec -i supabase_db_gvgplanner psql -U postgres -d postgres -v ON_ERROR_STOP=1
begin;
do $$
declare admin_id uuid; member_ids text[]; pair_ids text[]; team uuid;
begin
  select id into strict admin_id from public.profiles where app_role = 'admin' limit 1;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  select array_agg(member_slug order by member_slug) into member_ids from
    (select member_slug from public.gym_roster_members where gym_id = public.current_gym_id() and is_active order by member_slug limit 2) m;
  if cardinality(member_ids) <> 2 then raise exception 'Import at least two roster players before running'; end if;
  select array_agg(id order by id) into pair_ids from (select id from public.sync_pairs order by id limit 3) p;
  insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
    values ('999999999999999991', public.current_gym_id(), admin_id, array['999999999999999992'], array['999999999999999993'], true);
  insert into public.gym_discord_member_links (guild_id, discord_user_id, member_slug, linked_by) values
    ('999999999999999991', '999999999999999994', member_ids[1], '999999999999999993'),
    ('999999999999999991', '999999999999999995', member_ids[2], '999999999999999993');
  insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots)
    values (public.current_gym_id(), 'Bot test team', 'Off-type', '{}', 'attack',
      jsonb_build_array(jsonb_build_object('pairId', pair_ids[1], 'alternates', '[]'::jsonb)))
    returning id into team;
  perform set_config('test.member', member_ids[1], true);
  perform set_config('test.other', member_ids[2], true);
  perform set_config('test.pair', pair_ids[1], true);
  perform set_config('test.pair2', pair_ids[2], true);
  perform set_config('test.pair3', pair_ids[3], true);
  perform set_config('test.team', team::text, true);
  perform set_config('test.admin', admin_id::text, true);
end $$;
set local role service_role;
do $$
declare
  g text := '999999999999999991'; ch text := '999999999999999992';
  me text := '999999999999999994'; mate text := '999999999999999995'; officer text := '999999999999999993';
  member text := current_setting('test.member'); other text := current_setting('test.other');
  pair text := current_setting('test.pair'); pair2 text := current_setting('test.pair2'); pair3 text := current_setting('test.pair3');
  team uuid := current_setting('test.team')::uuid;
  b1 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid(); b3 uuid := gen_random_uuid();
  saved jsonb; failed boolean; stamp timestamptz;
  gear jsonb := '{"attack":40,"specialAttack":0,"moveDamagePercent":10,"syncDamagePercent":5}';
begin
  perform set_config('request.jwt.claim.sub', '', true);

  -- A member saves their own build; values round-trip and the writer is the reporting profile.
  saved := public.save_discord_member_build(g, ch, me, '{}', 0, jsonb_build_object('id', b1, 'memberSlug', member, 'pairId', pair,
    'name', 'Crit', 'moveLevel', 5, 'isEx', true, 'exRoleUnlocked', null, 'superawakening', null, 'potential', 20, 'level', 200,
    'luckySkillId', 13016403, 'gridCellIds', '[1,2,3]'::jsonb, 'gridLink', 'https://pomatools.site/#/sync?data=x', 'gear', gear, 'notes', 'hi', 'isDefault', true));
  if saved->>'memberSlug' <> member or (saved->>'isDefault')::boolean is not true or saved->'gridCellIds' <> '[1,2,3]'::jsonb
    or (saved->'gear'->>'attack')::int <> 40 or saved->>'exRoleUnlocked' is not null then raise exception 'Own build not saved: %', saved; end if;
  if (select updated_by from public.gym_member_builds where id = b1) <> current_setting('test.admin')::uuid then raise exception 'Writer not recorded'; end if;

  -- A second default replaces the first; set_default flips back.
  saved := public.save_discord_member_build(g, ch, me, '{}', 0, jsonb_build_object('id', b2, 'memberSlug', member, 'pairId', pair,
    'name', 'Speed', 'potential', 0, 'level', 200, 'gridCellIds', '[]'::jsonb, 'gear', gear, 'isDefault', true));
  if (select is_default from public.gym_member_builds where id = b1) then raise exception 'Old default kept'; end if;
  saved := public.set_default_discord_member_build(g, ch, me, '{}', 0, b1);
  if not (saved->>'isDefault')::boolean or (select is_default from public.gym_member_builds where id = b2) then raise exception 'Default not moved'; end if;

  -- A member can't write, re-own, default or delete another player's builds.
  failed := false;
  begin perform public.save_discord_member_build(g, ch, me, '{}', 0, jsonb_build_object('id', b3, 'memberSlug', other, 'pairId', pair,
    'name', 'Theirs', 'gear', gear));
  exception when others then failed := sqlerrm like 'You can only change your own builds%'; end;
  if not failed then raise exception 'Member wrote another player''s build'; end if;
  failed := false;
  begin perform public.save_discord_member_build(g, ch, mate, '{}', 0, jsonb_build_object('id', b1, 'memberSlug', other, 'pairId', pair,
    'name', 'Stolen', 'gear', gear));
  exception when others then failed := sqlerrm like 'You can only change your own builds%'; end;
  if not failed then raise exception 'Member took over another player''s build'; end if;
  failed := false;
  begin perform public.set_default_discord_member_build(g, ch, mate, '{}', 0, b2);
  exception when others then failed := sqlerrm like 'You can only change your own builds%'; end;
  if not failed then raise exception 'Member changed another player''s default'; end if;
  failed := false;
  begin perform public.delete_discord_member_build(g, ch, mate, '{}', 0, b2);
  exception when others then failed := sqlerrm like 'You can only change your own builds%'; end;
  if not failed then raise exception 'Member deleted another player''s build'; end if;

  -- Bad values are refused: gear range, standard builds, unknown pairs.
  failed := false;
  begin perform public.save_discord_member_build(g, ch, me, '{}', 0, jsonb_build_object('id', b3, 'memberSlug', member, 'pairId', pair,
    'name', 'Bad', 'gear', '{"attack":40,"specialAttack":0,"moveDamagePercent":150,"syncDamagePercent":0}'::jsonb));
  exception when others then failed := sqlerrm like 'Gear moveDamagePercent%'; end;
  if not failed then raise exception 'Out-of-range gear accepted'; end if;
  failed := false;
  begin perform public.save_discord_member_build(g, ch, officer, '{}', 0, jsonb_build_object('id', b3, 'memberSlug', null, 'pairId', pair,
    'name', 'Standard', 'gear', gear));
  exception when others then failed := sqlerrm like 'Standard builds are edited on the planner website%'; end;
  if not failed then raise exception 'Standard build written from Discord'; end if;
  failed := false;
  begin perform public.save_discord_member_build(g, ch, me, '{}', 0, jsonb_build_object('id', b3, 'memberSlug', member, 'pairId', 'nope|0000',
    'name', 'X', 'gear', gear));
  exception when others then failed := sqlerrm like 'Unknown sync pair%'; end;
  if not failed then raise exception 'Unknown pair accepted'; end if;

  -- Officers write anyone's builds (a copy keeps its source link) and delete them.
  saved := public.save_discord_member_build(g, ch, officer, '{}', 0, jsonb_build_object('id', b3, 'memberSlug', other, 'pairId', pair,
    'name', 'Crit (from me)', 'gear', gear, 'gridCellIds', '[1,2,3]'::jsonb, 'copiedFromId', b1));
  if saved->>'memberSlug' <> other or (saved->>'copiedFromId')::uuid <> b1 then raise exception 'Officer copy not saved: %', saved; end if;
  if not public.delete_discord_member_build(g, ch, officer, '{}', 0, b3) then raise exception 'Officer delete failed'; end if;
  if public.delete_discord_member_build(g, ch, me, '{}', 0, b3) then raise exception 'Deleting a missing build should return false'; end if;
  if not public.delete_discord_member_build(g, ch, me, '{}', 0, b2) then raise exception 'Own delete failed'; end if;

  -- Team library: members are refused; officers edit with a version check.
  select updated_at into stamp from public.gym_team_templates where id = team;
  failed := false;
  begin perform public.save_discord_team_template(g, ch, me, '{}', 0, team, stamp, '{"name":"Mine now"}');
  exception when others then failed := sqlerrm like 'Only gym officers can edit the team library%'; end;
  if not failed then raise exception 'Member edited a team'; end if;
  -- Officers via Manage Guild permission (bit 32) count too.
  saved := public.save_discord_team_template(g, ch, mate, '{}', 32, team, stamp, jsonb_build_object('name', 'Renamed', 'notes', 'Sync 2nd',
    'slots', jsonb_build_array(jsonb_build_object('pairId', pair2, 'alternates', jsonb_build_array(pair3)), jsonb_build_object('pairId', pair))));
  if saved->>'name' <> 'Renamed' or saved->>'notes' <> 'Sync 2nd' or jsonb_array_length(saved->'slots') <> 2
    or saved->'slots'->0->>'pairId' <> pair2 or saved->'slots'->0->'alternates' <> jsonb_build_array(pair3)
    or (saved->'slots'->0->>'minMoveLevel')::int <> 1 then raise exception 'Team edit not saved: %', saved; end if;
  failed := false;
  begin perform public.save_discord_team_template(g, ch, officer, '{}', 0, team, stamp - interval '1 day', '{"name":"Stale"}');
  exception when others then failed := sqlstate = 'PT409'; end;
  if not failed then raise exception 'Stale team edit accepted'; end if;
  failed := false;
  begin perform public.save_discord_team_template(g, ch, officer, '{}', 0, team, (saved->>'updatedAt')::timestamptz,
    jsonb_build_object('slots', jsonb_build_array(jsonb_build_object('pairId', 'nope|0000'))));
  exception when others then failed := sqlerrm like 'Unknown sync pair%'; end;
  if not failed then raise exception 'Unknown team pair accepted'; end if;
  failed := false;
  begin perform public.save_discord_team_template(g, ch, officer, '{}', 0, team, (saved->>'updatedAt')::timestamptz, '{"slots":[]}');
  exception when others then failed := sqlerrm like 'A team has 1-3 slots%'; end;
  if not failed then raise exception 'Empty team accepted'; end if;

  -- Wrong guild never reaches the data.
  failed := false;
  begin perform public.delete_discord_member_build(g, '123', me, '{}', 0, b1);
  exception when others then failed := sqlerrm like 'Use an approved reporting channel%'; end;
  if not failed then raise exception 'Unapproved channel accepted'; end if;
  raise notice 'builds-teams integration: ok';
end $$;
rollback;

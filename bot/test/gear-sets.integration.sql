-- Local Supabase; the fake guild, links, gear sets and team gear choices all roll back.
-- Get-Content -Raw bot/test/gear-sets.integration.sql | docker exec -i supabase_db_gvgplanner psql -U postgres -d postgres -v ON_ERROR_STOP=1
begin;
do $$
declare admin_id uuid; member_ids text[]; team uuid; team2 uuid; pair text;
begin
  select id into strict admin_id from public.profiles where app_role = 'admin' limit 1;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  select array_agg(member_slug order by member_slug) into member_ids from
    (select member_slug from public.gym_roster_members where gym_id = public.current_gym_id() and is_active order by member_slug limit 2) m;
  if cardinality(member_ids) <> 2 then raise exception 'Import at least two roster players before running'; end if;
  select id into pair from public.sync_pairs order by id limit 1;
  insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
    values ('999999999999999991', public.current_gym_id(), admin_id, array['999999999999999992'], array['999999999999999993'], true);
  insert into public.gym_discord_member_links (guild_id, discord_user_id, member_slug, linked_by) values
    ('999999999999999991', '999999999999999994', member_ids[1], '999999999999999993'),
    ('999999999999999991', '999999999999999995', member_ids[2], '999999999999999993');
  insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots)
    values (public.current_gym_id(), 'Gear test team', 'Off-type', '{}', 'attack', jsonb_build_array(jsonb_build_object('pairId', pair, 'alternates', '[]'::jsonb)))
    returning id into team;
  insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots)
    values (public.current_gym_id(), 'Gear test team 2', 'Off-type', '{}', 'attack', jsonb_build_array(jsonb_build_object('pairId', pair, 'alternates', '[]'::jsonb)))
    returning id into team2;
  perform set_config('test.member', member_ids[1], true);
  perform set_config('test.other', member_ids[2], true);
  perform set_config('test.team', team::text, true);
  perform set_config('test.team2', team2::text, true);
  perform set_config('test.admin', admin_id::text, true);
end $$;

-- Website path: an admin (RLS) inserts a set; malformed slots are refused by the check constraint.
set local role authenticated;
do $$
declare member uuid := (select id from public.gym_roster_members where member_slug = current_setting('test.member') and gym_id = public.current_gym_id());
  failed boolean := false; s uuid;
begin
  insert into public.gym_member_gear_sets (member_id, name, slots)
    values (member, 'Web set', '{"Bandana":{"kind":"type","typeId":null},"Bracelet":{"kind":"type","typeId":2},"Pin":null}') returning id into s;
  if (select updated_by from public.gym_member_gear_sets where id = s) <> current_setting('test.admin')::uuid then raise exception 'Writer not recorded'; end if;
  perform public.set_default_member_gear_set(s);
  if not (select is_default from public.gym_member_gear_sets where id = s) then raise exception 'Web default not set'; end if;
  begin
    insert into public.gym_member_gear_sets (member_id, name, slots) values (member, 'Bad', '{"Belt":null}');
  exception when check_violation then failed := true; end;
  if not failed then raise exception 'Unknown slot accepted'; end if;
  failed := false;
  begin
    insert into public.gym_member_gear_sets (member_id, name, slots)
      values (member, 'Bad', '{"Pin":{"kind":"skill","themeIds":[20010002],"stats":[{"stat":"hp","value":42}],"effectIds":[]}}');
  exception when check_violation then failed := true; end;
  if not failed then raise exception 'Stat not a multiple of 5 accepted'; end if;
  delete from public.gym_member_gear_sets where id = s;
end $$;
reset role;

set local role service_role;
do $$
declare
  g text := '999999999999999991'; ch text := '999999999999999992';
  me text := '999999999999999994'; mate text := '999999999999999995'; officer text := '999999999999999993';
  member text := current_setting('test.member'); other text := current_setting('test.other');
  team uuid := current_setting('test.team')::uuid; team2 uuid := current_setting('test.team2')::uuid;
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  saved jsonb; failed boolean;
  slots jsonb := '{"Bandana":{"kind":"type","typeId":null},"Bracelet":{"kind":"skill","featherId":null,"themeIds":[20010002,20010005],"stats":[{"stat":"attack","value":80},{"stat":"hp","value":10}],"effectIds":[30010103,30020103]},"Pin":null}';
begin
  perform set_config('request.jwt.claim.sub', '', true);

  -- A member saves their own set; values round-trip; isDefault makes it the default.
  saved := public.save_discord_gear_set(g, ch, me, '{}', 0, jsonb_build_object('id', s1, 'memberSlug', member, 'name', 'Fire', 'slots', slots, 'notes', 'n', 'isDefault', true));
  if saved->>'memberSlug' <> member or saved->'slots' <> slots or not (saved->>'isDefault')::boolean then raise exception 'Own set not saved: %', saved; end if;
  if (select updated_by from public.gym_member_gear_sets where id = s1) <> current_setting('test.admin')::uuid then raise exception 'Writer not recorded'; end if;
  saved := public.save_discord_gear_set(g, ch, me, '{}', 0, jsonb_build_object('id', s2, 'memberSlug', member, 'name', 'Water', 'slots', '{}'::jsonb, 'isDefault', true));
  if (select is_default from public.gym_member_gear_sets where id = s1) then raise exception 'Old default kept'; end if;
  saved := public.set_default_discord_gear_set(g, ch, me, '{}', 0, s2, false);
  if (saved->>'isDefault')::boolean then raise exception 'Default not cleared'; end if;

  -- Malformed slots and other players' sets are refused.
  failed := false;
  begin perform public.save_discord_gear_set(g, ch, me, '{}', 0, jsonb_build_object('id', s3, 'memberSlug', member, 'name', 'X',
    'slots', '{"Pin":{"kind":"skill","themeIds":[],"stats":[],"effectIds":[]}}'::jsonb));
  exception when others then failed := sqlerrm like 'Gear slots are malformed%'; end;
  if not failed then raise exception 'Skill gear without themes accepted'; end if;
  failed := false;
  begin perform public.save_discord_gear_set(g, ch, me, '{}', 0, jsonb_build_object('id', s3, 'memberSlug', other, 'name', 'Theirs', 'slots', slots));
  exception when others then failed := sqlerrm like 'You can only change your own builds%'; end;
  if not failed then raise exception 'Member wrote another player''s set'; end if;
  failed := false;
  begin perform public.delete_discord_gear_set(g, ch, mate, '{}', 0, s1);
  exception when others then failed := sqlerrm like 'You can only change your own builds%'; end;
  if not failed then raise exception 'Member deleted another player''s set'; end if;

  -- Team gear: a set of one's own, manual numbers, back to the default; never another player's set.
  saved := public.set_discord_team_gear(g, ch, me, '{}', 0, member, team, 'set', s1);
  if (select gear_set_id from public.gym_member_team_gear where team_id = team) <> s1 then raise exception 'Team set not saved'; end if;
  saved := public.set_discord_team_gear(g, ch, me, '{}', 0, member, team2, 'manual', null);
  if not exists (select 1 from public.gym_member_team_gear where team_id = team2 and gear_set_id is null) then raise exception 'Manual choice not saved'; end if;
  saved := public.set_discord_team_gear(g, ch, me, '{}', 0, member, team2, 'default', null);
  if exists (select 1 from public.gym_member_team_gear where team_id = team2) then raise exception 'Default choice kept a row'; end if;
  saved := public.save_discord_gear_set(g, ch, officer, '{}', 0, jsonb_build_object('id', s3, 'memberSlug', other, 'name', 'Officer-made', 'slots', slots));
  failed := false;
  begin perform public.set_discord_team_gear(g, ch, me, '{}', 0, member, team, 'set', s3);
  exception when others then failed := sqlerrm like 'That gear set is not%'; end;
  if not failed then raise exception 'Another player''s set used for a team'; end if;
  failed := false;
  begin perform public.set_discord_team_gear(g, ch, me, '{}', 0, other, team, 'manual', null);
  exception when others then failed := sqlerrm like 'You can only change your own builds%'; end;
  if not failed then raise exception 'Member changed another player''s team gear'; end if;

  -- Deleting a set drops the team choices that used it.
  if not public.delete_discord_gear_set(g, ch, me, '{}', 0, s1) then raise exception 'Own delete failed'; end if;
  if exists (select 1 from public.gym_member_team_gear where team_id = team) then raise exception 'Team choice survived its set'; end if;
  if public.delete_discord_gear_set(g, ch, me, '{}', 0, s1) then raise exception 'Deleting a missing set should return false'; end if;
  raise notice 'gear-sets integration: ok';
end $$;
rollback;

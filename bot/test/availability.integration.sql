-- Local Supabase; the fake guild, links, timezones and schedule entries all roll back.
-- docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < bot/test/availability.integration.sql
begin;
do $$
declare admin_id uuid; member_ids text[];
begin
  select id into strict admin_id from public.profiles where app_role = 'admin' limit 1;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  select array_agg(member_slug order by member_slug) into member_ids from
    (select member_slug from public.gym_roster_members where gym_id = public.current_gym_id() and is_active order by member_slug limit 2) m;
  if cardinality(member_ids) <> 2 then raise exception 'Import at least two roster players before running'; end if;
  insert into public.gym_discord_integrations (guild_id, gym_id, reporting_profile_id, channel_ids, officer_user_ids, enabled)
    values ('999999999999999991', public.current_gym_id(), admin_id, array['999999999999999992'], array['999999999999999993'], true);
  insert into public.gym_discord_member_links (guild_id, discord_user_id, member_slug, linked_by) values
    ('999999999999999991', '999999999999999994', member_ids[1], '999999999999999993'),
    ('999999999999999991', '999999999999999995', member_ids[2], '999999999999999993');
  perform set_config('test.member', member_ids[1], true);
  perform set_config('test.other', member_ids[2], true);
end $$;
set local role service_role;
do $$
declare
  g text := '999999999999999991'; ch text := '999999999999999992';
  me text := '999999999999999994'; officer text := '999999999999999993';
  member text := current_setting('test.member'); other text := current_setting('test.other');
  saved jsonb; entry uuid; context jsonb; failed boolean;
begin
  perform set_config('request.jwt.claim.sub', '', true);

  -- A player sets their own timezone and note; null keeps, '' clears the note.
  saved := public.set_discord_member_availability(g, ch, me, '{}', 0, null, 'America/New_York', 'Night owl');
  if saved->>'memberId' <> member or saved->>'timezone' <> 'America/New_York' or saved->>'note' <> 'Night owl' then raise exception 'Own timezone not saved: %', saved; end if;
  saved := public.set_discord_member_availability(g, ch, me, '{}', 0, null, null, null);
  if saved->>'timezone' <> 'America/New_York' or saved->>'note' <> 'Night owl' then raise exception 'Nulls should keep values: %', saved; end if;
  saved := public.set_discord_member_availability(g, ch, me, '{}', 0, null, 'Australia/Perth', '');
  if saved->>'timezone' <> 'Australia/Perth' or saved->>'note' is not null then raise exception 'Empty note should clear: %', saved; end if;

  failed := false;
  begin perform public.set_discord_member_availability(g, ch, me, '{}', 0, null, 'Mars/Olympus', null);
  exception when others then failed := sqlerrm like 'Unknown timezone%'; end;
  if not failed then raise exception 'Invalid timezone accepted'; end if;

  failed := false;
  begin perform public.set_discord_member_availability(g, ch, me, '{}', 0, other, 'UTC', null);
  exception when others then failed := sqlerrm like 'Only gym officers%'; end;
  if not failed then raise exception 'Member changed another player'; end if;

  -- Officers may set anyone.
  saved := public.set_discord_member_availability(g, ch, officer, '{}', 0, other, 'Europe/London', null);
  if saved->>'memberId' <> other then raise exception 'Officer could not set another player'; end if;

  -- Entries: rule and exact shapes; bad shapes are rejected.
  entry := public.add_discord_schedule_entry(g, ch, me, '{}', 0, null,
    '{"kind":"free","days":null,"startDate":null,"endDate":null,"startTime":"18:00","endTime":"24:00"}');
  perform public.add_discord_schedule_entry(g, ch, me, '{}', 0, null,
    '{"kind":"busy","days":[5,1],"startTime":"09:00","endTime":"17:00","note":"work"}');
  perform public.add_discord_schedule_entry(g, ch, me, '{}', 0, null,
    jsonb_build_object('kind','free','startAt',now() + interval '1 day','endAt',now() + interval '1 day 12 hours'));
  failed := false;
  begin perform public.add_discord_schedule_entry(g, ch, me, '{}', 0, null, '{"kind":"busy","startTime":"09:00","endTime":"09:00"}');
  exception when check_violation then failed := true; end;
  if not failed then raise exception 'Zero-length entry accepted'; end if;
  failed := false;
  begin perform public.add_discord_schedule_entry(g, ch, me, '{}', 0, null, '{"kind":"sleepy","startTime":"09:00","endTime":"10:00"}');
  exception when check_violation then failed := true; end;
  if not failed then raise exception 'Unknown kind accepted'; end if;

  -- Replacing usual windows removes only undated entries of the same kind.
  perform public.add_discord_schedule_entry(g, ch, me, '{}', 0, null,
    '{"kind":"free","startTime":"19:00","endTime":"23:00"}', true);
  if exists (select 1 from public.gym_member_schedule_entries where id = entry) then raise exception 'Usual window not replaced'; end if;

  -- Context: timezone, notes and live entries; expired ones are left out.
  insert into public.gym_member_schedule_entries (gym_id, member_slug, kind, start_at, end_at, source)
    select gym_id, member, 'busy', now() - interval '3 hours', now() - interval '1 hour', 'import'
      from public.gym_discord_integrations where guild_id = g;
  context := public.read_discord_battle_context(g, ch, me, '{}', 0);
  if not exists (select 1 from jsonb_array_elements(context->'availability') a where a->>'memberId' = member and a->>'timezone' = 'Australia/Perth') then
    raise exception 'Context missing timezone';
  end if;
  if (select count(*) from jsonb_array_elements(context->'scheduleEntries') e where e->>'memberId' = member) <> 3 then
    raise exception 'Context entries wrong: %', context->'scheduleEntries';
  end if;
  if not exists (select 1 from jsonb_array_elements(context->'scheduleEntries') e
                 where e->>'kind' = 'busy' and e->'days' = '[1,5]'::jsonb and e->>'endTime' = '17:00') then
    raise exception 'Busy weekly entry not in context: %', context->'scheduleEntries';
  end if;
  if not exists (select 1 from jsonb_array_elements(context->'scheduleEntries') e where e->>'endTime' = '23:00') then
    raise exception 'Times not formatted as HH:MI';
  end if;

  -- Removal: members only their own; officers anyone.
  select id into entry from public.gym_member_schedule_entries where member_slug = member and kind = 'busy' and days is not null;
  failed := false;
  begin perform public.remove_discord_schedule_entry(g, ch, '999999999999999995', '{}', 0, entry);
  exception when others then failed := sqlerrm like 'Only gym officers%'; end;
  if not failed then raise exception 'Another member removed an entry'; end if;
  if not public.remove_discord_schedule_entry(g, ch, officer, '{}', 0, entry) then raise exception 'Officer removal failed'; end if;
  raise notice 'availability integration: ok';
end $$;
rollback;

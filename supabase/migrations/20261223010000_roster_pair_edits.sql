-- Edit investment on the Roster page: save any number of added, changed and removed pairs in one go. Pairs not listed are
-- left alone, so two people editing different pairs don't undo each other. Same access as update_member_roster_pair: the
-- linked member or an admin.
create function public.save_member_roster_pairs(p_member_id uuid, p_changes jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_gym uuid;
  v_import uuid;
  v_bad text;
begin
  select gym_id into v_gym from public.gym_roster_members where id = p_member_id for update;
  if v_gym is null or not public.can_write_member_build(v_gym, p_member_id) then
    raise exception 'Not allowed to edit this roster';
  end if;
  if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) not between 1 and 2000 then
    raise exception 'Invalid roster changes';
  end if;

  -- SyncPairsTracker value: level 0-9 | image | star | favourites (hex) | EX role | grid energy 0-5. No value = remove.
  select c.pair_id into v_bad from jsonb_to_recordset(p_changes) as c(pair_id text, raw_value text)
    where c.pair_id is null or c.raw_value !~ '^[0-9]\|[0-9]{1,3}\|[0-9]{1,3}\|[0-9A-Fa-f]{1,3}\|[01]\|[0-5]$' limit 1;
  if found then raise exception 'Invalid roster value for %', coalesce(v_bad, 'a pair without an id'); end if;
  select c.pair_id into v_bad from jsonb_to_recordset(p_changes) as c(pair_id text) group by c.pair_id having count(*) > 1 limit 1;
  if found then raise exception 'Pair % is listed twice', v_bad; end if;
  select c.pair_id into v_bad from jsonb_to_recordset(p_changes) as c(pair_id text)
    where not exists (select 1 from public.sync_pairs p where p.id = c.pair_id) limit 1;
  if found then raise exception 'Unknown pair %', v_bad; end if;

  select id into v_import from public.roster_imports where member_id = p_member_id order by created_at desc limit 1;
  if v_import is null then
    insert into public.roster_imports (gym_id, member_id, imported_by, source, raw_payload)
      values (v_gym, p_member_id, auth.uid(), 'site', '{}') returning id into v_import;
  end if;

  delete from public.member_current_roster r
    using jsonb_to_recordset(p_changes) as c(pair_id text, raw_value text)
    where r.member_id = p_member_id and r.pair_id = c.pair_id and c.raw_value is null;
  insert into public.member_current_roster as r (member_id, pair_id, sync_level, is_ex, last_import_id, metadata)
    select p_member_id, c.pair_id, least(5, split_part(c.raw_value, '|', 1)::int + 1), coalesce(c.is_ex, false), v_import,
      jsonb_build_object('raw_value', c.raw_value)
    from jsonb_to_recordset(p_changes) as c(pair_id text, raw_value text, is_ex boolean)
    where c.raw_value is not null
    on conflict (member_id, pair_id) do update
      set sync_level = excluded.sync_level, is_ex = excluded.is_ex, metadata = excluded.metadata, updated_at = now();
  return jsonb_array_length(p_changes);
end $$;
revoke all on function public.save_member_roster_pairs(uuid, jsonb) from public, anon;
grant execute on function public.save_member_roster_pairs(uuid, jsonb) to authenticated;

-- The Gauntlet's single-pair edit goes through the same checks. It used to refuse pairs whose SyncPairsTracker favourites
-- contain a hex letter, and members without an import.
create or replace function public.update_member_roster_pair(
  p_member_id uuid,
  p_pair_id text,
  p_raw_value text,
  p_sync_level integer,
  p_is_ex boolean
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_raw_value is null then raise exception 'Invalid roster value'; end if;
  perform public.save_member_roster_pairs(p_member_id,
    jsonb_build_array(jsonb_build_object('pair_id', p_pair_id, 'raw_value', p_raw_value, 'is_ex', p_is_ex)));
end $$;

notify pgrst, 'reload schema';

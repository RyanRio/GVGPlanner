-- Attach an authoritative datamine to an existing hand-made challenge (for example the
-- No. 5 preparation draft) instead of creating a duplicate challenge. Leader slots are
-- matched by weakness type; any mismatch aborts. Allocations, attempts, pair picks,
-- leader IDs and curated notes are preserved. Service role only.
create function public.adopt_gvg_datamine(p_gym_id uuid, p_challenge_id uuid, p_metadata jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing jsonb;
  v_notes text;
  v_mismatch text;
begin
  -- Same lock order as import_gvg_datamine: catalog lock, then gym lock.
  perform pg_advisory_xact_lock(hashtextextended('gvg-live-catalog', 0));
  perform pg_advisory_xact_lock(hashtextextended(p_gym_id::text, 0));

  if coalesce(p_metadata->'source'->>'path', '') = ''
    or coalesce(jsonb_array_length(p_metadata->'leaders'), 0) <> 8 then
    raise exception 'Incomplete datamine payload';
  end if;

  select datamine, notes into v_existing, v_notes from public.gym_challenges
    where id = p_challenge_id and gym_id = p_gym_id
    for update;
  if not found then raise exception 'Challenge not found in this gym'; end if;
  if v_existing is not null then
    raise exception 'Challenge already has a datamine; reimport with import_gvg_datamine instead';
  end if;
  if exists (select 1 from public.gym_challenges
    where gym_id = p_gym_id and id <> p_challenge_id
      and datamine->'source'->>'path' = p_metadata->'source'->>'path') then
    raise exception 'Another challenge already uses this datamine source';
  end if;
  if (select count(*) from public.gym_challenge_leaders where challenge_id = p_challenge_id) <> 8 then
    raise exception 'Target challenge must have eight leader slots';
  end if;

  select string_agg(format('slot %s: %s vs %s', l.slot_number, l.weakness_type, n.weakness_type), '; ')
    into v_mismatch
    from public.gym_challenge_leaders l
    join jsonb_to_recordset(p_metadata->'leaders') as n(slot_number integer, weakness_type text)
      on n.slot_number = l.slot_number
    where l.challenge_id = p_challenge_id and lower(l.weakness_type) <> lower(n.weakness_type);
  if v_mismatch is not null then
    raise exception 'Leader weakness mismatch (%)', v_mismatch;
  end if;

  -- Adopt identities so the regular importer takes its "reimport" path for this row.
  update public.gym_challenge_leaders l set leader_name = n.leader_name
    from jsonb_to_recordset(p_metadata->'leaders') as n(slot_number integer, leader_name text)
    where l.challenge_id = p_challenge_id and l.slot_number = n.slot_number;
  update public.gym_challenges set
      datamine = jsonb_build_object('source', p_metadata->'source'),
      notes = regexp_replace(coalesce(v_notes, ''), '^\[Preparation draft\]\s*', '')
    where id = p_challenge_id;

  return public.import_gvg_datamine(p_gym_id, p_metadata);
end;
$$;
revoke all on function public.adopt_gvg_datamine(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.adopt_gvg_datamine(uuid, uuid, jsonb) to service_role;
notify pgrst, 'reload schema';

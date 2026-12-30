-- Run against local Supabase after importing a datamine, which is used as a fixture. All changes roll back.
begin;
do $$
declare
  source_challenge public.gym_challenges;
  meta jsonb;
  draft_id uuid;
  before_ids uuid[];
  after_ids uuid[];
  returned_id uuid;
begin
  select * into strict source_challenge from public.gym_challenges
    where datamine is not null and datamine->'source'->>'path' not like 'practice%' order by created_at limit 1;
  meta := jsonb_set(source_challenge.datamine, '{source,path}', '"test/Pasio Gym Battle No. 99.txt"');
  meta := jsonb_set(meta, '{name}', '"Adopt fixture"');

  insert into public.gym_challenges(gym_id, name, notes)
    values (source_challenge.gym_id, 'Adopt fixture', '[Preparation draft] curated outline')
    returning id into draft_id;
  insert into public.gym_challenge_leaders(challenge_id, slot_number, leader_name, weakness_type)
    select draft_id, (l->>'slot_number')::int, (l->>'weakness_type') || ' battle (details pending)', l->>'weakness_type'
    from jsonb_array_elements(meta->'leaders') l;
  select array_agg(id order by slot_number) into before_ids from public.gym_challenge_leaders where challenge_id = draft_id;

  -- Weakness mismatch must abort without changes.
  begin
    perform public.adopt_gvg_datamine(source_challenge.gym_id, draft_id,
      jsonb_set(meta, '{leaders,0,weakness_type}', '"Normal"'));
    raise exception 'Mismatched adoption unexpectedly succeeded';
  exception when raise_exception then
    if sqlerrm not like 'Leader weakness mismatch%' then raise; end if;
  end;
  if (select datamine from public.gym_challenges where id = draft_id) is not null then
    raise exception 'Failed adoption left a datamine behind';
  end if;

  returned_id := public.adopt_gvg_datamine(source_challenge.gym_id, draft_id, meta);
  select array_agg(id order by slot_number) into after_ids from public.gym_challenge_leaders where challenge_id = draft_id;
  if returned_id <> draft_id or before_ids <> after_ids then
    raise exception 'Adoption created a new challenge or replaced leader rows';
  end if;
  if (select notes from public.gym_challenges where id = draft_id) <> 'curated outline' then
    raise exception 'Preparation marker not removed or notes lost';
  end if;
  if (select leader_name from public.gym_challenge_leaders where challenge_id = draft_id and slot_number = 1)
     <> meta->'leaders'->0->>'leader_name' then
    raise exception 'Leader identity not adopted';
  end if;
  if (select count(*) from public.gym_challenge_round_stats where challenge_id = draft_id) <> 30
    or (select datamine from public.gym_challenges where id = draft_id) <> meta then
    raise exception 'Datamine not fully imported';
  end if;

  -- A second adoption is refused; reimport goes through import_gvg_datamine and keeps the row.
  begin
    perform public.adopt_gvg_datamine(source_challenge.gym_id, draft_id, meta);
    raise exception 'Repeat adoption unexpectedly succeeded';
  exception when raise_exception then
    if sqlerrm not like 'Challenge already has a datamine%' then raise; end if;
  end;
  if public.import_gvg_datamine(source_challenge.gym_id, meta) <> draft_id then
    raise exception 'Reimport did not find adopted challenge';
  end if;

  if has_function_privilege('authenticated', 'public.adopt_gvg_datamine(uuid,uuid,jsonb)', 'execute')
    or has_function_privilege('anon', 'public.adopt_gvg_datamine(uuid,uuid,jsonb)', 'execute') then
    raise exception 'Adoption exposed to frontend roles';
  end if;
end;
$$;
rollback;

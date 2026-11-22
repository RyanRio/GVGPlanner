-- Local Supabase only; every fixture and edit is rolled back.
begin;
do $$
declare admin_id uuid; other_gym uuid; pair text;
begin
  select id into strict admin_id from public.profiles where app_role = 'admin' limit 1;
  select id into strict pair from public.sync_pairs order by id limit 1;
  insert into public.gyms(slug, name, created_by) values ('type-catalog-test-' || gen_random_uuid(), 'Isolated catalog gym', admin_id) returning id into other_gym;
  insert into public.gym_type_pair_catalog(gym_id, useful_type, pair_id, damage_category) values(other_gym, 'Fire', pair, 'special');
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  perform set_config('test.catalog_pair', pair, true);
  perform set_config('test.other_gym', other_gym::text, true);
end $$;
set local role authenticated;
do $$
declare
  pair text := current_setting('test.catalog_pair');
  payload jsonb;
  selection jsonb;
  leaders jsonb;
  v_challenge_id uuid;
  before_ids uuid[];
  after_ids uuid[];
begin
  payload := jsonb_build_array(jsonb_build_object('useful_type', 'Fire', 'pair_id', pair, 'damage_category', 'both', 'notes', 'Test note'),
    jsonb_build_object('useful_type', 'Water', 'pair_id', pair, 'damage_category', 'sub_dps'));
  perform public.save_type_pair_catalog(payload);
  perform public.save_type_pair_catalog(payload);
  if (select count(*) from public.gym_type_pair_catalog where pair_id = pair and useful_type in ('Fire', 'Water')) <> 2 then raise exception 'Multi-type upsert or gym isolation failed'; end if;
  if exists(select 1 from public.gym_type_pair_catalog where gym_id = current_setting('test.other_gym')::uuid) then raise exception 'Foreign gym catalog leaked'; end if;
  begin
    perform public.save_type_pair_catalog(jsonb_set(payload, '{0,damage_category}', '"invalid"'));
    raise exception 'Invalid category accepted';
  exception when check_violation then null; end;
  begin
    perform public.save_type_pair_catalog(jsonb_set(payload, '{0,useful_type}', '"Invalid"'));
    raise exception 'Invalid type accepted';
  exception when check_violation then null; end;
  begin
    perform public.save_type_pair_catalog(jsonb_set(payload, '{0,pair_id}', '"missing-catalog-id"'));
    raise exception 'Invalid pair accepted';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.gym_type_pair_catalog(gym_id, useful_type, pair_id, damage_category) values(public.current_gym_id(), 'Ice', pair, 'physical');
    raise exception 'Direct writes bypassed RPC';
  exception when insufficient_privilege then null; end;

  selection := jsonb_build_object('types', jsonb_build_array('Fire'), 'damage', 'physical', 'includeSubDps', true,
    'excludedPairIds', '[]'::jsonb, 'baseline', jsonb_build_array(jsonb_build_object('pairId', pair, 'damageCategory', 'both')));
  select jsonb_agg(jsonb_build_object('slot_number', slot, 'leader_name', 'Catalog test ' || slot, 'weakness_type', 'Fire',
    'catalog_selection', selection, 'important_pair_ids', jsonb_build_array(pair),
    'important_pairs', jsonb_build_array(jsonb_build_object('pair_id', pair, 'damage_category', 'both'))) order by slot)
    into leaders from generate_series(1, 8) slot;
  v_challenge_id := public.save_gym_challenge(null, 'Type catalog integration test', '', leaders, 'A', 'B', 'C', '{}', null);
  select array_agg(id order by slot_number) into before_ids from public.gym_challenge_leaders where gym_challenge_leaders.challenge_id = v_challenge_id;
  perform public.save_gym_challenge(v_challenge_id, 'Type catalog integration test', '', leaders, 'A', 'B', 'C', '{}', null);
  select array_agg(id order by slot_number) into after_ids from public.gym_challenge_leaders where gym_challenge_leaders.challenge_id = v_challenge_id;
  if before_ids <> after_ids then raise exception 'Save replaced leader identities'; end if;
  if exists(select 1 from public.gym_challenge_leaders l where l.challenge_id = v_challenge_id and l.catalog_selection is distinct from selection) then raise exception 'Selection did not survive save'; end if;
  -- Catalog edits/deletes refresh generated picks automatically.
  perform public.delete_type_pair_catalog('Fire', pair);
  if (select count(*) from public.gym_challenge_leader_pairs where leader_id = any(before_ids) and damage_category = 'both') <> 0 then raise exception 'Deleted catalog picks remained in live challenge'; end if;
  begin
    perform public.save_gym_challenge(v_challenge_id, 'Invalid selection', '', jsonb_set(leaders, '{0,catalog_selection}', '{}'), 'A', 'B', 'C', '{}', null);
    raise exception 'Malformed selection accepted';
  exception when check_violation then null; end;
  begin
    perform public.save_gym_challenge(v_challenge_id, 'Invalid slot', '', jsonb_set(leaders, '{0,leader_name}', '""'), 'A', 'B', 'C', '{}', null);
    raise exception 'Invalid slot accepted';
  exception when raise_exception then
    if sqlerrm <> 'Each leader slot must have a name and weakness type' then raise; end if;
  end;
  if (select name from public.gym_challenges where id = v_challenge_id) <> 'Type catalog integration test' then raise exception 'Failed save was not atomic'; end if;
  if has_function_privilege('anon', 'public.save_type_pair_catalog(jsonb)', 'execute') then raise exception 'Anonymous catalog write exposed'; end if;
end $$;
reset role;
-- Use the service-only importer to prove reimports preserve the new selection.
do $$
declare c public.gym_challenges; selection jsonb;
begin
  select * into c from public.gym_challenges where datamine is not null limit 1;
  if c.id is null then raise exception 'Import a datamined challenge before running this integration test'; end if;
  selection := '{"types":["Fire"],"damage":"special","includeSubDps":false,"excludedPairIds":[],"baseline":[]}'::jsonb;
  update public.gym_challenge_leaders set catalog_selection = selection where challenge_id = c.id;
  perform public.import_gvg_datamine(c.gym_id, c.datamine);
  if exists(select 1 from public.gym_challenge_leaders where challenge_id = c.id and catalog_selection is distinct from selection) then raise exception 'Datamine replaced catalog settings'; end if;
  if not exists(select 1 from public.gym_type_pair_catalog where gym_id = current_setting('test.other_gym')::uuid) then raise exception 'Delete crossed gym boundary'; end if;
end $$;
-- Members may read their gym catalog but cannot modify it through either RPC.
do $$
declare member_id uuid;
begin
  select id into strict member_id from public.profiles where app_role = 'member' limit 1;
  perform set_config('request.jwt.claim.sub', member_id::text, true);
end $$;
set local role authenticated;
do $$
begin
  perform count(*) from public.gym_type_pair_catalog;
  begin
    perform public.save_type_pair_catalog('[]');
    raise exception 'Member save accepted';
  exception when raise_exception then if sqlerrm <> 'Admin role required' then raise; end if; end;
  begin
    perform public.delete_type_pair_catalog('Fire', current_setting('test.catalog_pair'));
    raise exception 'Member delete accepted';
  exception when raise_exception then if sqlerrm <> 'Admin role required' then raise; end if; end;
end $$;
rollback;

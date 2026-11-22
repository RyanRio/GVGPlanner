-- Catalog picks are live; manual additions/reclassifications/exclusions win.
create function public.sync_challenge_leader_catalog(p_leader_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l public.gym_challenge_leaders; v_gym uuid; selection jsonb; manual jsonb; generated jsonb; excluded jsonb;
begin
  select * into strict l from public.gym_challenge_leaders where id = p_leader_id for update;
  select gym_id into v_gym from public.gym_challenges where id = l.challenge_id;
  selection := coalesce(l.catalog_selection, jsonb_build_object('types',jsonb_build_array(l.weakness_type),
    'damage','both','includeSubDps',true,'excludedPairIds','[]'::jsonb,'baseline','[]'::jsonb));
  select coalesce(jsonb_agg(jsonb_build_object('pairId',p.pair_id,'damageCategory',p.damage_category)), '[]') into manual
    from public.gym_challenge_leader_pairs p where p.leader_id = l.id and not exists(
      select 1 from jsonb_array_elements(selection->'baseline') b where b->>'pairId' = p.pair_id and b->>'damageCategory' = p.damage_category);
  select coalesce(jsonb_agg(distinct id),'[]') into excluded from (
    select value as id from jsonb_array_elements(selection->'excludedPairIds')
    union select b->'pairId' from jsonb_array_elements(selection->'baseline') b
      where not exists(select 1 from public.gym_challenge_leader_pairs p where p.leader_id = l.id and p.pair_id = b->>'pairId')
  ) x;
  select coalesce(jsonb_agg(jsonb_build_object('pairId',pair_id,'damageCategory',category) order by pair_id),'[]') into generated from (
    select c.pair_id, case
      when bool_or(c.damage_category in ('physical','both')) and bool_or(c.damage_category in ('special','both')) then 'both'
      when bool_or(c.damage_category in ('physical','both')) then 'physical'
      when bool_or(c.damage_category in ('special','both')) then 'special' else 'sub_dps' end as category
    from public.gym_type_pair_catalog c where c.gym_id = v_gym and selection->'types' ? c.useful_type
      and not (excluded ? c.pair_id) and not exists(select 1 from jsonb_array_elements(manual) m where m->>'pairId' = c.pair_id)
      and c.damage_category <> 'unclassified'
      and case when c.damage_category = 'sub_dps' then (selection->>'includeSubDps')::boolean
        else selection->>'damage' = 'both' or c.damage_category = 'both' or c.damage_category = selection->>'damage' end
    group by c.pair_id
  ) candidates;
  delete from public.gym_challenge_leader_pairs where leader_id = l.id;
  insert into public.gym_challenge_leader_pairs(leader_id,pair_id,damage_category)
    select l.id, p->>'pairId',p->>'damageCategory' from jsonb_array_elements(manual || generated) p;
  update public.gym_challenge_leaders set catalog_selection = selection || jsonb_build_object('baseline',generated,'excludedPairIds',excluded) where id = l.id;
end $$;
revoke all on function public.sync_challenge_leader_catalog(uuid) from public, anon, authenticated, service_role;

create function public.sync_all_challenge_catalogs() returns trigger
language plpgsql security definer set search_path = public as $$
declare leader_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('gvg-live-catalog',0));
  for leader_id in select id from public.gym_challenge_leaders order by id loop
    perform public.sync_challenge_leader_catalog(leader_id);
  end loop;
  return null;
end $$;
revoke all on function public.sync_all_challenge_catalogs() from public, anon, authenticated, service_role;
create trigger live_catalog_challenges after insert or update or delete on public.gym_type_pair_catalog
  for each statement execute function public.sync_all_challenge_catalogs();

-- Remove the legacy overload and keep one unambiguous API signature. A browser
-- GET to /rpc/save_gym_challenge still needs parameters; saves are POST JSON.
drop function public.save_gym_challenge(uuid,text,text,jsonb,text,text,text,jsonb);
alter function public.save_gym_challenge(uuid,text,text,jsonb,text,text,text,jsonb,jsonb) rename to save_gym_challenge_snapshot;
revoke all on function public.save_gym_challenge_snapshot(uuid,text,text,jsonb,text,text,text,jsonb,jsonb) from public, anon, authenticated, service_role;
create function public.save_gym_challenge(p_challenge_id uuid,p_name text,p_notes text,p_leaders jsonb,
  p_modifier_1 text,p_modifier_2 text,p_modifier_3 text,p_setup_pairs jsonb,p_round_stats jsonb default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_challenge_id uuid; leader_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('gvg-live-catalog',0));
  v_challenge_id := public.save_gym_challenge_snapshot(p_challenge_id,p_name,p_notes,p_leaders,p_modifier_1,p_modifier_2,p_modifier_3,p_setup_pairs,p_round_stats);
  for leader_id in select id from public.gym_challenge_leaders l where l.challenge_id = v_challenge_id order by id loop
    perform public.sync_challenge_leader_catalog(leader_id);
  end loop;
  return v_challenge_id;
end $$;
revoke all on function public.save_gym_challenge(uuid,text,text,jsonb,text,text,text,jsonb,jsonb) from public, anon;
grant execute on function public.save_gym_challenge(uuid,text,text,jsonb,text,text,text,jsonb,jsonb) to authenticated;

alter function public.import_gvg_datamine(uuid,jsonb) rename to import_gvg_datamine_snapshot;
revoke all on function public.import_gvg_datamine_snapshot(uuid,jsonb) from public, anon, authenticated, service_role;
create function public.import_gvg_datamine(p_gym_id uuid,p_metadata jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_challenge_id uuid; leader_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('gvg-live-catalog',0));
  v_challenge_id := public.import_gvg_datamine_snapshot(p_gym_id,p_metadata);
  for leader_id in select id from public.gym_challenge_leaders l where l.challenge_id = v_challenge_id order by id loop
    perform public.sync_challenge_leader_catalog(leader_id);
  end loop;
  return v_challenge_id;
end $$;
revoke all on function public.import_gvg_datamine(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.import_gvg_datamine(uuid,jsonb) to service_role;

-- Keep existing hand-curated selections as manual overrides while enabling live defaults.
do $$ declare leader_id uuid; begin
  perform pg_advisory_xact_lock(hashtextextended('gvg-live-catalog',0));
  for leader_id in select id from public.gym_challenge_leaders order by id loop perform public.sync_challenge_leader_catalog(leader_id); end loop;
end $$;
notify pgrst, 'reload schema';

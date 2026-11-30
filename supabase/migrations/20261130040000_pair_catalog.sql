-- Pair Catalog: the Type Pair Catalog becomes the single source of relevant pairs.
-- * Sections = the 18 types plus generalist sections (breaks, support & debuff, off-type, cheer).
-- * Rebuff pairs live under their type with category 'rebuff'.
-- * Challenges no longer take hand-picked pairs: leader important pairs, leader rebuff pairs
--   and challenge setup lists are derived from the catalog (tables kept for exports and
--   BattlePlanner, which read them).

-- 1. Widen constraints.
do $$ declare c record; begin
  for c in select conname from pg_constraint
    where conrelid = 'public.gym_type_pair_catalog'::regclass and contype = 'c'
      and (pg_get_constraintdef(oid) like '%useful_type%' or pg_get_constraintdef(oid) like '%damage_category%') loop
    execute format('alter table public.gym_type_pair_catalog drop constraint %I', c.conname);
  end loop;
  for c in select conname from pg_constraint
    where conrelid = 'public.gym_challenge_setup_pairs'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%setup_category%' loop
    execute format('alter table public.gym_challenge_setup_pairs drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.gym_type_pair_catalog add constraint gym_type_pair_catalog_section_check check (useful_type in (
  'Bug','Dark','Dragon','Electric','Fairy','Fighting','Fire','Flying','Ghost','Grass','Ground','Ice','Normal','Poison','Psychic','Rock','Steel','Water',
  'Physical break','Special break','Support & debuff','Off-type','Cheer'));
alter table public.gym_type_pair_catalog add constraint gym_type_pair_catalog_category_check
  check (damage_category in ('physical','special','both','sub_dps','rebuff','unclassified'));
alter table public.gym_challenge_setup_pairs add constraint gym_challenge_setup_pairs_setup_category_check
  check (setup_category in ('physical_breaks','special_breaks','debuffs_chip','off_type','cheer'));

-- 2. Derived challenge lists (defined first so the catalog trigger uses them during the fold).
create or replace function public.sync_challenge_setup_catalog(p_challenge_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_gym uuid;
begin
  select gym_id into v_gym from public.gym_challenges where id = p_challenge_id;
  delete from public.gym_challenge_setup_pairs where challenge_id = p_challenge_id;
  insert into public.gym_challenge_setup_pairs (challenge_id, pair_id, setup_category)
    select p_challenge_id, c.pair_id, case c.useful_type when 'Physical break' then 'physical_breaks'
      when 'Special break' then 'special_breaks' when 'Support & debuff' then 'debuffs_chip'
      when 'Off-type' then 'off_type' else 'cheer' end
    from public.gym_type_pair_catalog c
    where c.gym_id = v_gym and c.useful_type in ('Physical break','Special break','Support & debuff','Off-type','Cheer')
    on conflict do nothing;
end $$;
revoke all on function public.sync_challenge_setup_catalog(uuid) from public, anon, authenticated, service_role;

-- Same signature as before (callers: import, save, catalog trigger). Manual picks and the old
-- catalog_selection column are ignored (column kept so older rows and saves still validate).
create or replace function public.sync_challenge_leader_catalog(p_leader_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l public.gym_challenge_leaders; v_gym uuid;
begin
  select * into strict l from public.gym_challenge_leaders where id = p_leader_id for update;
  select gym_id into v_gym from public.gym_challenges where id = l.challenge_id;
  delete from public.gym_challenge_leader_pairs where leader_id = l.id;
  insert into public.gym_challenge_leader_pairs (leader_id, pair_id, damage_category)
    select l.id, c.pair_id, c.damage_category from public.gym_type_pair_catalog c
    where c.gym_id = v_gym and c.useful_type = l.weakness_type and c.damage_category in ('physical','special','both','sub_dps');
  delete from public.gym_challenge_leader_setup_pairs where leader_id = l.id;
  insert into public.gym_challenge_leader_setup_pairs (leader_id, pair_id, setup_category)
    select l.id, c.pair_id, 'rebuff' from public.gym_type_pair_catalog c
    where c.gym_id = v_gym and c.useful_type = l.weakness_type and c.damage_category = 'rebuff';
  perform public.sync_challenge_setup_catalog(l.challenge_id);
end $$;
revoke all on function public.sync_challenge_leader_catalog(uuid) from public, anon, authenticated, service_role;

-- 3. Fold existing hand-picked setup and rebuff pairs into the catalog (never downgrading attackers).
-- The catalog trigger re-derives every challenge with the new functions above.
insert into public.gym_type_pair_catalog (gym_id, useful_type, pair_id, damage_category, notes)
select distinct on (c.gym_id, section, s.pair_id) c.gym_id,
  case s.setup_category when 'physical_breaks' then 'Physical break' when 'special_breaks' then 'Special break'
    when 'debuffs_chip' then 'Support & debuff' else 'Off-type' end as section,
  s.pair_id,
  case when s.setup_category <> 'off_type' then 'sub_dps'
    when p.role_label = 'Strike (Physical)' then 'physical' when p.role_label = 'Strike (Special)' then 'special' else 'both' end,
  'From ' || c.name || ' setup picks'
from public.gym_challenge_setup_pairs s
join public.gym_challenges c on c.id = s.challenge_id
join public.sync_pairs p on p.id = s.pair_id
order by c.gym_id, section, s.pair_id, c.updated_at desc
on conflict (gym_id, useful_type, pair_id) do nothing;

insert into public.gym_type_pair_catalog (gym_id, useful_type, pair_id, damage_category, notes)
select distinct on (c.gym_id, l.weakness_type, r.pair_id) c.gym_id, l.weakness_type, r.pair_id, 'rebuff',
  'Rebuff (from ' || c.name || ' / ' || l.leader_name || ')'
from public.gym_challenge_leader_setup_pairs r
join public.gym_challenge_leaders l on l.id = r.leader_id
join public.gym_challenges c on c.id = l.challenge_id
where l.weakness_type in ('Bug','Dark','Dragon','Electric','Fairy','Fighting','Fire','Flying','Ghost','Grass','Ground','Ice','Normal','Poison','Psychic','Rock','Steel','Water')
order by c.gym_id, l.weakness_type, r.pair_id, c.updated_at desc
on conflict (gym_id, useful_type, pair_id) do update set damage_category = 'rebuff',
  notes = trim(both '; ' from public.gym_type_pair_catalog.notes || '; ' || excluded.notes), updated_at = now()
  where public.gym_type_pair_catalog.damage_category in ('sub_dps', 'unclassified');

-- Apply to every existing challenge now.
do $$ declare leader_id uuid; begin
  perform pg_advisory_xact_lock(hashtextextended('gvg-live-catalog',0));
  for leader_id in select id from public.gym_challenge_leaders order by id loop
    perform public.sync_challenge_leader_catalog(leader_id);
  end loop;
end $$;
notify pgrst, 'reload schema';

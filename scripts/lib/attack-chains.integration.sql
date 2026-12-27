-- Run against local Supabase. Fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/attack-chains.integration.sql
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_member uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_guest uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_entry uuid;
  v_challenge uuid;
  v_chain uuid;
  v_tagged uuid;
  c_attempts constant jsonb := '[{"id":"00000000-0000-4000-8000-000000000001","memberId":"","purpose":"setup","tickets":1,"day":null,"team":[],"notes":"","play":{"ends":{"defenseRank":-6}}}]';
begin
  insert into auth.users (id) values (v_member), (v_other), (v_admin), (v_outsider), (v_guest);
  insert into public.profiles (id, display_name, app_role) values (v_member, 'Zc Member', 'member'), (v_other, 'Zc Other', 'member'), (v_admin, 'Zc Admin', 'admin'), (v_outsider, 'Zc Outsider', 'member'), (v_guest, 'Zc Guest', 'member');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_member, 'member'), (v_gym, v_other, 'member'), (v_gym, v_admin, 'admin'), (v_gym, v_guest, 'member');
  insert into public.gym_roster_members (gym_id, member_slug, display_name, is_guest) values (v_gym, 'zc-guest', 'Zc Guesty', true) returning id into v_entry;
  insert into public.gym_challenges (gym_id, name) values (v_gym, 'Zc challenge') returning id into v_challenge;

  -- A member saves a chain and changes it.
  perform set_config('request.jwt.claim.sub', v_member::text, true);
  set local role authenticated;
  insert into public.gym_attack_chains (challenge_id, leader_slot, circuit, name, attempts) values (v_challenge, 1, 9, 'Zc chain', c_attempts) returning id into v_chain;
  if not exists (select 1 from public.gym_attack_chains where id = v_chain and gym_id = v_gym and created_by = v_member and guest_name is null) then raise exception 'Wrong owner'; end if;
  update public.gym_attack_chains set name = 'Zc renamed', circuit = 10 where id = v_chain;
  if not found then raise exception 'Author could not change a chain'; end if;
  begin
    insert into public.gym_attack_chains (challenge_id, leader_slot, circuit, name, attempts) values (v_challenge, 1, 9, 'Zc empty', '[]');
    raise exception 'A chain without attempts accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.gym_attack_chains (challenge_id, leader_slot, circuit, name, attempts, guest_name) values (v_challenge, 1, 9, 'Zc tag', c_attempts, 'Somebody');
    raise exception 'A made-up guest tag accepted';
  exception when insufficient_privilege then null;
  end;

  -- Another member sees it, and neither changes nor deletes it.
  reset role;
  perform set_config('request.jwt.claim.sub', v_other::text, true);
  set local role authenticated;
  if not exists (select 1 from public.gym_attack_chains where id = v_chain) then raise exception 'Member cannot read chains'; end if;
  update public.gym_attack_chains set name = 'Zc taken' where id = v_chain;
  if found then raise exception 'Non-author changed a chain'; end if;
  delete from public.gym_attack_chains where id = v_chain;
  if found then raise exception 'Non-author deleted a chain'; end if;

  -- Someone outside the gym sees and saves nothing.
  reset role;
  perform set_config('request.jwt.claim.sub', v_outsider::text, true);
  set local role authenticated;
  if exists (select 1 from public.gym_attack_chains) then raise exception 'Outsider can read chains'; end if;
  begin
    insert into public.gym_attack_chains (challenge_id, leader_slot, circuit, name, attempts) values (v_challenge, 1, 9, 'Zc out', c_attempts);
    raise exception 'Outsider saved a chain';
  exception when others then if sqlerrm = 'Outsider saved a chain' then raise; end if;
  end;

  -- A linked guest's chain carries their name, also after an admin changes it and after they leave.
  reset role;
  create or replace function public.current_guest_id() returns uuid language sql stable security definer set search_path = '' as
    $f$ select m.id from public.gym_roster_members m where m.member_slug = 'zc-guest' and auth.uid() = (select p.id from public.profiles p where p.display_name = 'Zc Guest') $f$;
  perform set_config('request.jwt.claim.sub', v_guest::text, true);
  set local role authenticated;
  insert into public.gym_attack_chains (challenge_id, leader_slot, circuit, name, attempts) values (v_challenge, 2, 9, 'Zc guest chain', c_attempts) returning id into v_tagged;
  update public.gym_attack_chains set circuit = 11 where id = v_tagged;
  if not found then raise exception 'Guest could not change their chain'; end if;
  update public.gym_attack_chains set name = 'Zc by guest' where id = v_chain;
  if found then raise exception 'Guest changed a member''s chain'; end if;
  reset role;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  update public.gym_attack_chains set name = 'Zc by admin' where id = v_tagged;
  if not found then raise exception 'Admin could not change a chain'; end if;
  if not exists (select 1 from public.gym_attack_chains where id = v_tagged and guest_id = v_entry and guest_name = 'Zc Guesty') then raise exception 'The guest tag is gone'; end if;
  reset role;
  delete from public.gym_roster_members where id = v_entry;
  if not exists (select 1 from public.gym_attack_chains where id = v_tagged and guest_id is null and guest_name = 'Zc Guesty') then raise exception 'A removed guest''s chain lost its tag'; end if;

  set local role authenticated;
  delete from public.gym_attack_chains where id = v_chain;
  if not found then raise exception 'Admin could not delete a chain'; end if;
  reset role;
  raise notice 'attack chains: all checks passed';
end $$;
rollback;

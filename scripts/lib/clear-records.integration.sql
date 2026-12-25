-- Run against local Supabase. Fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/clear-records.integration.sql
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_member uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_challenge uuid;
  v_record uuid;
begin
  insert into auth.users (id) values (v_member), (v_other), (v_admin), (v_outsider);
  insert into public.profiles (id, display_name, app_role) values (v_member, 'Zr Member', 'member'), (v_other, 'Zr Other', 'member'), (v_admin, 'Zr Admin', 'admin'), (v_outsider, 'Zr Outsider', 'member');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_member, 'member'), (v_gym, v_other, 'member'), (v_gym, v_admin, 'admin');
  insert into public.gym_challenges (gym_id, name) values (v_gym, 'Zr battle') returning id into v_challenge;

  -- A member adds a record; the same gym can't have two of one battle, but importing it again replaces it.
  perform set_config('request.jwt.claim.sub', v_member::text, true);
  set local role authenticated;
  insert into public.gym_clear_records (challenge_id, leader_slot, circuit, gym_name, cleared, runs, gear_move) values (v_challenge, 1, 15, 'Zr gym', true, '[{"tickets":3}]', 40) returning id into v_record;
  begin
    insert into public.gym_clear_records (challenge_id, leader_slot, circuit, gym_name, runs) values (v_challenge, 1, 15, 'Zr gym', '[{}]');
    raise exception 'Two records of one battle';
  exception when unique_violation then null;
  end;
  insert into public.gym_clear_records (challenge_id, leader_slot, circuit, gym_name, cleared, runs) values (v_challenge, 1, 15, 'Zr gym', null, '[{"tickets":2}]')
    on conflict (challenge_id, leader_slot, circuit, gym_name) do update set challenge_id = excluded.challenge_id, leader_slot = excluded.leader_slot,
      circuit = excluded.circuit, gym_name = excluded.gym_name, cleared = excluded.cleared, runs = excluded.runs;
  if (select cleared is not null or runs->0->>'tickets' <> '2' from public.gym_clear_records where id = v_record) then raise exception 'Import did not replace'; end if;
  begin
    insert into public.gym_clear_records (challenge_id, leader_slot, circuit, gym_name, runs) values (v_challenge, 1, 16, 'Zr gym', '[]');
    raise exception 'A record without runs accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.gym_clear_records (challenge_id, leader_slot, circuit, gym_name, runs, video) values (v_challenge, 1, 16, 'Zr gym', '[{}]', 'javascript:x');
    raise exception 'A bad link accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.gym_clear_records (challenge_id, leader_slot, circuit, gym_name, runs) values (gen_random_uuid(), 1, 16, 'Zr gym', '[{}]');
    raise exception 'A record for an unknown challenge accepted';
  exception when insufficient_privilege or foreign_key_violation then null;
  end;

  -- Another member corrects it and can't delete it.
  reset role;
  perform set_config('request.jwt.claim.sub', v_other::text, true);
  set local role authenticated;
  update public.gym_clear_records set note = 'Zr checked' where id = v_record;
  if not found then raise exception 'Member could not correct a record'; end if;
  delete from public.gym_clear_records where id = v_record;
  if found then raise exception 'Non-author deleted a record'; end if;
  begin
    update public.gym_clear_records set created_by = v_other where id = v_record;
    raise exception 'A member took over a record';
  exception when insufficient_privilege then null;
  end;

  -- Someone outside the gym sees and adds nothing.
  reset role;
  if (select updated_by from public.gym_clear_records where id = v_record) is distinct from v_other then raise exception 'updated_by was not kept'; end if;
  perform set_config('request.jwt.claim.sub', v_outsider::text, true);
  set local role authenticated;
  if exists (select 1 from public.gym_clear_records) then raise exception 'Outsider can read records'; end if;
  begin
    insert into public.gym_clear_records (gym_id, challenge_id, leader_slot, circuit, gym_name, runs) values (v_gym, v_challenge, 1, 17, 'Zr out', '[{}]');
    raise exception 'Outsider added a record';
  exception when insufficient_privilege then null;
  end;

  -- An admin deletes any record.
  reset role;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  delete from public.gym_clear_records where id = v_record;
  if not found then raise exception 'Admin could not delete a record'; end if;
  reset role;
  raise notice 'clear records: all checks passed';
end $$;
rollback;

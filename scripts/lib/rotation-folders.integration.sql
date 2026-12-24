-- Run against local Supabase. Fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/rotation-folders.integration.sql
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_member uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_folder uuid;
  v_second uuid;
begin
  insert into auth.users (id) values (v_member), (v_other), (v_admin), (v_outsider);
  insert into public.profiles (id, display_name, app_role) values (v_member, 'Zf Member', 'member'), (v_other, 'Zf Other', 'member'), (v_admin, 'Zf Admin', 'admin'), (v_outsider, 'Zf Outsider', 'member');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_member, 'member'), (v_gym, v_other, 'member'), (v_gym, v_admin, 'admin');

  -- A member makes folders and files one rotation in both.
  perform set_config('request.jwt.claim.sub', v_member::text, true);
  set local role authenticated;
  insert into public.gym_rotation_folders (name, first_circuit, last_circuit) values ('Zf cheap', 4, 6) returning id into v_folder;
  insert into public.gym_rotation_folders (name) values ('Zf second') returning id into v_second;
  insert into public.gym_rotation_folder_entries values (v_folder, 'shared:Zf'), (v_second, 'shared:Zf');
  begin
    insert into public.gym_rotation_folders (name) values ('ZF CHEAP');
    raise exception 'Two folders with one name';
  exception when unique_violation then null;
  end;
  begin
    insert into public.gym_rotation_folders (name, first_circuit) values ('Zf half', 4);
    raise exception 'Half a circuit range accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.gym_rotation_folders (name, first_circuit, last_circuit) values ('Zf backwards', 6, 4);
    raise exception 'A backwards circuit range accepted';
  exception when check_violation then null;
  end;

  -- Another member renames it and files, and can't delete it.
  reset role;
  perform set_config('request.jwt.claim.sub', v_other::text, true);
  set local role authenticated;
  update public.gym_rotation_folders set name = 'Zf renamed' where id = v_folder;
  if not found then raise exception 'Member could not rename a folder'; end if;
  insert into public.gym_rotation_folder_entries values (v_folder, 'saved:Zf');
  delete from public.gym_rotation_folder_entries where folder_id = v_folder and rotation = 'shared:Zf';
  if not found then raise exception 'Member could not take a rotation out'; end if;
  delete from public.gym_rotation_folders where id = v_folder;
  if found then raise exception 'Non-author deleted a folder'; end if;

  -- Someone outside the gym sees and files nothing.
  reset role;
  perform set_config('request.jwt.claim.sub', v_outsider::text, true);
  set local role authenticated;
  if exists (select 1 from public.gym_rotation_folders) or exists (select 1 from public.gym_rotation_folder_entries) then raise exception 'Outsider can read folders'; end if;
  begin
    insert into public.gym_rotation_folder_entries values (v_folder, 'saved:out');
    raise exception 'Outsider filed a rotation';
  exception when insufficient_privilege then null;
  end;

  -- The bot reads and doesn't write. An admin deletes any folder, with what is in it.
  reset role;
  if not has_table_privilege('service_role', 'public.gym_rotation_folders', 'select') or not has_table_privilege('service_role', 'public.gym_rotation_folder_entries', 'select')
    then raise exception 'The bot cannot read folders'; end if;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  delete from public.gym_rotation_folders where id = v_folder;
  if not found then raise exception 'Admin could not delete a folder'; end if;
  if exists (select 1 from public.gym_rotation_folder_entries where folder_id = v_folder) then raise exception 'Entries outlived their folder'; end if;
  reset role;
  raise notice 'rotation folders: all checks passed';
end $$;
rollback;

-- Which rotations are variants of one another: members of the gym put them together, change it and take one out; nobody else sees it.
-- Guests: private-plans.integration.sql.
--   npm run test:sql -- rotation-variants
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_member uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (v_member), (v_other), (v_outsider);
  insert into public.profiles (id, display_name, app_role) values (v_member, 'Zv Member', 'member'), (v_other, 'Zv Other', 'member'), (v_outsider, 'Zv Outsider', 'member');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_member, 'member'), (v_gym, v_other, 'member');

  perform set_config('request.jwt.claim.sub', v_member::text, true);
  set local role authenticated;
  insert into public.gym_rotation_variants (rotation, variant_of) values ('saved:zv2', 'saved:zv1'), ('chain:zv3', 'saved:zv1');
  begin
    insert into public.gym_rotation_variants (rotation, variant_of) values ('saved:zv1', 'saved:zv1');
    raise exception 'A rotation is a variant of itself';
  exception when check_violation then null;
  end;

  -- Another member puts it with another one, as the site does, and takes one out.
  reset role;
  perform set_config('request.jwt.claim.sub', v_other::text, true);
  set local role authenticated;
  insert into public.gym_rotation_variants (rotation, variant_of) values ('saved:zv2', 'saved:zv4')
    on conflict (gym_id, rotation) do update set rotation = excluded.rotation, variant_of = excluded.variant_of;
  if (select variant_of from public.gym_rotation_variants where rotation = 'saved:zv2') <> 'saved:zv4' then raise exception 'Not moved'; end if;
  delete from public.gym_rotation_variants where rotation = 'chain:zv3';
  if not found then raise exception 'Member could not take one out'; end if;

  -- Someone outside the gym sees and writes nothing.
  reset role;
  perform set_config('request.jwt.claim.sub', v_outsider::text, true);
  set local role authenticated;
  if exists (select 1 from public.gym_rotation_variants) then raise exception 'Outsider can read variants'; end if;
  begin
    insert into public.gym_rotation_variants (gym_id, rotation, variant_of) values (v_gym, 'saved:out', 'saved:zv1');
    raise exception 'Outsider wrote variants';
  exception when insufficient_privilege then null;
  end;
  reset role;
  if has_table_privilege('anon', 'public.gym_rotation_variants', 'select') then raise exception 'Readable without a sign-in'; end if;
  raise notice 'rotation variants: all checks passed';
end $$;
rollback;

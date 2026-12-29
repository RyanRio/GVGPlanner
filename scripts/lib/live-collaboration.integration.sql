-- Run against local Supabase with seeded admin/member users and at least one challenge. All changes roll back.
begin;
do $$
declare
  v_challenge uuid;
  v_member uuid;
  v_admin uuid;
  v_comment uuid;
begin
  select id into strict v_challenge from public.gym_challenges where gym_id = public.current_gym_id() order by created_at limit 1;
  select gm.profile_id into strict v_member from public.gym_members gm join public.profiles p on p.id = gm.profile_id where gm.gym_id = public.current_gym_id() and p.app_role = 'member' limit 1;
  select gm.profile_id into strict v_admin from public.gym_members gm where gm.gym_id = public.current_gym_id() and gm.role = 'admin' limit 1;

  -- Member posts as themselves.
  perform set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_comment := public.add_battle_comment(v_challenge, 1, 1, 'Pab', 'Setup done, 3 tickets left for Roark');
  if not public.can_join_gvg_topic('gvg:' || v_challenge) then raise exception 'Member cannot join challenge topic'; end if;
  if public.can_join_gvg_topic('gvg:' || gen_random_uuid()) then raise exception 'Unknown challenge topic accepted'; end if;
  if public.can_join_gvg_topic('other:' || v_challenge) then raise exception 'Foreign topic accepted'; end if;
  begin
    perform public.add_battle_comment(v_challenge, 1, 1, '   ', 'x');
    raise exception 'Blank author accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.gym_battle_comments(challenge_id, leader_slot, circuit, author_profile, author_name, body)
      values (v_challenge, 1, 1, v_member, 'x', 'direct');
    raise exception 'Direct insert allowed';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- Admin can remove member comments; deleted comments stay for audit.
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.delete_battle_comment(v_comment);
  reset role;
  if (select deleted_at from public.gym_battle_comments where id = v_comment) is null then raise exception 'Soft delete failed'; end if;

  if has_function_privilege('anon', 'public.add_battle_comment(uuid,integer,integer,text,text)', 'execute') then
    raise exception 'Comments exposed to anonymous users';
  end if;
  if not exists(select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'gvg members receive challenge events') then
    raise exception 'Realtime receive policy missing';
  end if;
end;
$$;
rollback;

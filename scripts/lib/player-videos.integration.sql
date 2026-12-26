-- Run against local Supabase. Fixtures and role changes roll back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/player-videos.integration.sql
begin;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_member uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_video uuid;
begin
  insert into auth.users (id) values (v_member), (v_other), (v_admin), (v_outsider);
  insert into public.profiles (id, display_name, app_role) values (v_member, 'Zv Member', 'member'), (v_other, 'Zv Other', 'member'), (v_admin, 'Zv Admin', 'admin'), (v_outsider, 'Zv Outsider', 'member');
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_member, 'member'), (v_gym, v_other, 'member'), (v_gym, v_admin, 'admin');

  perform set_config('request.jwt.claim.sub', v_member::text, true);
  set local role authenticated;
  insert into public.gym_player_videos (url, title, player, types, kind, tickets, team)
    values ('https://youtu.be/zvzvzvzvzvz', 'Zv', 'Zv player', '{Fairy}', 'gym-battle', '{1,1}', '{"120|0282|2","?"}') returning id into v_video;
  begin
    insert into public.gym_player_videos (url, title, player, types, kind) values ('https://youtu.be/zvzvzvzvzvz', 'Zv', 'Zv player', '{Fairy}', 'gym-battle');
    raise exception 'A video was added twice';
  exception when unique_violation then null;
  end;
  begin
    insert into public.gym_player_videos (url, title, player, types, kind) values ('https://youtu.be/zv2', 'Zv', 'Zv player', '{Sound}', 'gym-battle');
    raise exception 'An unknown type accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.gym_player_videos (url, title, player, types, kind) values ('https://youtu.be/zv2', 'Zv', 'Zv player', '{}', 'gym-battle');
    raise exception 'A video without a type accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.gym_player_videos (url, title, player, types, kind) values ('javascript:x', 'Zv', 'Zv player', '{Fairy}', 'gym-battle');
    raise exception 'A bad link accepted';
  exception when check_violation then null;
  end;

  -- Another member corrects it, but can't delete it.
  reset role;
  perform set_config('request.jwt.claim.sub', v_other::text, true);
  set local role authenticated;
  update public.gym_player_videos set title = 'Zv 2' where id = v_video;
  if not found then raise exception 'Another member could not correct a video'; end if;
  delete from public.gym_player_videos where id = v_video;
  if found then raise exception 'Another member deleted a video'; end if;
  begin
    update public.gym_player_videos set created_by = v_other where id = v_video;
    raise exception 'The author can be changed';
  exception when insufficient_privilege then null;
  end;

  -- Someone outside the gym sees and adds nothing.
  reset role;
  if (select updated_by from public.gym_player_videos where id = v_video) is distinct from v_other then raise exception 'updated_by was not kept'; end if;
  perform set_config('request.jwt.claim.sub', v_outsider::text, true);
  set local role authenticated;
  if exists (select 1 from public.gym_player_videos) then raise exception 'Outsider can read videos'; end if;
  begin
    insert into public.gym_player_videos (gym_id, url, title, player, types, kind) values (v_gym, 'https://youtu.be/zv3', 'Zv', 'Zv player', '{Fairy}', 'gym-battle');
    raise exception 'Outsider added a video';
  exception when insufficient_privilege then null;
  end;

  -- An admin deletes any video.
  reset role;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  delete from public.gym_player_videos where id = v_video;
  if not found then raise exception 'Admin could not delete a video'; end if;
  reset role;
  raise notice 'player videos: all checks passed';
end $$;
rollback;

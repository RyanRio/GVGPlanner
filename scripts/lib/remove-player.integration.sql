-- Removing a player who is in a battle plan (20261229200000_remove_planned_players.sql). Run against local Supabase; everything rolls back.
--   docker exec -i supabase_db_gvgplanner psql -U postgres -v ON_ERROR_STOP=1 < scripts/lib/remove-player.integration.sql
begin;
create function pg_temp.has_roster(p_expected boolean) returns void language plpgsql as $$ begin
  if p_expected is distinct from exists (select 1 from public.member_current_roster r join public.gym_roster_members m on m.id = r.member_id where m.member_slug = 'zr-planned') then raise exception 'Expected a roster: %', p_expected; end if;
end $$;
do $$
declare
  v_gym uuid := public.current_gym_id();
  v_admin uuid;
  v_challenge uuid;
  v_attempt uuid := gen_random_uuid();
  v_plan jsonb;
  v_slug text;
begin
  select profile_id into strict v_admin from public.gym_members where gym_id = v_gym and role = 'admin' limit 1;
  insert into public.gym_challenges (gym_id, name) values (v_gym, 'Zr Battle') returning id into v_challenge;
  insert into public.gym_roster_members (gym_id, member_slug, display_name) select v_gym, s, s from unnest(array['zr-planned', 'zr-role', 'zr-dayone', 'zr-free']) s;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform public.import_member_roster('zr-planned', 'zr-planned', '{}', (select jsonb_build_array(jsonb_build_object('pair_id', id, 'sync_level', 1, 'is_ex', false, 'raw_value', '0|0|0|000|0|1')) from (select id from public.sync_pairs limit 1) p), '[]');
  perform pg_temp.has_roster(true);
  set local role authenticated;
  v_plan := jsonb_build_object('circuitCount', 15, 'presets', '[]'::jsonb,
    'strategy', jsonb_build_object('notes', '', 'dayOneMemberIds', jsonb_build_array('zr-dayone'), 'allocations', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'leaderSlot', 1, 'memberId', 'zr-role', 'role', 'attack', 'ticketBudget', null, 'conditional', false, 'notes', '', 'pairIds', '[]'::jsonb))),
    'cells', jsonb_build_array(jsonb_build_object('leaderSlot', 1, 'circuit', 1, 'overridden', false, 'notes', '', 'attempts', jsonb_build_array(jsonb_build_object('id', v_attempt, 'memberId', 'zr-planned', 'purpose', 'attack', 'tickets', 1, 'day', null, 'team', '[]'::jsonb, 'notes', '')))));
  perform public.save_battle_plan(v_challenge, 0, v_plan);
  perform public.record_battle_report(v_challenge, gen_random_uuid(), 0, jsonb_build_object('attemptId', v_attempt, 'leaderSlot', 1, 'circuit', 1, 'memberId', 'zr-planned', 'purpose', 'attack', 'tickets', 1, 'day', 1, 'team', '[]'::jsonb, 'status', 'completed', 'cleared', true, 'hp', '{"center":0,"left":0,"right":0}'::jsonb, 'notes', ''));
  foreach v_slug in array array['zr-planned', 'zr-role', 'zr-dayone', 'zr-free'] loop perform public.delete_roster_member(v_slug); end loop;
  -- The plan with their reported attack can still be saved.
  perform public.save_battle_plan(v_challenge, 1, v_plan);
  reset role;
  if (select string_agg(member_slug, ' ' order by member_slug) from public.gym_roster_members where member_slug like 'zr-%') is distinct from 'zr-dayone zr-planned zr-role' then raise exception 'Only players of a plan stay'; end if;
  if exists (select 1 from public.gym_roster_members where member_slug like 'zr-%' and is_active) then raise exception 'They stay inactive'; end if;
  perform pg_temp.has_roster(false);
end $$;
rollback;

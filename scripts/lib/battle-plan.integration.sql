-- Local Supabase integration coverage. All fixtures and edits roll back.
begin;
do $$
declare admin_id uuid; member_slug text; challenge_id uuid; source jsonb; other_gym uuid; other_challenge uuid;
begin
  select id into strict admin_id from public.profiles where app_role = 'admin' limit 1;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  select m.member_slug into strict member_slug from public.gym_roster_members m where gym_id = public.current_gym_id() and is_active limit 1;
  select datamine into strict source from public.gym_challenges where datamine is not null limit 1;
  source := jsonb_set(jsonb_set(source,'{source,path}',to_jsonb('integration/battle-plan-' || gen_random_uuid())), '{name}', '"Battle plan integration"');
  challenge_id := public.import_gvg_datamine(public.current_gym_id(),source);
  insert into public.gyms(slug,name,created_by) values('battle-test-'||gen_random_uuid(),'Other gym',admin_id) returning id into other_gym;
  insert into public.gym_challenges(gym_id,name) values(other_gym,'Foreign challenge') returning id into other_challenge;
  insert into public.gym_battle_plans(challenge_id) values(other_challenge);
  perform set_config('test.battle_challenge',challenge_id::text,true);
  perform set_config('test.foreign_challenge',other_challenge::text,true);
  perform set_config('test.battle_member',member_slug,true);
  perform set_config('test.original_current',(select id::text from public.gym_challenges where is_current and gym_id = public.current_gym_id() limit 1),true);
end $$;
set local role authenticated;
do $$
declare
  c uuid := current_setting('test.battle_challenge')::uuid;
  member text := current_setting('test.battle_member');
  attempt_id uuid := gen_random_uuid();
  v_report_id uuid := gen_random_uuid();
  a jsonb; plan jsonb; payload jsonb; v integer;
begin
  perform public.set_current_gym_challenge(c);
  perform public.set_current_gym_challenge(current_setting('test.original_current')::uuid);
  if (select count(*) from public.gym_challenges where is_current and gym_id = public.current_gym_id()) <> 1 then raise exception 'Current challenge switch failed'; end if;
  a := jsonb_build_object('id',attempt_id,'memberId',member,'purpose','attack','tickets',3,'day',1,'team','[]'::jsonb,'notes','Test');
  plan := jsonb_build_object('startAt',null,'circuitCount',15,'presets','[]'::jsonb,'cells',jsonb_build_array(jsonb_build_object('leaderSlot',1,'circuit',1,'overridden',true,'notes','','attempts',jsonb_build_array(a))));
  v := public.save_battle_plan(c,0,plan);
  if v <> 1 or public.read_battle_workspace(c)->'cells'->0->'attempts'->0 is distinct from a then raise exception 'Plan round trip failed'; end if;
  if public.read_battle_workspace(current_setting('test.foreign_challenge')::uuid) is not null then raise exception 'Foreign workspace leaked'; end if;
  begin perform public.save_battle_plan(c,0,plan); raise exception 'Stale plan accepted'; exception when sqlstate 'PT409' then null; end;
  begin perform public.save_battle_plan(current_setting('test.foreign_challenge')::uuid,0,plan); raise exception 'Foreign plan saved'; exception when raise_exception then if sqlerrm <> 'Challenge not found for current gym' then raise; end if; end;
  begin perform public.save_battle_plan(c,1,jsonb_set(plan,'{cells,0,attempts,0,memberId}','"not-a-gym-player"')); raise exception 'Foreign player accepted'; exception when raise_exception then if sqlerrm <> 'Player not in current gym' then raise; end if; end;
  begin perform public.save_battle_plan(c,1,jsonb_set(plan,'{cells,0,attempts,0,team}','["not-a-pair"]')); raise exception 'Unknown pair accepted'; exception when raise_exception then if sqlerrm <> 'Invalid team: choose up to three distinct catalog pairs' then raise; end if; end;
  begin perform public.save_battle_plan(c,1,jsonb_set(plan,'{cells,0,attempts,0,tickets}','0')); raise exception 'Zero ticket attempt accepted'; exception when raise_exception then if sqlerrm <> 'Invalid rotation attempt' then raise; end if; end;
  begin update public.gym_battle_plans set version = 99 where challenge_id = c; raise exception 'Direct write allowed'; exception when insufficient_privilege then null; end;
  payload := jsonb_build_object('attemptId',attempt_id,'leaderSlot',1,'circuit',1,'memberId',member,'purpose','attack','tickets',1,'day',1,'team','[]'::jsonb,'status','in_progress','cleared',false,'hp',jsonb_build_object('center',200,'left',null,'right',null),'notes','Started');
  if public.record_battle_report(c,v_report_id,0,payload) <> 1 then raise exception 'Report insert failed'; end if;
  if public.record_battle_report(c,v_report_id,0,payload) <> 1 then raise exception 'Idempotent retry failed'; end if;
  if (select count(*) from public.gym_battle_report_history where gym_battle_report_history.report_id = v_report_id) <> 1 then raise exception 'Retry duplicated history'; end if;
  v := public.save_battle_plan(c,1,plan);
  begin perform public.save_battle_plan(c,v,jsonb_set(plan,'{cells,0,attempts}','[]')); raise exception 'Reported attempt deleted'; exception when raise_exception then if sqlerrm <> 'Reported attempts are protected. Void the report before changing its assignment.' then raise; end if; end;
  -- Adding future work in the same cell is allowed.
  plan := jsonb_set(plan,'{cells,0,attempts}',jsonb_build_array(a,jsonb_set(a,'{id}',to_jsonb(gen_random_uuid()))));
  v := public.save_battle_plan(c,v,plan);
  payload := jsonb_set(jsonb_set(jsonb_set(payload,'{status}','"completed"'),'{tickets}','2'),'{cleared}','true');
  if public.record_battle_report(c,v_report_id,1,payload) <> 2 then raise exception 'Correction failed'; end if;
  if (select hp from public.gym_battle_reports where id = v_report_id) <> '{"center":0,"left":0,"right":0}' then raise exception 'Clear did not normalize HP'; end if;
  begin perform public.record_battle_report(c,v_report_id,0,payload); raise exception 'Stale correction accepted'; exception when sqlstate 'PT409' then null; end;
  begin perform public.record_battle_report(c,gen_random_uuid(),0,payload); raise exception 'Duplicate attempt report accepted'; exception when unique_violation then null; end;
  payload := jsonb_set(jsonb_set(jsonb_set(payload,'{status}','"void"'),'{tickets}','0'),'{cleared}','false');
  if public.record_battle_report(c,v_report_id,2,payload) <> 3 then raise exception 'Void failed'; end if;
  plan := jsonb_set(plan,'{cells,0,attempts}','[]');
  v := public.save_battle_plan(c,v,plan);
  if (select count(*) from public.gym_battle_report_history where gym_battle_report_history.report_id = v_report_id) <> 3 then raise exception 'Correction audit lost'; end if;
  -- Unplanned attempts are recorded without manufacturing a plan entry.
  payload := jsonb_set(jsonb_set(jsonb_set(payload,'{attemptId}',to_jsonb(gen_random_uuid())),'{status}','"completed"'),'{tickets}','3');
  perform public.record_battle_report(c,gen_random_uuid(),0,payload);
  if (select sum(tickets) from public.gym_battle_reports where challenge_id = c) <> 3 then raise exception 'Actual totals wrong after void and unplanned result'; end if;
end $$;
reset role;
do $$
declare c public.gym_challenges; before jsonb;
begin
  select * into strict c from public.gym_challenges where id = current_setting('test.battle_challenge')::uuid;
  before := public.read_battle_workspace(c.id);
  perform public.import_gvg_datamine(c.gym_id,c.datamine);
  if public.read_battle_workspace(c.id) is distinct from before then raise exception 'Datamine reimport altered plan/reports'; end if;
  perform set_config('request.jwt.claim.sub',(select id::text from public.profiles where app_role = 'member' limit 1),true);
end $$;
set local role authenticated;
do $$
begin
  if public.read_battle_workspace(current_setting('test.battle_challenge')::uuid) is null then raise exception 'Member cannot read plan'; end if;
  begin perform public.save_battle_plan(current_setting('test.battle_challenge')::uuid,0,'{}'); raise exception 'Member edited plan'; exception when raise_exception then if sqlerrm <> 'Admin role required' then raise; end if; end;
  begin perform public.record_battle_report(current_setting('test.battle_challenge')::uuid,gen_random_uuid(),0,'{}'); raise exception 'Member submitted report'; exception when raise_exception then if sqlerrm <> 'Admin role required' then raise; end if; end;
  if has_function_privilege('anon','public.record_battle_report(uuid,uuid,integer,jsonb)','execute') then raise exception 'Anonymous report endpoint exposed'; end if;
end $$;
rollback;

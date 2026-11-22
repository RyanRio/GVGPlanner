-- Local Supabase; all fake guilds, identities, reports, and challenge changes roll back.
begin;
do $$
declare admin_id uuid; member_ids text[]; metadata jsonb; challenge uuid;
begin
  select id into strict admin_id from public.profiles where app_role = 'admin' limit 1;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  select array_agg(member_slug order by member_slug) into member_ids from
    (select member_slug from public.gym_roster_members where gym_id = public.current_gym_id() and is_active order by member_slug limit 2) m;
  if cardinality(member_ids) <> 2 then raise exception 'Import at least two roster players before running'; end if;
  select datamine into strict metadata from public.gym_challenges where datamine is not null limit 1;
  metadata := jsonb_set(jsonb_set(metadata,'{source,path}',to_jsonb('discord-integration/'||gen_random_uuid())),'{name}','"Discord integration test"');
  challenge := public.import_gvg_datamine(public.current_gym_id(),metadata);
  perform public.set_current_gym_challenge(challenge);
  insert into public.gym_discord_integrations(guild_id,gym_id,reporting_profile_id,channel_ids,officer_user_ids,enabled)
    values('999999999999999991',public.current_gym_id(),admin_id,array['999999999999999992'],array['999999999999999993'],true);
  insert into public.gym_discord_member_links(guild_id,discord_user_id,member_slug,linked_by) values
    ('999999999999999991','999999999999999994',member_ids[1],'999999999999999993'),
    ('999999999999999991','999999999999999995',member_ids[2],'999999999999999993');
  perform set_config('test.discord_challenge',challenge::text,true);
  perform set_config('test.discord_member',member_ids[1],true);
  perform set_config('test.discord_other_member',member_ids[2],true);
end $$;
set local role service_role;
do $$
declare context jsonb; report jsonb; v_report_id uuid := gen_random_uuid(); challenge uuid := current_setting('test.discord_challenge')::uuid; revision integer;
begin
  perform set_config('request.jwt.claim.sub','',true);
  context := public.read_discord_battle_context('999999999999999991','999999999999999992','999999999999999994','{}',0);
  if context->'actor'->>'memberId' <> current_setting('test.discord_member') or (context->'actor'->>'officer')::boolean then raise exception 'Member context incorrect'; end if;
  if context->'challenge'->>'id' <> challenge::text then raise exception 'Current challenge context incorrect'; end if;
  begin perform public.read_discord_battle_context('999999999999999991','wrong','999999999999999994','{}',0);raise exception 'Wrong channel accepted';exception when raise_exception then if sqlerrm <> 'Use an approved reporting channel' then raise;end if;end;
  begin perform public.read_discord_battle_context('999999999999999991',null,'999999999999999994','{}',0);raise exception 'Null channel accepted';exception when raise_exception then if sqlerrm <> 'Use an approved reporting channel' then raise;end if;end;
  begin perform public.read_discord_battle_context('999999999999999990','999999999999999992','999999999999999994','{}',0);raise exception 'Unknown guild accepted';exception when raise_exception then if sqlerrm <> 'Discord guild is not enabled' then raise;end if;end;
  begin perform public.link_discord_battle_member('999999999999999991','999999999999999992','999999999999999994','{}',0,'999999999999999996',current_setting('test.discord_member'));raise exception 'Member linked another account';exception when raise_exception then if sqlerrm <> 'Only gym officers can link Discord identities' then raise;end if;end;
  perform public.link_discord_battle_member('999999999999999991','999999999999999992','999999999999999993','{}',0,'999999999999999995',null);
  perform public.link_discord_battle_member('999999999999999991','999999999999999992','999999999999999993','{}',0,'999999999999999996',current_setting('test.discord_other_member'));
  report := jsonb_build_object('attemptId',gen_random_uuid(),'leaderSlot',1,'circuit',1,'memberId',current_setting('test.discord_member'),'purpose','attack','tickets',2,'day',1,'team','[]'::jsonb,'status','completed','cleared',false,'hp','{"center":100,"left":null,"right":null}'::jsonb,'notes','Discord report test');
  begin perform public.record_discord_battle_report('999999999999999991','999999999999999992','999999999999999994','{}',0,'999999999999999901',challenge,v_report_id,0,jsonb_set(report,'{memberId}',to_jsonb(current_setting('test.discord_other_member'))));raise exception 'Member impersonated another player';exception when raise_exception then if sqlerrm <> 'You may only report for your linked roster player' then raise;end if;end;
  revision := public.record_discord_battle_report('999999999999999991','999999999999999992','999999999999999994','{}',0,'999999999999999902',challenge,v_report_id,0,report);
  if revision <> 1 then raise exception 'Discord report failed';end if;
  if auth.uid() is not null then raise exception 'Delegated admin identity leaked outside report RPC';end if;
  revision := public.record_discord_battle_report('999999999999999991','999999999999999992','999999999999999994','{}',0,'999999999999999902',challenge,v_report_id,0,report);
  if revision <> 1 or (select count(*) from public.gym_discord_report_events where interaction_id='999999999999999902') <> 1 then raise exception 'Retry duplicated audit';end if;
  begin perform public.record_discord_battle_report('999999999999999991','999999999999999992','999999999999999994','{}',0,'999999999999999902',challenge,v_report_id,0,jsonb_set(report,'{notes}','"different"'));raise exception 'Interaction reuse accepted';exception when sqlstate 'PT409' then null;end;
  report := jsonb_set(report,'{tickets}','1');
  revision := public.record_discord_battle_report('999999999999999991','999999999999999992','999999999999999994','{}',0,'999999999999999903',challenge,v_report_id,1,report);
  if revision <> 2 then raise exception 'Own correction failed';end if;
  begin perform public.record_discord_battle_report('999999999999999991','999999999999999992','999999999999999996','{}',0,'999999999999999904',challenge,v_report_id,2,report);raise exception 'Another member corrected report';exception when raise_exception then if sqlerrm <> 'You may only report for your linked roster player' then raise;end if;end;
  report := jsonb_set(report,'{notes}','"Officer verified correction"');
  revision := public.record_discord_battle_report('999999999999999991','999999999999999992','999999999999999997','{}',32,'999999999999999905',challenge,v_report_id,2,report);
  if revision <> 3 then raise exception 'Manage Guild officer correction failed';end if;
  if public.read_discord_battle_receipt('999999999999999991','999999999999999992','999999999999999994','{}',0,'999999999999999902')->>'revision' <> '1' then raise exception 'Original receipt changed after a later correction';end if;
  if public.read_discord_battle_receipt('999999999999999991','999999999999999992','999999999999999996','{}',0,'999999999999999902') is not null then raise exception 'Receipt leaked to another actor';end if;
  if (select count(*) from public.gym_battle_report_history h where h.report_id=v_report_id) <> 3 then raise exception 'Core revision history missing';end if;
  if (select count(*) from public.gym_discord_report_events where actor_discord_user_id='999999999999999997' and report_revision=3) <> 1 then raise exception 'Verified actor audit missing';end if;
end $$;
-- Server-wide channel policy remains scoped to the same guild and player permissions.
update public.gym_discord_integrations set allow_all_channels=true,channel_ids='{}' where guild_id='999999999999999991';
do $$
declare context jsonb;
begin
  context:=public.read_discord_battle_context('999999999999999991','999999999999999988','999999999999999994','{}',0);
  if context->'actor'->>'memberId' <> current_setting('test.discord_member') or (context->'actor'->>'officer')::boolean then raise exception 'Server-wide mode changed player privileges';end if;
  begin perform public.read_discord_battle_context('999999999999999991',null,'999999999999999994','{}',0);raise exception 'All-channel policy accepted null channel';exception when raise_exception then if sqlerrm<>'Use an approved reporting channel' then raise;end if;end;
  begin perform public.read_discord_battle_context('999999999999999990','999999999999999988','999999999999999994','{}',0);raise exception 'All-channel policy accepted other guild';exception when raise_exception then if sqlerrm<>'Discord guild is not enabled' then raise;end if;end;
  begin perform public.link_discord_battle_member('999999999999999991','999999999999999988','999999999999999994','{}',0,'999999999999999989',current_setting('test.discord_member'));raise exception 'All-channel policy granted officer privileges';exception when raise_exception then if sqlerrm<>'Only gym officers can link Discord identities' then raise;end if;end;
end $$;
reset role;
set local role authenticated;
do $$
begin
  if has_function_privilege('authenticated','public.record_discord_battle_report(text,text,text,text[],bigint,text,uuid,uuid,integer,jsonb)','execute') or
    has_function_privilege('anon','public.read_discord_battle_context(text,text,text,text[],bigint)','execute') then raise exception 'Discord trust boundary exposed';end if;
  begin select count(*) from public.gym_discord_member_links;raise exception 'Browser can read Discord identity mappings';exception when insufficient_privilege then null;end;
end $$;
rollback;

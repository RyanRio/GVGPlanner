-- Rotations for every Gym Battle, next to those saved for one. A row without a challenge and leader is the gym's everywhere;
-- reference.gvgplanner.shared says which leaders it is for and which chain it belongs to: { chain, run, leaderType, attackType, note }.
-- The electric and grass congas, which were code, become such rows. Rows are still never changed by the site: saving one again
-- adds a row with the same line, and the newest counts.
-- This part changes nothing for a site that doesn't know such rows yet, so it can go live before the site does.
-- 20261224080000 then moves the edits made of the congas in one Gym Battle.

alter table public.gym_battle_simulations
  alter column challenge_id drop not null,
  alter column leader_slot drop not null,
  add constraint gym_battle_simulations_scope check (
    (challenge_id is null) = (leader_slot is null)
    and (challenge_id is not null or (
      coalesce(jsonb_typeof(reference->'gvgplanner'->'shared'), '') = 'object'
      and coalesce(reference->'gvgplanner'->'shared'->>'chain', '') <> ''
      and coalesce(reference->'gvgplanner'->'shared'->>'run', '') in ('first', 'next', 'only')
      and coalesce(reference->'gvgplanner'->'shared'->>'leaderType', '') <> ''
      and coalesce(reference->'gvgplanner'->'shared'->>'attackType', '') <> '')));
create index gym_battle_simulations_shared_idx on public.gym_battle_simulations (gym_id, created_at desc) where challenge_id is null;

create or replace function public.check_battle_simulation() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.challenge_id is not null and not exists (select 1 from public.gym_challenges c where c.id = new.challenge_id and c.gym_id = new.gym_id) then
    raise exception 'Challenge is not in this gym';
  end if;
  if new.team_template_id is not null and not exists (select 1 from public.gym_team_templates t where t.id = new.team_template_id and t.gym_id = new.gym_id) then
    raise exception 'Team is not in this gym';
  end if;
  if new.member_id is not null and not exists (select 1 from public.gym_roster_members m where m.id = new.member_id and m.gym_id = new.gym_id) then
    raise exception 'Member is not in this gym';
  end if;
  new.created_by := coalesce(auth.uid(), new.created_by);
  new.created_at := now();
  return new;
end $$;

-- A battle report may name one of them too.
create or replace function public.record_battle_report(p_challenge_id uuid, p_report_id uuid, p_expected_revision integer, p_report jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare v_revision integer; v_gym uuid; r public.gym_battle_reports; v_text text;
begin
  v_revision := public.record_battle_report_core(p_challenge_id, p_report_id, p_expected_revision, p_report);
  select gym_id into v_gym from public.gym_challenges where id = p_challenge_id;
  select * into r from public.gym_battle_reports where id = p_report_id;
  if p_report ? 'setupBefore' then
    if jsonb_typeof(p_report->'setupBefore') not in ('boolean','null') then raise exception 'Setup before must be true, false or unknown'; end if;
    r.setup_before := (p_report->>'setupBefore')::boolean;
  end if;
  if p_report ? 'cheerMemberId' then
    if jsonb_typeof(p_report->'cheerMemberId') not in ('string','null') then raise exception 'Invalid cheer player'; end if;
    r.cheer_member_slug := nullif(p_report->>'cheerMemberId', '');
    if r.cheer_member_slug is not null and not exists(select 1 from public.gym_roster_members where gym_id = v_gym and member_slug = r.cheer_member_slug)
      then raise exception 'Cheer player is not on this gym''s roster'; end if;
  end if;
  if p_report ? 'cheerPairId' then
    if jsonb_typeof(p_report->'cheerPairId') not in ('string','null') then raise exception 'Invalid cheer pair'; end if;
    r.cheer_pair_id := nullif(p_report->>'cheerPairId', '');
    if r.cheer_pair_id is not null and not exists(select 1 from public.sync_pairs where id = r.cheer_pair_id) then raise exception 'Unknown cheer pair'; end if;
  end if;
  if p_report ? 'rotationSimulationId' then
    v_text := nullif(p_report->>'rotationSimulationId', '');
    if jsonb_typeof(p_report->'rotationSimulationId') not in ('string','null')
      or (v_text is not null and v_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then raise exception 'Invalid rotation simulation'; end if;
    if v_text is not null and not exists(select 1 from public.gym_battle_simulations s
      where s.id = v_text::uuid and s.gym_id = v_gym and (s.challenge_id is null or (s.challenge_id = p_challenge_id and s.leader_slot = r.leader_slot)))
      then raise exception 'Rotation simulation must be saved for this challenge and leader, or for every Gym Battle'; end if;
    r.rotation_simulation_id := v_text::uuid;
  end if;
  if p_report ? 'rotationText' then
    if jsonb_typeof(p_report->'rotationText') not in ('string','null') then raise exception 'Invalid rotation'; end if;
    r.rotation_text := nullif(btrim(p_report->>'rotationText'), '');
    if char_length(r.rotation_text) > 500 then raise exception 'Rotation must be at most 500 characters'; end if;
  end if;
  update public.gym_battle_reports g set setup_before = r.setup_before, cheer_member_slug = r.cheer_member_slug, cheer_pair_id = r.cheer_pair_id,
      rotation_simulation_id = r.rotation_simulation_id, rotation_text = r.rotation_text
    where g.id = p_report_id
      and (g.setup_before, g.cheer_member_slug, g.cheer_pair_id, g.rotation_simulation_id, g.rotation_text)
        is distinct from (r.setup_before, r.cheer_member_slug, r.cheer_pair_id, r.rotation_simulation_id, r.rotation_text);
  return v_revision;
end $$;

-- The congas, as the site had them. Older than every edit, so the edits stay the newest versions.
with starters as (select s from jsonb_array_elements($rotations$[
{"name":"Electric conga, first run","pairIds":["084|0025|2","067|0642","065|0145"],"tickets":1,"recipe":{"enemySetup":{},"steps":[{"kind":"action","label":"Discharge","actorId":"10021900001","actionId":"435","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"I Better Go!","actorId":"10365000000","actionId":"13659","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Name-Echoing Thunder","actorId":"10021900001","actionId":"97200","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Wildbolt Storm","actorId":"10020000001","actionId":"847","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"The Original Thunder","actorId":"10365000000","actionId":"6179","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Glory of Leadership!","actorId":"10021900001","actionId":"10216","targetId":"enemy","selected":["10216:mp-refresh:18"],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Grown Up So Much Thunderbolt","actorId":"10365000000","actionId":"123700","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"A Path to Victory! → Red  (1996) & Pikachu","actorId":"10020000001","actionId":"10209@10365000000","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Glory of Leadership!","actorId":"10021900001","actionId":"10216","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Glorious Thunder","actorId":"10365000000","actionId":"6180","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null}],"found":false,"line":"known:Electric conga, opener","builds":[{"pairId":"084|0025|2","moveLevel":5,"gridCellIds":[1036500084,1036500085,1036500018,1036500038,1036500040,1036500045,1036500046,1036500048,1036500050,1036500052,1036500053,1036500055,1036500061,1036500066,1036500069,1036500070,1036500077,1036500078,1036500080,1036500081,1036500082,1036500083],"luckySkillId":15010101},{"pairId":"067|0642","moveLevel":5,"gridCellIds":[],"luckySkillId":15010101},{"pairId":"065|0145","moveLevel":5,"gridCellIds":[1002190148,1002190149,1002190106,1002190108,1002190131,1002190133,1002190135,1002190143,1002190144,1002190145,1002190146,1002190147],"luckySkillId":15010101}],"shared":{"chain":"Electric conga","run":"first","leaderType":"any","attackType":"Electric","note":"Ryan's order. Counts on Glory of Leadership! getting its MP back. If it doesn't, go straight to Glorious Thunder."}}},
{"name":"Electric conga, next runs","pairIds":["224|1024","067|0642","084|0025|2"],"tickets":1,"recipe":{"enemySetup":{"otherRebuffs":{"4":2}},"steps":[{"kind":"action","label":"Ancient Indigo Disk Tera Starstorm","actorId":"10287400000","actionId":"201901","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Wildbolt Storm","actorId":"10020000001","actionId":"847","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"The Original Thunder","actorId":"10365000000","actionId":"6179","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Grown Up So Much Thunderbolt","actorId":"10365000000","actionId":"123700","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"A Path to Victory! → Red  (1996) & Pikachu","actorId":"10020000001","actionId":"10209@10365000000","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Rainbow Jewel Tera Starstorm","actorId":"10287400000","actionId":"4050","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Stellar Shine!","actorId":"10287400000","actionId":"12874","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Grown Up So Much Thunderbolt","actorId":"10365000000","actionId":"123700","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Glorious Thunder","actorId":"10365000000","actionId":"6180","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null}],"found":false,"line":"known:Electric conga, next runs","builds":[{"pairId":"084|0025|2","moveLevel":5,"gridCellIds":[1036500084,1036500085,1036500018,1036500038,1036500040,1036500045,1036500046,1036500048,1036500050,1036500052,1036500053,1036500055,1036500061,1036500066,1036500069,1036500070,1036500077,1036500078,1036500080,1036500081,1036500082,1036500083],"luckySkillId":15010101},{"pairId":"067|0642","moveLevel":5,"gridCellIds":[],"luckySkillId":15010101},{"pairId":"224|1024","moveLevel":5,"gridCellIds":[1028740006,1028740007,1028740025,1028740028,1028740029,1028740033,1028740035,1028740037,1028740038,1028740045,1028740047,1028740049],"luckySkillId":15010301}],"shared":{"chain":"Electric conga","run":"next","leaderType":"any","attackType":"Electric","note":"Ryan's order. Starts with the −2 Electric rebuff Blue leaves on the enemies in the first run. With a grid that gives A Path to Victory! its MP back, use it a second time instead of Stellar Shine!."}}},
{"name":"Grass conga, first run","pairIds":["165|0101","234|1019|2","084|0025|2"],"tickets":1,"recipe":{"enemySetup":{},"steps":[{"kind":"action","label":"The Original Thunder","actorId":"10365000000","actionId":"6179","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Grown Up So Much Thunderbolt","actorId":"10365000000","actionId":"123700","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Buddy Chloroblast","actorId":"10282100000","actionId":"6168","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"A Lotta Fun!","actorId":"10357900000","actionId":"13579","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Remarka-ball Fireworks! → Sygna Suit  Ball Guy & Electrode","actorId":"10282100000","actionId":"12821@10282100000","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Nature All Around Divine Syrup Bomb","actorId":"10357900000","actionId":"128200","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Almighty Syrup Bomb","actorId":"10357900000","actionId":"6256","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Almighty Syrup Bomb","actorId":"10357900000","actionId":"6256","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Glorious Thunder","actorId":"10365000000","actionId":"6180","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Buddy Chloroblast","actorId":"10282100000","actionId":"6168","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Almighty Energy Ball","actorId":"10357900000","actionId":"6255","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Almighty Energy Ball","actorId":"10357900000","actionId":"6255","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Nature All Around Divine Syrup Bomb","actorId":"10357900000","actionId":"128200","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null}],"found":true,"line":"known:Grass conga, first run","builds":[{"pairId":"084|0025|2","moveLevel":5,"gridCellIds":[1036500084,1036500085,1036500018,1036500038,1036500040,1036500045,1036500046,1036500048,1036500050,1036500053,1036500056,1036500058,1036500063,1036500066,1036500069,1036500070,1036500077,1036500078,1036500080,1036500081,1036500082,1036500083],"luckySkillId":15010101}],"shared":{"chain":"Grass conga","run":"first","leaderType":"any","attackType":"Grass","note":"For neutral damage in circuits 4 to 6. If time runs out, stop after the second Buddy Chloroblast (10 actions)."}}},
{"name":"Grass conga, next runs","pairIds":["165|0101","234|1019|2","084|0025|2"],"tickets":1,"recipe":{"enemySetup":{"otherRebuffs":{"5":2}},"steps":[{"kind":"action","label":"The Original Thunder","actorId":"10365000000","actionId":"6179","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Grown Up So Much Thunderbolt","actorId":"10365000000","actionId":"123700","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Buddy Chloroblast","actorId":"10282100000","actionId":"6168","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"A Lotta Fun!","actorId":"10357900000","actionId":"13579","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Remarka-ball Fireworks! → Sygna Suit  Ball Guy & Electrode","actorId":"10282100000","actionId":"12821@10282100000","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Nature All Around Divine Syrup Bomb","actorId":"10357900000","actionId":"128200","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Almighty Syrup Bomb","actorId":"10357900000","actionId":"6256","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Almighty Syrup Bomb","actorId":"10357900000","actionId":"6256","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Glorious Thunder","actorId":"10365000000","actionId":"6180","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Buddy Chloroblast","actorId":"10282100000","actionId":"6168","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Almighty Energy Ball","actorId":"10357900000","actionId":"6255","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Almighty Energy Ball","actorId":"10357900000","actionId":"6255","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null},{"kind":"action","label":"Nature All Around Divine Syrup Bomb","actorId":"10357900000","actionId":"128200","targetId":"enemy","selected":[],"note":"","durationSeconds":0,"observed":null}],"found":true,"line":"known:Grass conga, next runs","builds":[{"pairId":"084|0025|2","moveLevel":5,"gridCellIds":[1036500084,1036500085,1036500018,1036500038,1036500040,1036500045,1036500046,1036500048,1036500050,1036500053,1036500056,1036500058,1036500063,1036500066,1036500069,1036500070,1036500077,1036500078,1036500080,1036500081,1036500082,1036500083],"luckySkillId":15010101}],"shared":{"chain":"Grass conga","run":"next","leaderType":"any","attackType":"Grass","note":"The same order. Starts with the −2 Grass rebuff Kieran leaves on the enemies in the first run."}}}
]$rotations$::jsonb) s),
owners as (select g.id as gym_id, (select m.profile_id from public.gym_members m where m.gym_id = g.id and m.role = 'admin' order by m.profile_id limit 1) as admin_id from public.gyms g)
insert into public.gym_battle_simulations (gym_id, circuit, pair_ids, tickets, name, reference, data_version, created_by)
select o.gym_id, 4, array(select jsonb_array_elements_text(s->'pairIds')), (s->>'tickets')::integer, s->>'name',
  jsonb_build_object('schemaVersion', 2, 'app', 'GVGPlanner', 'gvgplanner', s->'recipe'), 'steps only', o.admin_id
from starters cross join owners o where o.admin_id is not null;
update public.gym_battle_simulations set created_at = '2026-12-23 00:00:00+00' where challenge_id is null;

-- Edits from before versions were stored were told apart by name; now they say which rotation they are of.
update public.gym_battle_simulations e
set reference = jsonb_set(e.reference, '{gvgplanner,line}', s.reference->'gvgplanner'->'line')
from public.gym_battle_simulations s
where s.challenge_id is null and s.gym_id = e.gym_id and s.name = e.name and s.pair_ids @> e.pair_ids and s.pair_ids <@ e.pair_ids
  and e.challenge_id is not null and jsonb_typeof(e.reference->'gvgplanner') = 'object' and not e.reference->'gvgplanner' ? 'line';

notify pgrst, 'reload schema';

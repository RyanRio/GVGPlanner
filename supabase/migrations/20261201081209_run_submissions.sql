-- Faster run submissions: screenshot evidence and quick reports from Discord.
-- * gym_battle_run_evidence keeps what each submission was based on (score, exact damage, HP %,
--   the screenshot's file name on the bot host and/or its Discord message link), linked to the
--   report it produced. Reports themselves are unchanged. Screenshots stay on the bot host.
-- * The bot's context now carries round stats and the circuit count so it can turn a results
--   screen (base score, HP %) into a circuit and absolute HP.

create table if not exists public.gym_battle_run_evidence (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.gym_challenges(id) on delete cascade,
  report_id uuid not null references public.gym_battle_reports(id) on delete cascade,
  source text not null check (source in ('screenshot', 'quick')),
  screenshot_file text,
  message_url text check (message_url is null or message_url ~ '^https://(ptb\.|canary\.)?discord(app)?\.com/channels/'),
  base_score bigint check (base_score >= 0),
  score bigint check (score >= 0),
  damage bigint check (damage >= 0),
  damage_fraction numeric check (damage_fraction between 0 and 1),
  hp_percent jsonb,
  extraction jsonb,
  discord_user_id text,
  interaction_id text,
  created_at timestamptz not null default now(),
  unique (report_id, interaction_id)
);
create index if not exists gym_battle_run_evidence_challenge_idx on public.gym_battle_run_evidence(challenge_id, created_at desc);
alter table public.gym_battle_run_evidence enable row level security;
drop policy if exists "Members read run evidence" on public.gym_battle_run_evidence;
create policy "Members read run evidence" on public.gym_battle_run_evidence for select to authenticated
using (exists (select 1 from public.gym_challenges c where c.id = challenge_id and c.gym_id = public.current_gym_id()));
revoke insert, update, delete on public.gym_battle_run_evidence from anon, authenticated;
grant select on public.gym_battle_run_evidence to authenticated, service_role;

-- Bot bridge: attach evidence to a report it just saved (same guild/channel checks as reports).
create or replace function public.record_discord_run_evidence(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint,
  p_interaction_id text, p_report_id uuid, p_evidence jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare context jsonb; r public.gym_battle_reports; v_id uuid;
begin
  context := public.require_discord_context(p_guild_id,p_channel_id,p_actor_id,p_role_ids,p_permissions);
  select * into r from public.gym_battle_reports where id = p_report_id;
  if r.id is null or not exists (select 1 from public.gym_challenges c where c.id = r.challenge_id and c.gym_id = (context->>'gymId')::uuid)
    then raise exception 'Report not found'; end if;
  if coalesce(p_evidence->>'source','') not in ('screenshot','quick') then raise exception 'Invalid evidence source'; end if;
  insert into public.gym_battle_run_evidence(challenge_id, report_id, source, screenshot_file, message_url, base_score, score, damage, damage_fraction, hp_percent, extraction, discord_user_id, interaction_id)
  values (r.challenge_id, r.id, p_evidence->>'source', nullif(p_evidence->>'screenshotFile',''), nullif(p_evidence->>'messageUrl',''),
    (p_evidence->>'baseScore')::bigint, (p_evidence->>'score')::bigint, (p_evidence->>'damage')::bigint, (p_evidence->>'damageFraction')::numeric,
    p_evidence->'hpPercent', p_evidence->'extraction', p_actor_id, p_interaction_id)
  on conflict (report_id, interaction_id) do update set source = excluded.source
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.record_discord_run_evidence(text,text,text,text[],bigint,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.record_discord_run_evidence(text,text,text,text[],bigint,text,uuid,jsonb) to service_role;

-- Context: add round stats (points, HP) and the plan's circuit count to the challenge.
create or replace function public.read_discord_battle_context(p_guild_id text, p_channel_id text, p_actor_id text, p_role_ids text[], p_permissions bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare context jsonb; challenge uuid;
begin
  context := public.require_discord_context(p_guild_id,p_channel_id,p_actor_id,p_role_ids,p_permissions);
  select id into challenge from public.gym_challenges where gym_id = (context->>'gymId')::uuid and is_current;
  return jsonb_build_object('actor',context,'challenge',
    (select jsonb_build_object('id',c.id,'name',c.name,
      'leaders',(select jsonb_agg(jsonb_build_object('slot',slot_number,'name',leader_name,'weakness',weakness_type) order by slot_number) from public.gym_challenge_leaders where challenge_id = c.id),
      'roundStats',(select coalesce(jsonb_agg(jsonb_build_object('roundNumber',round_number,'points',points,'middleHp',middle_hp,'sideHp',side_hp) order by round_number),'[]') from public.gym_challenge_round_stats where challenge_id = c.id),
      'circuitCount',(select circuit_count from public.gym_battle_plans where challenge_id = c.id))
     from public.gym_challenges c where c.id = challenge),
    'workspace',case when challenge is null then null else public.read_battle_workspace(challenge) end,
    'members',(select coalesce(jsonb_agg(jsonb_build_object('id',member_slug,'name',display_name,'active',is_active) order by display_name),'[]') from public.gym_roster_members where gym_id = (context->>'gymId')::uuid),
    'links',(select coalesce(jsonb_agg(jsonb_build_object('userId',discord_user_id,'memberId',member_slug)),'[]') from public.gym_discord_member_links where guild_id = p_guild_id));
end $$;
notify pgrst, 'reload schema';

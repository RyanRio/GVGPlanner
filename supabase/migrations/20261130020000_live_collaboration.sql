-- Live collaboration: per-challenge private realtime topic ("gvg:<challenge uuid>"),
-- presence, and a discussion thread per leader/circuit battle.

create table public.gym_battle_comments (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.gym_challenges(id) on delete cascade,
  leader_slot integer not null check (leader_slot between 1 and 8),
  circuit integer not null check (circuit between 1 and 60),
  author_profile uuid not null references public.profiles(id),
  -- Self-declared: several members may share one login, so the name is shown as typed.
  author_name text not null check (char_length(btrim(author_name)) between 1 and 40),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index gym_battle_comments_cell_idx on public.gym_battle_comments (challenge_id, leader_slot, circuit, created_at);
alter table public.gym_battle_comments enable row level security;
create policy "gym reads battle comments" on public.gym_battle_comments for select to authenticated using
  (exists(select 1 from public.gym_challenges c where c.id = challenge_id and c.gym_id = public.current_gym_id()));
revoke all on public.gym_battle_comments from anon, authenticated;
grant select on public.gym_battle_comments to authenticated;

-- Any signed-in gym member (admin or member) may discuss; only admins edit plans/reports.
create function public.assert_battle_member(p_challenge uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_gym uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select c.gym_id into v_gym from public.gym_challenges c
    where c.id = p_challenge and c.gym_id = public.current_gym_id()
      and exists(select 1 from public.gym_members m where m.gym_id = c.gym_id and m.profile_id = auth.uid());
  if v_gym is null then raise exception 'Challenge not found for your gym'; end if;
  return v_gym;
end $$;

create function public.add_battle_comment(p_challenge_id uuid, p_leader_slot integer, p_circuit integer, p_author_name text, p_body text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.assert_battle_member(p_challenge_id);
  if (select count(*) from public.gym_battle_comments
      where author_profile = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Too many messages; wait a minute';
  end if;
  insert into public.gym_battle_comments(challenge_id, leader_slot, circuit, author_profile, author_name, body)
    values (p_challenge_id, p_leader_slot, p_circuit, auth.uid(), btrim(p_author_name), btrim(p_body))
    returning id into v_id;
  return v_id;
end $$;

create function public.delete_battle_comment(p_comment_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_comment public.gym_battle_comments;
begin
  select * into v_comment from public.gym_battle_comments where id = p_comment_id and deleted_at is null for update;
  if v_comment.id is null then raise exception 'Comment not found'; end if;
  perform public.assert_battle_member(v_comment.challenge_id);
  if v_comment.author_profile <> auth.uid() and public.current_profile_role() is distinct from 'admin' then
    raise exception 'Only the author or an admin can remove this comment';
  end if;
  update public.gym_battle_comments set deleted_at = now() where id = p_comment_id;
end $$;

revoke all on function public.assert_battle_member(uuid) from public, anon, authenticated;
revoke all on function public.add_battle_comment(uuid,integer,integer,text,text), public.delete_battle_comment(uuid) from public, anon;
grant execute on function public.add_battle_comment(uuid,integer,integer,text,text), public.delete_battle_comment(uuid) to authenticated;

-- One small broadcast per change; clients refetch through the normal RLS-checked reads.
-- A realtime failure must never block a save, so errors are swallowed here.
create function public.broadcast_gvg_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_payload jsonb;
begin
  v_payload := jsonb_build_object('table', tg_table_name, 'op', tg_op, 'by', auth.uid(), 'at', now());
  if tg_table_name = 'gym_battle_plans' then
    v_payload := v_payload || jsonb_build_object('version', new.version);
  elsif tg_table_name in ('gym_battle_reports', 'gym_battle_comments') then
    v_payload := v_payload || jsonb_build_object('leaderSlot', new.leader_slot, 'circuit', new.circuit);
  end if;
  begin
    perform realtime.send(v_payload, 'change', 'gvg:' || new.challenge_id::text, true);
  exception when others then
    raise warning 'GVG realtime broadcast skipped: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function public.broadcast_gvg_change() from public, anon, authenticated;

create trigger gym_battle_plans_broadcast after insert or update on public.gym_battle_plans
  for each row execute function public.broadcast_gvg_change();
create trigger gym_battle_reports_broadcast after insert or update on public.gym_battle_reports
  for each row execute function public.broadcast_gvg_change();
create trigger gym_battle_comments_broadcast after insert or update on public.gym_battle_comments
  for each row execute function public.broadcast_gvg_change();

-- Private channel access: gym members receive their challenges' events and may share presence.
create function public.can_join_gvg_topic(p_topic text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_topic ~ '^gvg:[0-9a-f-]{36}$' and exists(
    select 1 from public.gym_challenges c
    join public.gym_members m on m.gym_id = c.gym_id and m.profile_id = auth.uid()
    where c.id = substr(p_topic, 5)::uuid and c.gym_id = public.current_gym_id());
$$;
revoke all on function public.can_join_gvg_topic(text) from public, anon;
grant execute on function public.can_join_gvg_topic(text) to authenticated;

create policy "gvg members receive challenge events" on realtime.messages for select to authenticated
  using (public.can_join_gvg_topic((select realtime.topic())));
create policy "gvg members share presence" on realtime.messages for insert to authenticated
  with check (realtime.messages.extension = 'presence' and public.can_join_gvg_topic((select realtime.topic())));

notify pgrst, 'reload schema';

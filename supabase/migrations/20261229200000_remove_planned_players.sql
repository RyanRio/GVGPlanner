-- Removing a player who is in a battle plan made every later save of that plan fail with "Player not in current gym", and a reported
-- attack of theirs, which has to stay as it is, made that permanent. Such a player now stays as an inactive entry without a roster:
-- they can't sign in, aren't offered anywhere, and importing their roster again brings them back.
create or replace function public.delete_roster_member(p_member_slug text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_gym uuid := public.current_gym_id();
  v_member uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if public.current_profile_role() is distinct from 'admin' then raise exception 'Admin role required'; end if;
  if v_gym is null then raise exception 'Current user is not assigned to a gym'; end if;
  select m.id into v_member from public.gym_roster_members m where m.gym_id = v_gym and m.member_slug = p_member_slug for update;
  if v_member is null then return; end if;
  if exists (
    select 1 from public.gym_challenges c join public.gym_battle_reports r on r.challenge_id = c.id
    where c.gym_id = v_gym and p_member_slug in (r.member_slug, r.cheer_member_slug)
  ) or exists (
    select 1 from public.gym_challenges c join public.gym_battle_plan_cells b on b.challenge_id = c.id
    where c.gym_id = v_gym and b.attempts @> jsonb_build_array(jsonb_build_object('memberId', p_member_slug))
  ) or exists (
    -- Presets, roles, day-one players and the opening lineup name players too.
    select 1 from public.gym_challenges c join public.gym_battle_plans p on p.challenge_id = c.id
    where c.gym_id = v_gym and (
      jsonb_path_exists(p.presets, '$.**.memberId ? (@ == $slug)', jsonb_build_object('slug', p_member_slug))
      or jsonb_path_exists(p.strategy, '$.**.memberId ? (@ == $slug)', jsonb_build_object('slug', p_member_slug))
      or p.strategy->'dayOneMemberIds' ? p_member_slug)
  ) then
    update public.gym_roster_members set is_active = false where id = v_member;
    delete from public.member_current_roster where member_id = v_member;
    delete from public.roster_imports where member_id = v_member;
  else
    delete from public.gym_roster_members where id = v_member;
  end if;
end $$;
revoke all on function public.delete_roster_member(text) from public, anon;
grant execute on function public.delete_roster_member(text) to authenticated;
notify pgrst, 'reload schema';

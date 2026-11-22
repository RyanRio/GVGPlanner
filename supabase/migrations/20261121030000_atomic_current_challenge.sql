-- A single UPDATE could enable the new current row before clearing the old row,
-- violating the partial unique index depending on row scan order.
create or replace function public.set_current_gym_challenge(p_challenge_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_gym uuid;
begin
  v_gym := public.assert_battle_admin(p_challenge_id);
  perform 1 from public.gyms where id = v_gym for update;
  update public.gym_challenges set is_current = false where gym_id = v_gym and is_current and id <> p_challenge_id;
  update public.gym_challenges set is_current = true where id = p_challenge_id;
end $$;
revoke all on function public.set_current_gym_challenge(uuid) from public, anon;
grant execute on function public.set_current_gym_challenge(uuid) to authenticated;

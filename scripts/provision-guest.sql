-- Turns an existing Auth user into a guest of the gym. Run in the Supabase SQL editor after
-- creating the user (Authentication -> Add user, auto-confirmed). Change the email first.
do $$
declare
  v_email constant text := 'guest@example.com';
  v_user uuid;
  v_gym uuid;
begin
  select id into strict v_user from auth.users where lower(email) = lower(v_email);
  if exists (select 1 from public.profiles where id = v_user and app_role <> 'guest') then
    raise exception '% already has a non-guest profile', v_email;
  end if;
  select id into strict v_gym from public.gyms order by created_at, id limit 1;
  insert into public.profiles (id, display_name, app_role) values (v_user, 'Guest', 'guest')
    on conflict (id) do nothing;
  insert into public.gym_members (gym_id, profile_id, role) values (v_gym, v_user, 'member')
    on conflict (gym_id, profile_id) do nothing;
end $$;

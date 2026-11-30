revoke execute on function public.current_gym_id(), public.current_profile_role() from public, anon;
grant execute on function public.current_gym_id(), public.current_profile_role()
  to authenticated, service_role;

alter function public.current_profile_id() set search_path = '';
alter function public.set_updated_at() set search_path = '';

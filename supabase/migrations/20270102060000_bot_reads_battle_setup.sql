-- The bot draws a shared rotation in its own Gym Battle, which isn't always the current one. Hosted Supabase gives service_role no table access by itself.
grant select on public.gym_challenge_leaders, public.gym_challenge_modifiers to service_role;

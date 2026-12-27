-- The bot's /rotation lists rotations with several attacks as the site does. Hosted Supabase gives service_role no table access by itself.
grant select on public.gym_attack_chains to service_role;

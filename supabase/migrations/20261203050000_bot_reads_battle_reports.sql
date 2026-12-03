-- Scheduled pings (gym_discord_scheduled_pings) are skipped once their attempts are reported; the
-- bot (service role) checks gym_battle_reports directly. Hosted projects don't grant service_role
-- table access by default, so grant read access explicitly.
grant select on public.gym_battle_reports to service_role;

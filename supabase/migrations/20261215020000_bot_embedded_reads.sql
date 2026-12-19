-- Tables the bot (service role) reads as embedded resources in its selects (e.g. gym_roster_members ->
-- member_current_roster). Hosted projects don't grant service_role table access by default
-- (20261215010000_bot_table_reads.sql covers the tables it queries directly).
grant select on
  public.member_current_roster,
  public.gym_battle_plans,
  public.gym_challenge_round_stats
to service_role;

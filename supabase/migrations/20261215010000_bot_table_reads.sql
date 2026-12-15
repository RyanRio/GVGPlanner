-- The bot (service role) reads these tables directly. Hosted projects don't grant service_role table access by
-- default (see 20261203050000_bot_reads_battle_reports.sql), so grant read access explicitly. Writes keep going
-- through the SECURITY DEFINER discord_* functions, which check the Discord actor.
grant select on
  public.gym_member_builds,
  public.gym_member_gear_sets,
  public.gym_member_team_gear,
  public.gym_team_templates,
  public.gym_battle_plan_cells
to service_role;

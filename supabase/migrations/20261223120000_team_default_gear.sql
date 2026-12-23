-- The gym's default gear for each team of the library: 30% moves or 30% sync moves under the team type's weather,
-- terrain or zone. The sets themselves are the same for every gym (shared/gear-sets.mjs gymGearSet), so only the
-- choice is stored. Used where a member has no gear of their own for the team. Existing and new teams use moves.
-- Row level security is unchanged: the gym reads, admins write.
alter table public.gym_team_templates
  add column default_gear text not null default 'moves' check (default_gear in ('moves', 'sync'));

notify pgrst, 'reload schema';

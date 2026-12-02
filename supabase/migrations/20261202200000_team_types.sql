-- One team library for attack, setup and cheer teams. A team now lists the weakness types it is
-- for (`types`, empty = every leader) instead of one `type`. Setup/cheer runs are usually type
-- specific (the type's Arc Suit rebuff), so they move into the library too; who can run a team is
-- derived from rosters, so the per-member cheer table is no longer needed.
--
-- `type` stays as a legacy column the app keeps in step (one type → that type, else 'Off-type'),
-- so an older deployed frontend still reads sensible values.

alter table public.gym_team_templates add column types text[] not null default '{}';
update public.gym_team_templates set types = case when type = 'Off-type' then '{}' else array[type] end;

-- Per-member cheer teams → library cheer teams for every leader. Copies of the same pairs on
-- several members become one team.
insert into public.gym_team_templates (gym_id, name, type, types, purpose, slots, notes)
select distinct on (gym_id, pair_key)
  gym_id, name, 'Off-type', '{}', 'cheer',
  (select jsonb_agg(jsonb_build_object('pairId', s->>'pairId', 'alternates', coalesce(s->'alternates', '[]'::jsonb),
     'minMoveLevel', 1, 'requireEx', false, 'requireExRole', false)) from jsonb_array_elements(slots) s),
  notes
from (
  select c.*, (select string_agg(s->>'pairId', '+' order by s->>'pairId') from jsonb_array_elements(c.slots) s) as pair_key
  from public.gym_member_cheer_teams c
) c
order by gym_id, pair_key, created_at;

drop table public.gym_member_cheer_teams;
drop function public.touch_member_cheer_team();

notify pgrst, 'reload schema';

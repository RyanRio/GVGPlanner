-- Edits of the congas were saved for one Gym Battle. Now they count for all, like the rotation they belong to. Ids and times stay, so
-- links, reports and "Undo last edit" keep working. Apply once the site that reads such rows is live: the one before it only shows a
-- Gym Battle's own rows.
update public.gym_battle_simulations e
set challenge_id = null, leader_slot = null, reference = jsonb_set(e.reference, '{gvgplanner,shared}', s.reference->'gvgplanner'->'shared')
from public.gym_battle_simulations s
where s.challenge_id is null and s.data_version = 'steps only' and s.gym_id = e.gym_id
  and s.reference->'gvgplanner'->>'line' = e.reference->'gvgplanner'->>'line' and e.challenge_id is not null;

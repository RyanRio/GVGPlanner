# Comparing gear

Builds & Damage › Gear on the website and the Gear tab of the Discord Activity compare two gear sets on a team. For every attack they show the damage with gear A and gear B and which one is better. Buddy moves are listed as their own kind of attack.

- `src/lib/gear-compare.ts`: the comparison (no React, no Supabase).
- `src/GearCompare.tsx`: the screen. `src/GearSlotEditor.tsx` edits one piece.
- `npm.cmd run test:gear-compare`: tests against BattlePlanner's engine and the sheet.

## How it relates to the gear sheet

The gym's "Skill Gear Comparison Tool" sheet compares `(offensive stat + gear stat) × (1 + gear %)`. The engine gives the same difference, and the tests check that on real pairs, including the sheet's own example. The planner fills in what the sheet asks you to type:

| Sheet input | Here |
| --- | --- |
| Offensive stat, extra stat | The pair's level, potential, EX, grid and Team Skills |
| Gear offensive stat | The piece's stats, only for pairs that match one of its themes |
| Move % and sync % | The piece's effects, only when their condition holds (type, critical hit, status, weather, terrain, zone, HP) |

The sheet's Defensive tab is not covered: the engine has no model of damage to the team. HP, Def, Sp. Def, Speed and damage reduction are listed for each pair, but not scored.

## Buddy moves and "Everything maxed"

"Everything maxed" is the default. It sets every boost to its cap, so buddy moves that grow with stats, Next effects or gauge show their peak damage. The caps are in `MAXED_TEXT`.

Boosts multiply both sets equally, so they change the damage shown and not which set is better. A set's lead is therefore about the same % on a pair's buddy move as on its other moves of the same category and type. The amount of damage at stake is much larger on the buddy move.

## Terrain

The terrain list is the engine's own (`TERRAIN_TYPE_IDS`), so it only offers terrains the engine calculates.

## Gym default sets

`gymGearSet` in `shared/gear-sets.mjs` makes two sets for each of the 18 types: 30% moves and 30% sync moves. They are example gear for planning, not anyone's real gear, and are not stored.

- Each piece rolls the type's weather, terrain or zone (4%), "WTZ Change" (3%) and the type's own moves (3%). Three pieces make 30%, the most those effects allow when each is on a piece once. The most any gear gives is 45% (15% per piece, nine 5% effects such as "Opp Paralyzed: Moves ↑ 5%"), shared by moves and sync moves. The type's weather, terrain or zone has to be up: without it only the 9% for the type's own moves is left.
- Fire uses sun, Water rain, Electric, Grass and Psychic their terrain, and every other type its zone (Ice uses Ice Zone, not hail; Rock uses Rock Zone, not a sandstorm).
- Stats total +100 Atk, Sp. Atk and HP, as in `docs/IDEAL-DAMAGE.md`.
- The only theme is the type's, so pairs of other types on the team get nothing.

`gym_team_templates.default_gear` (`moves` or `sync`, default `moves`) says which one a team uses. Admins change it in Builds & Damage › Gear or in the team editor. An off-type team uses the type at least two of its pairs share.

Order: the member's choice for the team, their default set, the builds' manual numbers, then the gym default. A member's default set that is only for other types is skipped, because it would do nothing for the team.

Guests always see the moves set, because the guest snapshot has no `default_gear`.

`npm.cmd run test:gym-gear` checks every set against BattlePlanner's gear rules.

# Comparing gear

Teams › Gear on the website and the Gear tab of the Discord Activity compare two gear sets on a team. For every attack they show the damage with gear A and gear B and which one is better. Buddy moves are listed as their own kind of attack.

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

The terrain list is the engine's own (`TERRAIN_TYPE_IDS`). Psychic Terrain appears once `vendor/battleplanner` points at a version that supports it.

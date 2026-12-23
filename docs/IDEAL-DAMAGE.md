# Ideal damage (`/compare`)

Compares pairs with everything prepared instead of at the start of a battle: "who caps their sync first?" The rules are in
`shared/ideal-damage.mjs`, the numbers come from BattlePlanner's engine, the picture is `bot/src/compare-card.mjs`.

## What every pair gets

- 5/5, EX and EX role, level 200, and the grid (within the energy limit) that gives this attack the most damage.
- Lucky skill Super Powered 3.
- 5 sync buffs, ↑ Next 10, rebuff −2 on the target, gear with +20% damage and +100 Atk/Sp. Atk, and superawakening 5 where the pair has it. These are the
  command's options.
- Own stats +6, the target's Def and Sp. Def −6, a critical and supereffective hit, full HP.
- One gym boss: Def and Sp. Def 83, half of a lowered stat undone. No battle rules (`no physical damage` and so on).
- One hit does at most 9,999,999. Results show both the capped number and what it would be without the cap.

## What depends on the team

A field, circle, status, rebuff or Supereffective ↑ Next counts only if the pair or one of its two partners sets it, read from the game's own
move and passive texts. Of several weathers, terrains and zones, or several statuses, the best one is used.

The partners are the ones given in the command, else the usual team (`KNOWN_TEAMS`: Sabi with Red (1996) and Rika & Great Tusk, Arc Suit Kieran with
Sygna Suit Ball Guy and Bede & Inteleon), else the best found: every pair is tried alone, the best 16 in twos, and the best 3 teams with their grids. The
search looks only at this one hit, not at whether the team survives or has the turns to set everything up.

Supereffective ↑ Next often comes from a move with a single use. Both rows assume it is active, so a team may only get it for one of them.

"First sync" is the pair's first sync move of the battle. "Later syncs" come after it, with whatever the first one set up, at the same sync buffs and the same grid.
"Always caps from N buffs" means even the lowest damage roll reaches the cap.

## Checked against PoMaTools

Ryan's PoMaTools calculation for Sabi (2026-12-23: 8 sync buffs, 20% sync gear, +100 Atk gear, target Def 83 at −6 with Enlightenment 5, Physical Break
and a 50% cheer on, 1602 Atk) gives up to 12,000,178 for the first sync and 9,352,479 to 10,391,644 for the next one at 9 buffs. The engine gives exactly
the same for that build: no lucky skill, no partner grids, and 40 Atk less than a full build, which is what the EX role adds.

The card leaves the cheer out by default (Ryan's choice; the `cheer` option adds it), and gives everyone the lucky skill, the EX role and partner grids.

Break raises ordinary moves (×1.5), not syncs.

## Not confirmed in game

- Several circles multiply each other (from PoMaTools).
- Kieran's Grassy Terrain grid skill is 30% (10% per rank).
- A Field EX sets the normal, not the EX, field; a Multi EX lowers its type's rebuff by one after its first sync.

Passives the engine can't calculate are listed on the card as "Not counted".

# Ideal damage (`/compare`)

Compares pairs with everything prepared instead of at the start of a battle: "who caps their sync first?" The rules are in
`shared/ideal-damage.mjs`, the numbers come from BattlePlanner's engine, the picture is `bot/src/compare-card.mjs`.

## What every pair gets

- 5/5, EX and EX role, level 200, and the grid (up to 60 energy) that gives this attack the most damage.
- Lucky skill Super Powered 3.
- 5 sync buffs, ↑ Next 10, rebuff −2 on the target, gear with +20% damage and +35 Atk/Sp. Atk, and superawakening 5 where the pair has it. These are the
  command's options.
- Own stats +6, the target's Def and Sp. Def −6, a critical and supereffective hit, full HP.
- One gym boss: Def and Sp. Def 83, half of a lowered stat undone. No battle rules (`no physical damage` and so on).
- One hit does at most 9,999,999. Results show both the capped number and what it would be without the cap.

## What depends on the team

A field, circle, status, rebuff or Supereffective ↑ Next counts only if the pair or one of its two partners sets it, read from the game's own
move and passive texts. Of several weathers, terrains and zones, or several statuses, the best one is used.

The partners are the ones given in the command, else the usual team (`KNOWN_TEAMS`: Sabi with Red (1996) and Rika & Great Tusk, Arc Suit Kieran with
Sygna Suit Ball Guy and Red (1996)), else the best found: every pair is tried alone, the best 16 in twos, and the best 3 teams with their grids. The
search looks only at this one hit, not at whether the team survives or has the turns to set everything up.

"First sync" is the pair's first sync move of the battle. "Later syncs" come after it, with whatever the first one set up, at the same sync buffs and the same grid.
"Always caps from N buffs" means even the lowest damage roll reaches the cap.

## Checked against PoMaTools

Ryan's PoMaTools calculation for Sabi (2026-12-23, 8 sync buffs, 20% sync gear, target Def 83 at −6 with Enlightenment 5, Physical Break on) gives 10,496,785 to 11,663,095 for the first sync and 9,089,769 to 10,099,744
for the next one at 9 buffs. With the defaults above and those buffs, `/compare` gives exactly the same. The +35 Atk is worked out from its 1557 Atk. Break
raises ordinary moves only, not syncs, so the card does not list it for syncs.

## Not confirmed in game

- Several circles multiply each other (from PoMaTools).
- Kieran's Grassy Terrain grid skill is 30% (10% per rank).
- A Field EX sets the normal, not the EX, field; a Multi EX lowers its type's rebuff by one after its first sync.

Passives the engine can't calculate are listed on the card as "Not counted".

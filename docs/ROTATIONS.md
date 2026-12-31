# Rotations

A rotation is a move order for a team, with its own copy of each pair's sync grid and lucky skill. The site plays it with BattlePlanner's engine and shows what it does. *Builds & Damage › Rotations* lists all of them.

Figures are averages over the damage rolls. One hit does at most 9,999,999 to each enemy. The engine has no clock: it only spends move gauge. Enemy turns only make Move Breaks run out.

## The list

- Best damage per ticket first. Each is played on the circuit it was saved on, with every pair at full investment: 5/5 EX, EX role, superawakening 5, and the rotation's own grids.
- **Made for** keeps those meant for one circuit: saved on it, or in a folder for circuits that include it (`src/lib/rotation-circuits.ts`). Rotations for every Gym Battle stand below, under *For any circuit*.
- **Folders** (`src/lib/rotation-tree.ts`, `shared/rotation-folders.mjs`): one per Gym Battle with a folder per type in it, and *Any Gym Battle*. Every rotation is in the folder of its type by itself. The gym can make more, and a rotation can be in several. Any member fills them; whoever made one and admins delete it, and its rotations stay.
- **Members' folders**: in the folder of the Gym Battle that is open, *Members* has one per member with the rotations of their attacks in the battle plan, and says in which battles they play them. They are worked out from the plan and stored nowhere, so they follow every change of it (`memberFolders` in `shared/rotation-folders.mjs`), and guests don't see them while the plan is private. An attack planned without a rotation isn't in them.
- **From reports**: attacks members reported that have no saved rotation, or did more than theirs. Before a rotation is doubted, the attack is played again at 5/5 ("Check levels"), then on enemies as weak as the attempts before it can have left them where nobody said what those left ("Check the setup"). A rotation that does no damage under the circuit's rule doesn't count as one.
- **Copy link** gives `?tool=rotations&rotation=<id>`, or `&chain=<id>` for one with several attacks. **Copy as text** writes it the way players do, and the bot's `/rotation` prints the same (`src/lib/rotation-text.ts`).
- **Reported as taking too long** lists what players said in Discord about moves that don't fit the time. The search doesn't use it yet.

## The rotation window

*Timeline* is for reading, *Edit* for changing, *Compare players* for the same steps with each member who has the pairs. A change counts at once in all three, and the header says what it does to the damage. *Compare players* counts everyone with EX and EX role; what their roster lacks of those is red.

- Nothing is saved until **Save**. Unsaved changes stay in the browser (`src/lib/rotation-drafts.ts`).
- Saving never changes a row. It adds a version, and the newest version of a line is shown (`shared/rotation-versions.mjs`). *Save as copy* starts a new line. *Undo last edit* (admins) deletes the newest version.
- *Find a rotation* searches for an order and grids for the team, for 1 to 3 tickets (`src/lib/rotation-finder.ts`). How the search works: `../BattlePlanner/docs/ROTATION-SEARCH.md`.
- Steps a member's build can't do are named. Everyone plays a rotation with its own grid and lucky skill, cut to their move level, also with another build saved; that build only says their levels and gear. The planner and the clear table count the same way (`withRotationGrid` in `src/lib/battle-builds.ts`). Who wants another grid edits the rotation's.

**Rows of the timeline.** A row is what fits between two enemy attacks. Where the enemies attack is our own rule (`src/lib/rotation-rows.ts`): at most four actions in a row, a sync move starts a new one, and when all enemies flinch their next attack is lost and the row goes on. *Edit rows* moves the breaks by hand.

**Weather, terrain and zone** show how long they last in all, such as "2m 30s": 50 seconds plus extensions when first set, 30 more each time they are set again. That is the time supplied, not the time left, as there is no clock.

**Enemy health** (`src/lib/enemy-health.ts`). Every hit rolls on its own, and the whole spread is carried through. An enemy that is down leaves the field: attacks aimed at it go to the next one standing. When the rolls decide, *Edit* asks whether to go on as if it fell, and the step says so. Whether the stage falls doesn't hang on that choice: the attacks are also played with everyone counted as up until they surely fell, and the better of the two counts (`outcomeOf` in `src/lib/attack-chain.ts`), as in *Gear needed* and the clear table.

**Chance effects** only happen when the step says so. Such a step shows its odds.

**Weather that only ends the boss's own** can be marked *Wears off*; then no damage counts on it.

## Enemies prepared by an earlier attack

A rotation can state what it needs beforehand in `reference.gvgplanner.enemySetup`: `defenseRank` and `specialDefenseRank` (−6 to 0), `rebuffRanks` (1 to 3, of the leader's weakness), `otherRebuffs`, and `conditions` (names in `ENEMY_CONDITIONS`, `src/lib/battle-engine-bridge.ts`). The list shows its damage with and without it and ranks it by whichever is more per ticket, with one ticket added for the setup run. Under 75% of the damage on fresh enemies, it says that it needs one. `suggestSetupTeams` (`src/lib/setup-effects.ts`) names a setup team of the gym that fits.

## Several attacks in a row

A 1-2 (one ticket, then two) is one entry of the list and opens in the same window with all its attacks. Each starts from what the ones before it leave: HP, Def and Sp. Def, rebuffs, conditions and Move Breaks (`src/lib/play-chain.ts`).

- Each attack is a saved rotation and can be used elsewhere. One made inside such a rotation is only a part of it until *Also listed on its own* is on. Changing an attack that is used elsewhere asks whether the change counts everywhere.
- In the battle plan the same calculation runs over a battle's attempts, with the chosen players' own levels and gear. Reports replace what was planned (`src/lib/chain-reality.ts`).
- A Move Break ends after two moves of its enemy, also when the second one comes in the next attack. The enemies move one at a time (center, right, center, left), each time every pair has had a move; a flinched one loses its move and lets two others go first (`turn-order.ts` in BattlePlanner; rows placed by hand don't change it). For each enemy that has a Break, *Break on center* (or a side) can be set to *Stays until I end it*: the × on the enemy's Break ends it after the last step, and the step can be moved. Between the steps the editor names the enemy that moves. If it was different in the battle, choose there who attacked or used a trainer move, or that no enemy moved (`src/lib/enemy-moves.ts`): Breaks follow it, and the order goes on from that enemy. It is saved by the number of the enemies' turn. An attack can also say that all its Breaks ran out. The rotation finder assumes that Breaks stay up, so what it found can do less in the window.
- *Gear needed* works out how much gear the attacks need before the stage falls (`src/lib/chain-gear.ts`).

## Clear table

For each circuit of a leader, the cheapest ways to clear it with the saved rotations (`src/lib/clear-table.ts`), for everyone at one level, for each member or for one. A way counts as a clear from 90% on. It also lists ways with one ticket fewer that more gear would make enough.

It only knows saved rotations and searches quickly, so a cheaper way can be missed. It doesn't check that the team survives. Against No. 5's real clears its tickets were almost everywhere at or above the real ones.

## In the database

| Table | |
| --- | --- |
| `gym_battle_simulations` | One row per version of a rotation. `reference.gvgplanner` holds steps, builds, gear, rows, `line` and `enemySetup`. |
| `gym_attack_chains` | Rotations with several attacks |
| `gym_rotation_folders`, `gym_rotation_folder_entries` | Folders. Entries are a rotation's line or `chain:<id>`. |
| `gym_rotation_time_reports`, `gym_report_reviews` | What players said about time; reviewed reports |

A row without a Gym Battle and leader is for every Gym Battle: `reference.gvgplanner.shared` says for which leaders (`any` or a weakness type), its attack type, its note, and which chain and run it is. Such rows keep only steps and builds (`data_version` "steps only"), so they are played again with today's engine.

To save rotations without the site, use [SAVE-ROTATIONS.md](SAVE-ROTATIONS.md), never hand-written rows. Rotations somebody made by hand aren't changed without asking them.

Tests: `npm.cmd run test:rotations`, `npm.cmd run test:reported-rotations`.

# Rotations

A rotation is a move order for a team, with its own copy of each pair's sync grid and lucky skill. The site plays it with BattlePlanner's engine and shows what it does. *Builds & Damage › Rotations* lists all of them.

Figures are averages over the damage rolls. One hit does at most 9,999,999 to each enemy. The engine has no clock: it only spends move gauge. Enemy turns only make Move Breaks run out.

## The list

- Best damage per ticket first. Each is played on the circuit it was saved on, with every pair at full investment: 5/5 EX, EX role, superawakening 5, and the rotation's own grids. A variant is played at its own levels.
- **Made for** keeps those meant for one circuit: saved on it, or in a folder for circuits that include it (`src/lib/rotation-circuits.ts`). Rotations for every Gym Battle stand below, under *For any circuit*.
- **Folders** (`src/lib/rotation-tree.ts`, `shared/rotation-folders.mjs`): one per Gym Battle with a folder per type in it, and *Any Gym Battle*. Every rotation is in the folder of its type by itself. The gym can make more, and a rotation can be in several. Any member fills them; whoever made one and admins delete it, and its rotations stay.
- **Members' folders**: in the folder of the Gym Battle that is open, *Members* has one per member with the rotations of their attacks in the battle plan, and says in which battles they play them. They are worked out from the plan and stored nowhere, so they follow every change of it (`memberFolders` in `shared/rotation-folders.mjs`), and guests don't see them while the plan is private. An attack planned without a rotation isn't in them.
- **From reports**: attacks members reported that have no saved rotation, or did more than theirs. Before a rotation is doubted, the attack is played again at 5/5 ("Check levels"), then on enemies as weak as the attempts before it can have left them where nobody said what those left ("Check the setup"). A rotation that does no damage under the circuit's rule doesn't count as one.
- **Copy link** gives `?tool=rotations&rotation=<id>`, or `&chain=<id>` for one with several attacks. In Discord, `/rotation link:` turns it into pictures of the timeline and the sync grids ([bot commands](../bot/COMMANDS.md#rotations)). **Copy as text** writes it the way players do, and the bot's `/rotation` prints the same (`src/lib/rotation-text.ts`).
- **Reported as taking too long** lists what players said in Discord about moves that don't fit the time. The search doesn't use it yet.

## The rotation window

*Timeline* is for reading, *Edit* for changing, *Compare rotations* for what it is worth next to [the others](#compare-rotations), *Compare players* for the same steps with each member who has the pairs. A change counts at once in all three, and the header says what it does to the damage. *Compare players* counts everyone with EX and EX role; what their roster lacks of those is red.

- Nothing is saved until **Save**. Unsaved changes stay in the browser (`src/lib/rotation-drafts.ts`).
- Saving never changes a row. It adds a version, and the newest version of a line is shown (`shared/rotation-versions.mjs`). *Save as copy* starts a new line. *Undo last edit* (admins) deletes the newest version.
- *Find a rotation* searches for an order and grids for the team, for 1 to 3 tickets (`src/lib/rotation-finder.ts`). How the search works: `../BattlePlanner/docs/ROTATION-SEARCH.md`.
- Steps a member's build can't do are named. Everyone plays a rotation with its own grid and lucky skill, cut to their move level, also with another build saved; that build only says their levels and gear. The planner and the clear table count the same way (`withRotationGrid` in `src/lib/battle-builds.ts`). Who wants another grid edits the rotation's.

**Rows of the timeline.** A row is what fits between two enemy attacks. Where the enemies attack is our own rule (`src/lib/rotation-rows.ts`): at most four actions in a row, a sync move starts a new one, and when all enemies flinch, or only the one whose attack is due, that attack is lost and the row goes on. If a passive did it (Staggering), a sync move can come right away and the pair that caused the flinch goes again too. Otherwise that pair waits, and so does a sync move, unless the countdown was at 0 before the move that flinched. *Edit rows* moves the breaks by hand.

**Max moves.** A pair has one per battle, whichever of its max moves it is. On a phone it stands under the sync move, in the editor before it. What counts for its damage is BattlePlanner's rule (`../BattlePlanner/docs/DAMAGE-COVERAGE.md`): not Moves ↑ Next, circles, gear or passives that only name moves. In the rows it is an ordinary action. The finder uses them too; rotations found before January 2027 never have one.

**MP trick**: a move that lost its last MP to its own pair's passive after another pair's sync move can still be used without costing MP, as if it was queued behind the sync. While that is possible, *Edit* shows half a use more in yellow: 0.5, or 1.5 when a passive restored one at 0 MP. A third pair's move can go in between, another move of its own pair ends it. The timeline and the copied text mark the step. The rules are the engine's, in BattlePlanner's guide to confirmed rules.

**Weather, terrain and zone** show how long they last in all, such as "2m 30s": 50 seconds plus extensions when first set, 30 more each time they are set again. That is the time supplied, not the time left, as there is no clock.

**Enemy health** (`src/lib/enemy-health.ts`). Every hit rolls on its own, and the whole spread is carried through. An enemy that is down leaves the field: attacks aimed at it go to the next one standing. When the rolls decide, *Edit* asks whether to go on as if it fell, and the step says so. Whether the stage falls doesn't hang on that choice: the attacks are also played with everyone counted as up until they surely fell, and the better of the two counts (`outcomeOf` in `src/lib/attack-chain.ts`), as in *Gear needed* and the clear table.

**Chance effects** only happen when the step says so. Such a step shows its odds.

**Weather that only ends the boss's own** can be marked *Wears off*; then no damage counts on it.

## Variants

The list answers two questions, each in one place. *What can this team do?* A team of three has one entry per leader, with all its single attacks. *How is this battle cleared?* A leader has one entry with every full clear (a saved run of attacks, also one that takes a single attack), whichever teams it takes. A clear only points to its rotations. Both open to an overview by circuit and investment; the column is the lowest level of the pairs. A team also names the full clears it has an attack in. One that nothing else belongs to is a row of its own.

- Entries group by themselves (`teamItems`, `teamGroups`). **List this one apart** takes one out, **Put back with the others** undoes that, and **Add a saved one…** brings one here that is listed apart. Only that is stored, as `variant_of`: a rotation it was put with, or `apart:` and its own id. So neither ever changes a rotation.
- **A folder** has the variants that were filed in it, and a member's folder those they play. *Other variants* under them shows the rest of the entry, with the folder's marked. The filters work the same way.
- **+** in the overview opens the nearest variant with the form for that level. **+ Variant** takes the moves that are open to other levels and cuts each grid to what its level allows. Moves that don't work there stay in the plan, and the Timeline names them, so they can be changed. EX and EX role are taken as given for everyone.
- A full clear gets a variant as a whole. Each attack has moves of its own there, so a 1-2 can become a 1-3 or 1-2-2 and shows whether the stage still falls.
- **An open rotation** has chips for the variants of its circuit, and *All* for the overview.
- **Compare players** lists whom their levels keep under 90% of the damage or from a step, by depth of investment: together with whoever has the same lowest level, at levels all of them have (`depthsBelow`). From there a variant for that depth is made, or an existing one opened.
- Every variant is a saved rotation (or chain) of its own, and deleting one leaves the others. The bot lists each on its own.
- A build says the level it is for with `at` (1 to 10) in `reference.gvgplanner.builds`. One without it that was made for less than 5/5 is played at that level (`withMadeLevels`), and at full investment otherwise. The planner and the clear table use the levels of their own settings or of the player.

Code: `src/lib/rotation-variants.ts`, `src/RotationVariants.tsx`.

## Compare rotations
A tab of an open single attack, also of a new one that isn't saved. Timeline and Edit have it in one line that follows every edit; on a phone the editor's menu leads to it.

- **Linked full clears**: those that play this rotation, of any investment, now and with the open edit. Saving changes them all, in every place they use it. Attacks that were changed only inside a full clear don't follow.
- **In full clears**: each clear of this leader, on every circuit, made for the same investment and with an attack by the same three pairs. It is replayed with the open attack in that place, with its tickets. Where the team attacks more than once, it takes the place where that works best. Attacks that aren't needed any more drop out.
- A better attack often saves its ticket elsewhere, so each clear is also tried with one *other* attack swapped for a saved one of its team with fewer tickets: a 1-3 becomes a 1-2. That counts only when the swap alone does less.
- Clears it improves come first, the others are folded. **Open with this one** starts a new rotation with several attacks from it. The saved clear stays as it is.
- **Damage per ticket** among the attacks for the same leader, circuit and investment (lowest move level), on fresh enemies with full HP. The team's other rotations count too when they were made for another circuit.

A guest compares with what the database lets them read, the same as in the list ([ACCESS.md](ACCESS.md)).

Code: `src/lib/rotation-rivals.ts`, `src/RotationRivals.tsx`.

## Enemies prepared by an earlier attack

A rotation can state what it needs beforehand in `reference.gvgplanner.enemySetup`: `defenseRank` and `specialDefenseRank` (−6 to 0), `rebuffRanks` (1 to 3, of the leader's weakness), `otherRebuffs`, and `conditions` (names in `ENEMY_CONDITIONS`, `src/lib/battle-engine-bridge.ts`). The list shows its damage with and without it and ranks it by whichever is more per ticket, with one ticket added for the setup run. Under 75% of the damage on fresh enemies, it says that it needs one. `suggestSetupTeams` (`src/lib/setup-effects.ts`) names a setup team of the gym that fits.

## Several attacks in a row

A 1-2 (one ticket, then two) is one entry of the list and opens in the same window with all its attacks. Each starts from what the ones before it leave: HP, Def and Sp. Def, rebuffs, conditions and Move Breaks (`src/lib/play-chain.ts`).

- Each attack is a saved rotation and can be used elsewhere. One made inside such a rotation is only a part of it until *Also listed on its own* is on. Changing an attack that is used elsewhere asks whether the change counts everywhere.
- In the battle plan the same calculation runs over a battle's attempts, with the chosen players' own levels and gear. Reports replace what was planned (`src/lib/chain-reality.ts`).
- A Move Break ends after two moves of its enemy, also when the second one comes in the next attack. The enemies move one at a time (center, right, center, left), each time every pair has had a move; a flinched one loses its move and lets two others go first (`turn-order.ts` in BattlePlanner; rows placed by hand don't change it). For each enemy that has a Break, *Break on center* (or a side) can be set to *Stays until I end it*: the × on the enemy's Break ends it after the last step, and the step can be moved. Between the steps the editor names the enemy that moves. If it was different in the battle, choose there who attacked or used a trainer move, or that no enemy moved (`src/lib/enemy-moves.ts`): Breaks follow it, and the order goes on from that enemy. It is saved by the number of the enemies' turn. An attack can also say that all its Breaks ran out. The rotation finder assumes that Breaks stay up, so what it found can do less in the window.
- *Gear needed* works out how much gear the attacks need before the stage falls (`src/lib/chain-gear.ts`).

## Damage Challenge

*Builds & Damage > Damage Challenge* has the rotations for that mode: always as long as 2 tickets (180 seconds), no setup, no cheer and no sync buffs at the start. They are listed by type, the most damage first (`src/DamageChallenge.tsx`, `src/lib/damage-challenge.ts`).

- **Kept apart.** The Rotations list, *Compare rotations*, the clear table, the planner and the bot never see them. A Gym Battle's rotation doesn't show in the Damage Challenge either.
- **The other mode.** An attack's *Timeline* says what the same moves, builds and gear do in the other mode (`src/OtherMode.tsx`): in a Gym Battle on a circuit, with 2 more sync buffs, and with a setup run if picked. Damage there stops at each enemy's HP.
- **Make a version** for the other mode starts a new rotation with the same moves. It remembers what it was made from (`recipe.from`), and each links to the other.
- **The enemies** are those of the Grass stage of August 2026: 83 in every stat, Trained Body 5 and Trained Mind 5, no damage from attacks that aren't supereffective. Other types are assumed to be the same.

## Clear table

For each circuit of a leader, the cheapest ways to clear it with the saved rotations (`src/lib/clear-table.ts`), for everyone at one level, for each member or for one. A way counts as a clear from 90% on. It also lists ways with one ticket fewer that more gear would make enough.

Rebuffs, stat drops and conditions stay on the enemies for the next attack. Next to the orders that did the most damage it goes on with a few that did less but leave more type rebuff (`goingOn`), so an attack that only prepares for pairs without their own rebuff isn't dropped. The planner looks for ways the same way.

It only knows saved rotations and searches quickly, so a cheaper way can be missed. It doesn't check that the team survives. Against No. 5's real clears its tickets were almost everywhere at or above the real ones.

## Attack paths

One circuit as a tree of attacks: what every saved attack of a leader does after those picked so far, by tickets and HP left. Picking one goes a step deeper, and going back marks the one that was picked there.

- It is the same calculation as in a rotation with several attacks. Each attack is played at the level it was made for, with its own or the gym's default gear. *Investment* only says which attacks are offered next.
- Under each: what it adds to the enemies (stat drops, rebuff, conditions, Breaks as the center has them), and how much more it does to the center than as the first attack. So an opener can be picked for what it leaves: *Best first by* also sorts by the rebuff it adds and by that gain.
- Changing the circuit keeps the path, so one path can be looked at on several.
- **Open as a rotation** starts a new rotation with the attacks of the path, to change or save. **Try a new attack next** does the same with an empty attack at the end, for a team or moves that aren't saved yet.
- Only the next step is worked out, a few seconds for each. The cheapest way to clear a circuit is in the clear table.

Code: `src/lib/attack-paths.ts`, `src/AttackPaths.tsx`.

## In the database

| Table | |
| --- | --- |
| `gym_battle_simulations` | One row per version of a rotation. `reference.gvgplanner` holds steps, builds, gear, rows, `line` and `enemySetup`. |
| `gym_attack_chains` | Rotations with several attacks |
| `gym_rotation_folders`, `gym_rotation_folder_entries` | Folders. Entries are a rotation's line or `chain:<id>`. |
| `gym_rotation_variants` | Where rotations were put by hand, named as in folders: with another one, or `apart:`. |
| `gym_rotation_time_reports`, `gym_report_reviews` | What players said about time; reviewed reports |

A row without a Gym Battle and leader is for every Gym Battle: `reference.gvgplanner.shared` says for which leaders (`any` or a weakness type), its attack type, its note, and which chain and run it is. With `mode: "dc"` in it the row is for the Damage Challenge, under its type. Such rows keep only steps and builds (`data_version` "steps only"), so they are played again with today's engine.

To save rotations or full clears without the site, use [SAVE-ROTATIONS.md](SAVE-ROTATIONS.md), never hand-written rows. Rotations somebody made by hand aren't changed without asking them.

Tests: `npm.cmd run test:rotations`, `npm.cmd run test:reported-rotations`.

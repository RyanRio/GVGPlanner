# GVGPlanner

Collaborative planning tool for Pokemon Masters EX Pasio Gym Battles.

## Initial scope
- Collect roster submissions from gym members.
- Normalize submitted sync pairs against SyncPairsTracker metadata.
- Show overlap across the gym.
- Highlight unique ownership, especially premium sync pairs such as Master Fairs and Poke Fairs.
- Help assign members to high-value gym battles based on roster scarcity and matchup fit.

## Recommended architecture
- Frontend: static web app
- Backend: hosted database/auth service for shared roster data
- Portfolio site: add a link from `RyanRio.github.io`, but keep the app itself separate

## Local development
1. Install Docker Desktop.
2. Install the Supabase CLI.
3. Copy `.env.example` to `.env.local`.
4. Run `npm run seed:catalog` to regenerate the SQL catalog seed from BattlePlanner's pair data and SyncPairsTracker (needs `git submodule update --init vendor/battleplanner`).
5. Start local Supabase with `npx supabase start`.
6. Reset the local database with `npx supabase db reset --local --yes`.
7. Seed the shared auth users and gym membership with `npm run seed:auth-local`.
8. Start the frontend with `npm run dev`.

The local frontend expects the Supabase API URL and publishable key in `.env.local`.

## Import Gym Battle datamines

### Battle planning and ticket usage

The main development app now opens **Battle Plan**, with **Players & Tickets** and **Battle Progress** beside it. Apply local migrations with `npx supabase migration up --local` before opening these views. Admins edit; the shared member login has read access.

Select a leader/circuit to build an ordered rotation of setup and attack attempts. Each attempt has a player, 1–3 tickets, an optional earliest day, a three-pair team, and instructions. Repeat players or reuse teams freely. Drag or use Earlier/Later to reorder unreported attempts. Copy a rotation and paste it into another battle, save it as a leader/rule preset, or set a setup player across a circuit range. Bulk operations have a preview, preserve manual overrides by default, and always skip reported cells. **Undo** restores previous unsaved drafts; **Save plan** persists them. Drafts stay open when changing app tabs. Stale saves are rejected and keep the local draft for review.

From the battle after No. 5, players receive all 30 tickets when the event starts; No. 5 and earlier gave 12 on day 1 and 3 on days 2–7. Each challenge follows the rule for its start date unless *Event settings → Tickets arrive* says otherwise (`shared/ticket-rules.mjs`). Attempt days are automatic: each open attempt lands on the first day the player has the tickets for it, is available, and is under the daily limit, in circuit order (a day set by hand is a floor). The limit is *Attacks per player per day* in Event settings: 4 by default when all tickets arrive at once, none under daily tickets. It counts setup runs and runs already reported that day. Players who can do more or less get their own limit in Players & Tickets. A circuit is scheduled only after every leader's earlier planned circuits, since circuits open gym-wide; battles with nothing planned don't hold up other leaders. The guest view uses the date's rule and default limit, not saved overrides. Budgets separate actual spending and scheduled pending work, with warnings for event-wide shortfalls. Event days start every 24 hours from the first reset in Event settings (or the datamine's Battle start; see *Event start* below). Pair ownership warnings do not prevent planning; imported rosters may need updating.

Use **Report attempt** after saving the plan, or **Record unplanned attempt** for unexpected work. In-progress/completed reports count actual tickets; skipped/void reports count zero. Actuals replace planned commitments. A clear releases unused pending commitments in that leader/circuit. Record unknown HP as blank and defeated units as zero. Reports are revisioned and audited; reported planned steps cannot be edited/reordered/deleted until their report is voided. Shared views refresh every 30 seconds while no draft/report is open.

**Export plan .xlsx** exports the current workspace (including draft changes); `npm run export:ticket-plan-local` exports the saved current challenge plan instead of the old blank template. Both include rotations, reports, and seven-day player budgets.

Design/work notes: [battle-planner-implementation.md](docs/battle-planner-implementation.md). Discord reporting contract: [discord-reporting.md](docs/discord-reporting.md); the Rampardos bot itself is in [bot/](bot/README.md).

Run `npm run test:battle-plan` for planning/accounting/rule/export regressions. Run `scripts/lib/battle-plan.integration.sql` against local Supabase for permissions, optimistic concurrency, report idempotency/corrections, history preservation, datamine reimports, and current-challenge switching; its fixtures roll back.

### Pair Catalog (single source of relevant pairs)

The admin **Pair Catalog** tab lists every relevant pair by section:

- **Type sections** (all 18 types): attackers (Physical, Special, Physical + Special), Support, and **Rebuff** pairs for leaders weak to that type. A pair's section is independent of its native type.
- **Generalist sections**, offered for every leader: **Physical break**, **Special break**, **Support & debuff**, **Off-type** (attackers for C1–6, with a damage kind) and **Cheer**.

Challenges no longer take hand-picked pairs. The database derives each leader's important pairs (its weakness type's attackers and support), its rebuff list (that type's Rebuff entries) and each challenge's setup lists (the generalist sections) whenever the catalog or a challenge changes. Those tables stay filled for the workbook export and BattlePlanner's GVG selection. Team pickers read the catalog directly.

Apply `npx supabase migration up --local` for `20261130040000_pair_catalog.sql`. It widens the catalog sections, moves existing challenge setup picks into the generalist sections and per-leader rebuff picks into their type as Rebuff entries (attacker categories are never downgraded), then re-derives every challenge. Old manual picks are replaced by catalog-derived lists. Integration check: `scripts/lib/live-catalog.integration.sql` (rolled back).

**Challenge Admin** now covers names, weaknesses, boss types, battle effects, rules and notes, with a per-leader count of catalog attackers/support/rebuff, plus **Export .xlsx**. The old **Gym Challenge** tab and the Roster's recommended-members view were removed (their saved data is untouched); **Roster** keeps imports and members.

### Keep Excel and browser rosters in sync

Excel exporters read `member_current_roster` in Supabase. The static roster browser reads JSON files in `mastersofdiscord` directly, so rebuilding the browser does not refresh database ownership. When new pairs or roster files arrive, refresh the catalog **before** importing rosters:

```sh
npm run sync:catalog-local
npm run sync:catalog-remote -- <project-ref>
npm run import:rosters -- --project-ref <project-ref>          # preview
npm run import:rosters -- --project-ref <project-ref> --apply  # write local + hosted
npm run export:challenge-move-levels-local
npm run browser:data
```

The roster importer defaults to the same `mastersofdiscord` folder as the browser; pass another directory as a positional argument if needed. Catalog updates alone do not recover pairs previously recorded as unmatched. Reimporting preserves import history and refreshes ownership without altering challenge pair selections.

**Where pair data comes from.** Brybry's copy of the game data is the source, through BattlePlanner's `pair-catalog.json` in `vendor/battleplanner`: which pairs exist, their type, role, EX role, rarity, Superawakening, themes and release dates. SyncPairsTracker keeps the pair ids and supplies names, icons and tags. A pair it does not list yet is added under the id its numbering gives (`trainer number|Pokédex number`, plus `|2` when that trainer already has a pair with the same Pokémon), without icons or tags. If the tracker later uses another id, the catalog scripts stop before writing anything. Rosters can only contain a pair once the tracker has it.

When a game version adds pairs:

```sh
npm run battleplanner:update -- --fetch          # preview; --apply commits and pins the new battle data
npm run datamine:sync -- --latest
npm run check:new-pairs                          # compares moves, passives and stats with the absolutelypm datamine
npm run sync:catalog-local
```

To update a hosted catalog, set `SUPABASE_ACCESS_TOKEN` in your shell to a [Supabase personal access token](https://supabase.com/docs/guides/platform/personal-access-tokens) scoped to the target project with **Database → Read and write** access. Then run:

```sh
npm run sync:catalog-remote -- <project-ref>
```

This regenerates the SQL from the pinned BattlePlanner data and the checked-out SyncPairsTracker, and upserts `sync_pairs` in the specified project. If you omit `<project-ref>`, it uses `SUPABASE_PROJECT_REF`; `import:rosters` reads the same variable. The local sync command targets the Docker database.

In Challenge Admin, each leader has separate **Physical damage**, **Special damage**, and **Sub DPS** important-pair inputs. Sub DPS is for pairs providing important effects such as EX zones without being the main damage dealer. Adding a pair to Sub DPS moves it out of the primary damage lists; adding it back to a damage list reclassifies it. Add a mixed attacker to both damage lists; ownership and recommendation scoring still count it once. Existing selections appear as **Unclassified** with buttons to classify them. Categories are saved per leader, displayed in the planner and standard challenge workbook, and preserved by datamine reimports. Setup-pair inputs are unchanged. Recommendations remain overall leader coverage; categories do not automatically filter recommendations by the selected round.

For an existing database, apply `npx supabase migration up --local` before using these inputs (migrations `20260930020000_important_pair_damage_categories.sql` and `20260930030000_sub_dps_important_pairs.sql`). Category tests run with `npx tsx --test scripts/lib/important-pairs.test.ts`; `scripts/lib/important-pairs.integration.sql` verifies database saves and rollback against local Supabase in a rolled-back transaction.

The `vendor/pokemas-datamine` submodule pins [absolutelypm's game datamines](https://github.com/absolutelypm/pokemas-datamine).
Use the helper instead of a recursive checkout on Windows: upstream has filenames containing colons and pipes. The helper configures a sparse checkout containing only Gym Battle text files.

```sh
npm run datamine:sync
# Explicitly fetch a newer upstream revision when needed:
npm run datamine:sync -- --latest
npx supabase migration up --local
npm run import:gvg-local
npm run import:gvg-local -- --apply
```

The default source is the newest Gym Battle file in the pinned datamine commit. Override it with `--source "2.74/…txt"`. Commit the updated submodule pointer with any reviewed source update. Imports read the pinned Git blob, so working-tree edits cannot silently change source provenance.

Without `--apply`, this only writes `exports/gvg-datamine-preview.json`; no credentials or database connection are needed. `--output` changes that path. Applying uses the existing `.env.seed.local` / `.env.local` settings and requires `SUPABASE_SERVICE_ROLE_KEY`. Supply `--gym-id UUID` when multiple gyms exist. `apply:gvg-meta-local` now invokes this same importer rather than overwriting the current challenge with hard-coded Johto metadata.

Imports create a separate, initially inactive challenge. Select it as current in the app when ready. Reimporting the same source path for the same gym updates it in one database transaction, retaining leader IDs, curated notes, pair selections, and assignments. The previous current challenge is preserved.

The planner's eight leaders, three battle effects, rotating modifier labels, and 30 round-stat rows are populated. The source's final “and onward” tier supplies stats/points for rounds 15–30; cumulative points count all eight leaders. The `gym_challenges.datamine` JSON also retains all 15 source tiers, per-leader rules, separate center/side passives and adjustments, ticket effects, schedule strings, original text (including rewards), source URL, commit, and SHA-256. Schedule strings retain the source's day/month/year notation without assuming a timezone.

The legacy Gym Challenge view still displays its existing global modifier cycle; Battle Plan uses the imported per-tier rules. Detailed per-tier restrictions, schedules, ticket effects, and rewards are stored in the database and preview, but do not yet have dedicated UI. For No. 4, super-effective-only restrictions start at Extra Battle 4; the imported notes flag this.

Validation rejects incomplete files and stats that the current shared-round schema cannot represent. Run `npm run test:gvg-datamine` after initializing the submodule. The database RPC is executable only by the service role; frontend users retain their existing gym-scoped read access.

## Pasio Gym Battle No. 5 import (attach to the preparation draft)

The No. 5 datamine is `2.75/🥊 Pasio Gym Battle No. 5 (Details).txt`. Its Kanto leader order (Brock, Misty, Lt. Surge, Erika, Koga, Sabrina, Blaine, Blue) matches the preparation draft's weakness slots (Fighting, Electric, Ground, Fire, Psychic, Ghost, Rock, Bug), so it is attached to that draft instead of creating a duplicate challenge:

```powershell
npm.cmd run datamine:sync -- --latest
npm.cmd run test:gvg-datamine            # the No. 5 test runs once the file is present
npx supabase migration up --local
npm.cmd run import:gvg-local              # preview -> exports/gvg-datamine-preview.json
npm.cmd run import:gvg-local -- --apply --into auto
```

`--into auto` picks the single same-named challenge without a datamine; pass `--into <challenge UUID>` otherwise. `adopt_gvg_datamine` (service role only) aborts on any weakness mismatch, keeps leader IDs, allocations, rotations, reports and notes, removes the `[Preparation draft]` marker so rules show on the board, then runs the normal importer. Later reimports use the regular path. Integration check: `scripts/lib/gvg-datamine-adopt.integration.sql` (rolled back; needs No. 4 imported as a fixture).

## Pasio Gym Battle No. 6 (draft from the in-game notice)

The 2.76 notice gives the eight weakness types, the dates and the Extra Battle rules, but not the leaders, HP or which battle gets which rule. `scripts/data/no6-draft.json` holds what it says; the draft names leaders by weakness ("Ice-Weak"), takes HP and stats from No. 4 as an assumption (`statsFrom`; No. 5 raised HP by 25% from circuit 7 together with its supereffective bonus), applies the supereffective-only rule from the circuit in `superEffectiveFrom`, and leaves the other rules pending. No. 5's +50% supereffective power is assumed to be gone; to add it back, set `superEffectiveBonusFrom` to its first circuit:

```powershell
npm.cmd run agent -- challenge-draft scripts/data/no6-draft.json --remote           # preview
npm.cmd run agent -- challenge-draft scripts/data/no6-draft.json --remote --apply   # save (does not change the current challenge)
```

When the No. 6 datamine file appears, attach it with the No. 5 steps above. The notice's type order is not the leader order, and plans are stored by slot, so the importer renumbers the datamine's leaders to the draft's slots by weakness type. Each leader keeps its own rules, stats and passives; the slot numbers then differ from the in-game order.

## Live board, discussion, damage log and Discord posts

Apply `npx supabase migration up --local` (migration `20261130020000_live_collaboration.sql`).

- **Live board.** Plan saves, reports and messages broadcast on a private realtime topic per challenge (`gvg:<challenge id>`); open boards refresh within a second. If you have an unsaved draft, a notice tells you someone else saved instead of overwriting your work. The header shows who else is here (initials; clay = editing) and board cells show who is looking at them. Polling every 30 s remains as the fallback when realtime is offline. Realtime access is limited to gym members by `realtime.messages` policies.
- **Discussion.** Every battle (leader × circuit) has a thread under *Selected battle*; cells show a 💬 count. Any gym member can post; authors or admins can remove (soft delete, kept for audit). Because members may share one login, the "Posting as" name is self-declared and remembered per browser.
- **Damage Log** tab. Damage per attempt is derived from reported remaining HP (circuit start HP → each report, a clear counts as zero), in rotation order. Unknown HP is excluded from rates rather than guessed. Shows damage per ticket by player (with best team), open battles with HP bars and an estimate of tickets still needed, and a filterable log. The selected battle also shows the estimate.
- **Rotation window** (Builds & Damage › Rotations). A rotation opens in a window over the list, with *Timeline* for reading it, *Edit* for changing it and *Compare players*, all on the same rotation. *New rotation* starts one from a saved team, with every pair at full investment and a gym build; nobody's roster is involved. *Edit* has the moves, the team's gear, and each pair's lucky skill and grid next to the steps. A change counts at once in all three, the header says what it does to the damage, and *Undo* takes it back. *Edit this move* in the Timeline and *Show in Timeline* on a step lead to the same move in the other view. Nothing is saved until *Save*: unsaved changes are kept in the browser (`src/lib/rotation-drafts.ts`), so closing the window or the page doesn't lose them, and the list marks the rotation. Picking another circuit only looks at the rotation there, unless *Make it one for C…* is pressed or a change is saved there; steps it doesn't need stay in the rotation. *Add an attack after it* makes a rotation with several attacks of it (below), *Used in the battle plan* names the battles that play it, and *Next attack* is only there for older rotations that hold several attacks themselves. Every move shows the damage it would do next, and one press adds it. A step can be opened to say which chance effects happened, add a note, move it or remove it; the rotation is then played again. The engine only spends move gauge, it has no clock, so a move that costs more than is left waits for it. **Save** stores a new version for the gym; *Save as copy* leaves the opened one alone. **Compare players** plays the same steps with every member who has the three pairs, with their own levels, builds and gear, or with the rotation's builds at their levels. Without an own build the gym's default is used, cut to what the member's move level can turn on. Steps a build can't do are named, and "Try another investment or build" adds a what-if row. Figures are averages, capped at each enemy's HP. Logic: `src/lib/rotation-work.ts`, `src/lib/rotation-replay.ts` and `src/lib/rotation-compare.ts` (`npm.cmd run test:rotations`).
- **Several attacks in a row** (a rotation with more than one attack, and every battle of the plan). What is played one after the other on a battle is its attempts. Each attempt can say how it is played (`play`, `src/lib/attempt-play.ts`): with a saved rotation (its line, so an improved rotation counts everywhere), with moves or builds changed for this battle only, or without moves, only by what it leaves (Def, Sp. Def, rebuff, conditions, Move Breaks and damage; `src/lib/chain-ends.ts`). A Special or Physical Break stays for the next attack; an attack can say that it has run out when it ends ("at the end" in the rotation window, `src/lib/move-breaks.ts`), because the engine has no enemy turns. `src/lib/play-chain.ts` plays them in order on that circuit's HP and rules, each on what the one before left, in a worker: damage and HP left per attempt, whether the stage falls, and the gear it needs. What a rotation assumes an earlier setup run left doesn't count here, because the attempts before really leave it or don't. The chosen players count with their own levels, builds and gear, or everyone at full investment. An attempt with only a team and tickets counts with that team's recorded damage or estimate, as in the clear check, and with nothing when there is none. Reports replace what was planned (`src/lib/chain-reality.ts`), unplanned ones too: the rest goes on from the reported HP. A report has no stat drops or rebuffs, so those are taken from the attempt's plan when that team was reported and stay through unplanned attacks after it; what an unplanned attack added can be filled in on the next attempt (`play.before`). The board shows it per battle, and names the battles that cleared with a rotation as it was picked and don't with its newest version. A 1-2 is one entry of the Rotations list (`gym_attack_chains`, `chain:<id>` in rotation folders, `src/ChainRow.tsx`), worked out on its own circuit at full investment. It opens in the rotation window with all its attacks (`src/ChainWindow.tsx`): each starts from what those before it leave, so a change to the first one counts in the second right away, and *All attacks* adds, swaps, reorders or describes them and says who plays them. Each attack is a saved rotation, so it can be picked in other rotations and in the battle plan. One made inside a rotation with several attacks is only a part of it (`play.part`): the list doesn't show it on its own until *Also listed on its own* is on, but every picker has it. Saving a changed attack that is used elsewhere too asks whether the change counts everywhere (a new version of that rotation) or only here (`play.own`; `src/lib/rotation-parts.ts`). Deleting one takes along the attacks that are only a part of it and used nowhere else. Members and linked guests save their own, authors and admins change them (`scripts/lib/attack-chains.integration.sql`), and admins can put one in the plan. The shared guest login can build but not save; unsaved changes stay in the browser. **Copy link to all attacks** gives `?tool=rotations&chain=<id>`; links to the former Chains page (`tool=chains`) open the same. The bot's `/rotation` lists them as one rotation with the text of every attack.
- **Rotations tab** (Builds & Damage). Lists every saved rotation of the gym, best damage per ticket first, each played on the circuit it was saved on (*Made for*) with every pair at full investment: 5/5 EX, EX role, superawakening 5, and the gym's builds and gear. The *Made for* filter leaves those meant for one circuit: saved on it, or put in a folder for circuits that include it (`src/lib/rotation-circuits.ts`). Rotations for every Gym Battle, such as the searched ones, are for any circuit whose rule lets them do damage: they stand below under *For any circuit*, with their damage on the circuit they were saved on. What a rotation clears on other circuits is in the *Clear table*. A rotation made at 5/5 keeps its own grids. Each says how many runs a clear takes on average and what it needs beforehand (a cheer, or what an earlier run has to leave on the enemies). A rotation made for prepared enemies stores that in `reference.gvgplanner.enemySetup`: `defenseRank` and `specialDefenseRank` (−6 to 0), `rebuffRanks` (1 to 3, of the leader's weakness), `otherRebuffs` and `conditions` such as `["Badly Poisoned"]` (names: `ENEMY_CONDITIONS` in `src/lib/battle-engine-bridge.ts`). It shows its damage after setup next to the same steps against fresh enemies, and is ranked by whichever is more per ticket: after setup with 1 more ticket for the setup run, or fresh without it. Opened, it starts on whichever does more and can be switched between the two, which changes the timeline and the player comparison too; *Setup run* above the list leaves the setup out everywhere. Below the switch stand what the setup has to leave and the gym's setup team whose pairs' tags fit it best (`suggestSetupTeams` in `src/lib/setup-effects.ts`); under 75% of the damage there, it is said to need a setup run. A chain such as a conga is one entry with its first run and its next runs, counted as their average. **Copy link** in its window gives `?tool=rotations&rotation=<id>`; links to the former Simulator tab (`tool=simulator`) open the list. *Find a rotation* starts from about 9 actions per ticket; the gauge, how long fields last and how many MP refreshes it may count on follow from the number of actions (`limitsOf` in `src/lib/rotation-finder.ts`). **Copy as text** copies the run shown the way players write rotations: a new line for every enemy attack, an empty line before each sync move, attacks by their first word, trainer moves as *TM* (with the move's first word in brackets when the pair has several), and the Special, Physical or Sync Moves Up Next a hit uses in brackets (`src/lib/rotation-text.ts`); the bot's `/rotation` prints the same. For a leader's attack teams without a rotation, *Find a rotation* searches for an order and the three sync grids that suit it (1 to 3 tickets, enemies fresh or weakened by earlier attacks; several searches run side by side and the best one counts) and saves both for the gym; the gym's own builds stay as they are. Team cards on the Teams page list their rotations with the same figure, on the last circuit until another is picked there; off-type attack teams are hidden until *Show off-type teams* is on. Saved rotations carry their steps apart from the battle (`reference.gvgplanner`), so the list doesn't load whole battles; older ones are read in full once. Rows in `gym_battle_simulations` are never changed: saving a rotation again adds a row whose `reference.gvgplanner.line` names the rotation, and the newest row of a line is shown. *Undo last edit* (admins) deletes the newest row. A row without a challenge and leader is for every Gym Battle: `reference.gvgplanner.shared` says which leaders it is for (`any` or a weakness type), the type of its damage, its note, and the chain and run it is. The congas are such rows (`supabase/migrations/20261224070000_shared_rotations.sql`), and editing one keeps it that way, so nothing about a rotation is in the code. **Folders:** every Gym Battle with rotations is a folder (*Gym Battle 6*) with one folder per type in it, and next to them *Any Gym Battle* holds the rotations for every leader (`src/lib/rotation-tree.ts`). They are the same whichever Gym Battle is picked at the top of the page: a rotation saved for a type belongs to the newest Gym Battle with a leader weak to it when it was first saved, and is played in that one; the bot lists the types without that level. *Delete* on a row of the list deletes the whole rotation with its runs and versions (admins, and linked guests their own). Every rotation is in the folder of its type by itself: the type a shared one names, else the leader's weakness if one of its pairs has it, else the type most of its pairs have (`shared/rotation-folders.mjs`). The gym can make more, such as *Off-type, few tickets* for C4 to C6, and a rotation can be in any number of them: open it and switch folders on or off. A folder with circuits only shows those. A leader's own rotation belongs to one Gym Battle. A folder of the gym stands in the Gym Battle its rotations belong to, and apart when they are of several or it is empty. The shared guest login only knows the current Gym Battle. Any member makes, changes and fills folders; whoever made one and admins delete it, and its rotations stay (`gym_rotation_folders`, `scripts/lib/rotation-folders.integration.sql`). The bot's `/rotation` asks for the folder first. **Reported as taking too long** lists what players said there about moves or rotations that don't fit the time (`gym_rotation_time_reports`; admins can delete one); the rotation finder doesn't use it yet. Logic: `src/lib/rotation-list.ts`, `src/lib/max-rotation.ts` (`npm.cmd run test:rotations`).
- **Builds in rotations.** A rotation keeps its own copy of every pair's grid and lucky skill, and of the team's gear when it isn't the team's default (`reference.gvgplanner.builds` and `.gear`), so editing a gym or player build never changes a saved rotation. *Edit* in the rotation's window changes all three, shows the new damage before saving, and saves a new version of the rotation. The Builds tab lists those copies next to the saved builds, each once.
- **Rotation timeline.** A row is what fits between two enemy attacks. The engine calculates the damage, boosts, conditions, fields and the sync countdown (with what Head Start or Adrenaline takes off it), but it has no clock and no enemy turns, so *where* the enemies attack is our rule: at most a quad queue (4 actions) per row, a sync move starts a new row, and when all enemies flinch their next attack is lost and the row goes on. *Edit rows* moves the breaks by hand and saves them with the rotation or as a copy (`rows` in `reference.gvgplanner`). There a dragged move takes the moves between along, so the order stays. *Edit* lists its steps in the same rows: dragging a move there can also change the order (the rotation is then played again), and rows set by hand are saved with it. Moves are dragged by their handle with a mouse or a finger, with the arrow keys on the handle, or with buttons. An action that counts on a chance, such as MP Refresh, says so with its odds. The engine never ends a Break or a flinch by itself: a flinch is shown until the attack it costs, and it can't tell a second flinch apart. Tap an action for everything that was active when it hit and everything after it. Icons come from SyncPairsTracker; the Up Next boosts, circles and damage reduction, which it lacks, are copies from Pomatools in `public/effect-icons`. Logic: `src/lib/rotation-rows.ts`, `src/lib/effect-icons.ts`.
- **Settings** (the gear in the header). Theme and developer mode, kept in the browser (`src/lib/settings.ts`). Developer mode shows assumptions, calculation steps, data versions, battle file import and export, and the notes on how numbers and suggestions are worked out (`src/DevNote.tsx`).
- **Enemy health in rotations.** Beside each row stands what every enemy has left: the average, and as an error bar the least and most over all damage rolls so far. Every hit rolls on its own and the whole spread is carried through the rotation. An enemy that is down leaves the field: moves aimed at it go to the next one standing, moves that hit everyone lose less to their spread, and steps after the last enemy fell are left out. If the rolls decide (between 1% and 99%), *Edit* asks whether to go on as if it fainted or to count on it surviving; the choice is saved with the step, and the rotation shows the chance it relies on. Without a choice, as in other players' runs or older rotations, the likelier way counts. Once every enemy left may be down there is nothing to choose, so the chance is just shown. HP comes from the circuit picked; an enemy without a known HP never goes down by itself and shows the damage dealt. One hit counts at most 9,999,999. Logic: `src/lib/enemy-health.ts`.
- **Clear check.** Each planned battle on the board says whether its rotation is expected to clear: *Likely clears* (at least 15% to spare), *Tight*, *Likely short*, or *Can't tell*. It compares the HP each enemy has left (full HP, or what the latest report left) with the damage of the runs still to come, for the center and each side separately, since a clear needs all three. Damage is the same figure the Teams tab shows: recorded runs first (this challenge, then earlier ones), the manual estimate otherwise. A missing figure, or one that is only a minimum, gives *Can't tell* instead of a shortfall; a setup run without a figure counts as 0. *Rough* marks an answer that leans on fewer than 3 recorded runs of a team, an earlier challenge, or a manual or scaled figure, since one wrong report could change it. Simulated estimates are mentioned but never counted. The selected battle lists the numbers. It is advice only: the day schedule still assumes every planned battle clears. Logic: `src/lib/clear-check.ts` (`npm.cmd run test:clear-check`).
- **Suggest an attack.** Under the selected battle (admins), lists each member's best saved team for what the battle still needs after the attacks already planned. *Likely finishes* means the clear check would then expect a clear; *Helps* means more is needed. The order is useful damage per ticket, where damage past what an enemy still needs doesn't count. Damage is a rough team average, so figures within 25% count as equal and the member with more unplanned tickets goes first; less efficient attacks stay listed because the gym wants every ticket used. Weaker rosters move up on early circuits and stronger ones on late circuits, by up to 25% on the first and last circuit (none in the middle), so strong rosters keep tickets for later; nobody is hidden by it. Roster strength is how ready each member's best saved attack team is for each leader's type, added up and compared by rank (`src/lib/roster-strength.ts`). A team is as ready as its least ready pair. A pair is fully ready at 10/5 for EX Fair and 3/5 for everything else; below 3/5, Master Fair, EX Master Fair, Arc Suit and Poké Fair pairs count in part and other pairs not at all. EX and EX role are assumed, and off-type teams don't count. Ties go to the readiness of the owned Pair Catalog pairs. The member's own recorded runs are shown next to the team figure. Teams with no figure are listed separately with related teams (at least two shared pairs), never guessed. *Add* puts the attack in the unsaved draft. Not considered: setup and cheer teams, availability, simulated damage. Logic: `src/lib/attack-suggestions.ts` (`npm.cmd run test:suggestions`).
- **Use leftover tickets.** In Players & Tickets (admins), lists every member with tickets no plan uses and the best remaining use for them across all leaders. Circuits are worked lowest first, since the next one opens only when every leader is cleared; within a circuit the order is the same as *Suggest an attack*. Suggestions count on each other (nobody is sent to a battle another suggestion already finishes) and are worked out again after each *Add*. Inefficient attacks are suggested when they are a member's only use. Each shows the day it would be played with tickets and availability; members with no available day left get none. Unknown damage is mentioned, never counted. Logic: `src/lib/leftover-tickets.ts` (`npm.cmd run test:leftover`).
- **Discord posts.** *Copy day N Discord post* (all users) copies that day's open attempts grouped by circuit and leader. The bot's `/gvg plan` (by day or circuit range, `mine:true` for only your attempts) previews privately; officers can post it, ping linked players, or post into a channel under the gvg category (see [bot/README.md](bot/README.md)). Re-register commands (`npm --prefix bot run register -- --apply`) and restart the bot after updating. The post builder is shared: `shared/discord-plan-post.mjs`.
- **Theme.** Light/dark follow the OS; the header button cycles auto → light → dark (saved per browser).

Tests: `npm.cmd run test:live`, `test:damage-log`, `test:clear-check`, `test:suggestions`, `test:leftover`, `test:discord-post`, `npm --prefix bot test`; SQL: `scripts/lib/live-collaboration.integration.sql` (rolled back).

## Teams (pairs → teams → who can field)

Apply `npx supabase migration up --local` (migrations `20261130030000_team_library.sql`, `20261202200000_team_types.sql`). The **Teams** tab has three steps per leader:

1. **Relevant pairs.** The leader's weakness-type section and the generalist sections of the Pair Catalog, how many members own each and their best builds, plus every rule the leader faces by circuit.
2. **Teams.** A team is up to three pairs, a purpose (attack, setup or cheer) and the weakness types it is for ("All types" = every leader; an attack team for all types is off-type). Pickers only offer relevant pairs from the Pair Catalog. What an attack team can be used on is derived from its pairs: physical-only needs a physical damage dealer, special-only a special one, super-effective-only needs the leader's weakness type. *Damage* takes center and per-side damage for a 3-ticket run; Damage Log runs with the same team replace it. Setup and cheer teams are also listed on the Roster page with who can run them.
3. **Who can field.** A member × team grid: ✓ owns all three pairs (or an alternate), ½ missing one; builds (e.g. 5EXR) are shown for judgement, not required.

**Player's teams** (also opened by a name in *Who can field*) lists one player's saved teams for every leader's weakness type at once, best built first and colored by investment. Only move levels count, by the gym's rules in `src/lib/roster-strength.ts`: *Maxed* is 3/5 for most pairs, 5/5 for Master Fair, EX Master Fair, Arc Suit and Poké Fair, and 10/5 for EX Fair; *Ready* is 3/5 or 4/5 on those 5/5 pairs; *Partly built* is halfway to what the gym wants; *Underbuilt* is below that. A team takes its least built pair's color, and EX and EX role are assumed. If a player owns an alternate that is built further, that one is used. The other views (suggestions, roles, *Who can field*) use the first owned pair of a slot instead. Logic: `src/lib/player-teams.ts` (`npm.cmd run test:player-teams`).

Rotations are built in **Battle Plan** (by hand, *Fill later circuits*, or `npm.cmd run agent`); the opening lineup is a section there. Attempts without a day are scheduled automatically from tickets, players' availability and the daily attack limit in circuit order (`shared/attempt-schedule.mjs`); players with no timezone or schedule entries count as available every day, and attempts with no suitable day are listed; **Battle Progress → Day by day** shows how far each leader gets each day and what stops it. Engine: `src/lib/team-planning.ts` (pure, `npm.cmd run test:teams`).

**Dev proxy.** In dev the app calls Supabase through `/supabase` on its own origin (HTTP and realtime). This lets embedded browsers and phones on your LAN that block cross-port requests use it. Set `VITE_SUPABASE_DIRECT=true` to call `VITE_SUPABASE_URL` directly.

**Event start.** When no Day 1 reset is saved, the planner uses the datamine's Battle start (day/month/year, read as UTC since the game resets at 06:00 UTC). *Event settings → Use datamine start* saves it into the plan so the Discord bot uses the same day numbers. Before the start, budgets use the planning day you pick.

## Local auth users

The Vite development server supports local test accounts.
- Member login: `member@gvgplanner.local` / `GauntletMember123!`
- Admin login: `admin@gvgplanner.local` / `GauntletAdmin123!`
- Guest login: `guest@gvgplanner.local` / `GauntletGuest123!`

## Guest access

There are two kinds of guests.

**Linked guests** sign in with Discord. An officer picks them with the bot: `/gvg link user:<them> guest:True`, or `user_id:<Discord user ID>` for someone who isn't in the server. They get a roster entry of their own (`gym_roster_members.is_guest`), so their roster, builds and gear work as a player's do. They see what gym members see and change only what is theirs: builds, gear, roster, teams and rotations. They can't comment, record runs, or change Records, videos and rotation folders. Their teams and rotations carry their name (`guest_id`, `guest_name`), shown as a "Guest …" tag, also in the bot; the database sets both from the signed-in account. What they save goes into a folder of their own by itself ("Adam's Rotations", `gym_rotation_folders.guest_id`). They save a copy of anybody else's rotation; an admin may change theirs, and the tag stays. Plans, tickets, suggestions, exports and member lists leave guests and their teams out until an admin duplicates a team, which makes it the gym's. `/gvg unlink` ends their access and keeps what they made.

**A Gym Battle's plan is private to the gym** until an admin presses **Show to guests** in Challenge Admin › Challenge library (`gym_challenges.guests_see_plan`; new Gym Battles start private). Until then no guest gets its plan, reports, scores or discussion, or a rotation that the plan or a report uses, and the bot keeps them from anyone who isn't linked to a player. From the event's start, everything saved for that Gym Battle is private too, and so are rotations for every Gym Battle saved during its seven days. Before that, guests see tentative rotations. Guests always keep what they made. The database decides all of it (`private_rotations` in `20261228020000_private_plans.sql`), tested by `scripts/lib/private-plans.integration.sql`.

**The shared guest login** is read-only: email and password through **Guest sign-in** on the login page, or by opening `/guest`. Members appear as "Gym Member J" (as many letters as it takes to tell them apart, never the whole name), discussion and live presence are hidden, notes are blank, and teams, presets and rotations of one Gym Battle get generic names. Boss names, the challenge name and game data are shown as they are. Admins can look at the site this way with **Settings › View as guest**.

The database enforces both. The shared login can't query gym tables and reads only `read_guest_snapshot()` and `read_guest_rotations()`, which copy listed fields; a new field that view needs has to be added there. Apply `20261226153321_guest_edits.sql` before deploying the site or restarting the bot. SQL tests: `scripts/lib/guest-edits.integration.sql` and `scripts/lib/guest-access.integration.sql` (rolled back).

To set up the shared guest login:

1. Apply the migrations (`npx supabase db push`), then deploy the frontend.
2. In Supabase, keep the Email provider enabled and add a user under Authentication (auto-confirm).
3. Paste [scripts/provision-guest.sql](scripts/provision-guest.sql) into the SQL editor, change the email there, and run it. Don't save the real email or password into the repository.

Everyone sharing the account can change its password through the Auth API; if that happens, or to revoke access, set a new one in the SQL editor with `update auth.users set encrypted_password = extensions.crypt('NEW PASSWORD', extensions.gen_salt('bf')) where email = 'guest@example.com';`. The email only has to look like one; it needs no mailbox.

## Hosted sign-in with Discord

The production build offers **Sign in with Discord**. A gym officer uses the existing `/gvg link` command to approve a member. The planner matches the verified Discord ID from Supabase Auth to an active roster link for the enabled gym integration. Members can sign in while the bot is offline once their links are in the same database as the web app.

1. Apply the database migrations to the hosted project. Provision the gym, active roster entries, and a dedicated bot reporting profile with an admin gym membership. Configure the bot against that same project and link the gym's players there.
2. In the Discord Developer Portal, add the callback URL shown in the hosted Supabase Discord provider settings. Enable Discord in Supabase Auth using the Discord application's OAuth client ID and secret. Allow first-time OAuth account creation so Supabase can create member identities. Gym data access still requires a roster link.
3. Deploy the main app from the repository root. For Cloudflare Pages, use `npm run build` and the `dist` output directory. Set `VITE_SUPABASE_URL` to the hosted project URL and `VITE_SUPABASE_ANON_KEY` to the project's publishable key. Store the Discord OAuth client secret in Supabase Auth and the bot's server credentials in its own environment.
4. In Supabase Auth, set the site URL and allow the deployed frontend's redirect URL. Test both a normal sign-in and a direct `?plan=` link after deployment.
5. Once a linked officer has signed in, explicitly set that user's `public.profiles.app_role` to `admin` through trusted provisioning. Verify the user's Discord ID in Supabase Auth before granting the role. Both ordinary members and admins need an active roster link for Discord sign-in.

`/gvg unlink` blocks subsequent database access, including from an already signed-in browser. Existing private Realtime channels can retain their cached authorization until the token refreshes or expires. See [Supabase Realtime authorization](https://supabase.com/docs/guides/realtime/authorization).

Run the local [Discord web access integration test](scripts/lib/discord-web-access.integration.sql) with a seeded gym and a challenge. Its fixtures roll back.

## Roster page
- Members edit their own pairs (move level or superawakening, stars, EX role, grid energy) on **Roster**; admins can edit anyone's. Changes are collected and saved together through `save_member_roster_pairs`, which leaves unlisted pairs alone. Apply migration `20261223010000_roster_pair_edits.sql` before deploying the page.
- **Import** takes the code from SyncPairsTracker's Backup > Export code and shows what would change first. Pairs missing from the code are kept unless you untick that. **Export** gives a code its Import code reads, including pairs from the last import that this site doesn't list.
- `npm run test:roster-edit` covers the values, import/export and search; `scripts/lib/roster-edit.integration.sql` covers saving and access in a rolled-back transaction.

## Bulk roster import
- `npm run import:rosters -- --project-ref <project-ref> [--apply] ["<directory>"]` recursively imports every SyncPairsTracker `.json` export in a folder (default `mastersofdiscord`) into local Supabase **and** the hosted project.
- Without `--apply` it only previews matched/unmatched counts per target; nothing is written. Each target matches pairs against its own `sync_pairs` catalog, so sync the hosted catalog first.
- `--local-only` / `--remote-only` limit the targets. The project ref can also come from `SUPABASE_PROJECT_REF`.
- Local import signs in as the provisioned local member. Hosted import uses the Management API with `SUPABASE_ACCESS_TOKEN` (Database → Read and write) and records the gym's admin profile (a non-Discord provisioned profile first) as the importer, because the public `import_member_roster` RPC only lets Discord members import their own linked roster.
- The member name is taken from the filename stem. Example: `Ryan.json` imports as member `Ryan`.

## Current architecture
- `sync_pairs` is the database-owned catalog and is seeded from SyncPairsTracker data.
- `gym_roster_members` stores the stable list of roster owners for the single gym.
- `roster_imports` stores import provenance and unmatched keys.
- `member_current_roster` stores the normalized latest roster state used by the UI.

## Why not GitHub Pages alone?
GitHub Pages can host the frontend, but it does not provide shared writable storage for gym members to submit or update roster data. A collaborative planner needs a backend or managed data service.

## Likely next milestones
1. Define the roster import format and canonical sync pair ids.
2. Build a member roster upload flow.
3. Build overlap and uniqueness views.
4. Add filters for type, role, region, fair status, and battle-relevant tags.
5. Add gym battle assignment views once roster coverage is solid.

## No. 5 preparation and challenge API usage

Use **Challenge Admin** on the development frontend (for example `http://127.0.0.1:5174`), rather than opening `/rest/v1/rpc/save_gym_challenge` in the address bar. That REST endpoint requires an authenticated POST with the named JSON parameters; a parameterless browser GET produces PGRST202. The migration removes the obsolete eight-argument overload and reloads the API schema; the frontend sends the full nine-field payload.

The gym's No. 5 assignment outline is saved as a preparation draft with eight type-labelled battles, 23 high-level allocations and a six-member day-one pool. **Planning challenge** selects upcoming events without changing the gym's current challenge; `?plan=<challenge UUID>` links directly to one. Save/close any unsaved plan/report before switching.

Ticket targets in **Player roles** (formerly Player allocations & day-one pool; docs/ROLE-ALLOCATION.md) are event budgets, not additional spent/reserved tickets. Exact attempts remain in the rotation editor. Conditional helpers and instructions preserve unresolved availability and pair variants. Workbook exports include an Allocations sheet.

No. 5 was absent from the checked upstream datamine revision, so this preparation draft deliberately has no imported HP/stat rows or asserted leader identities/rule rotation. Its notes begin `[Preparation draft]`; the board displays pending battle details until authoritative metadata is supplied. `npx tsx scripts/prepare-no5-assignments.ts` creates a preview; `--apply` imports allocations idempotently without changing the current challenge or inventing attempts. `scripts/lib/live-catalog.integration.sql` covers live catalog propagation, manual override protection, and allocation round trips in a rolled-back transaction.

Challenge Admin now validates incomplete submissions before sending a request, lists missing required fields inline, and retains the draft. `npm run test:challenge-form` checks empty/partial/valid inputs and all nine RPC payload keys. PGRST202 from a Submit action is an API function-resolution problem; the REST URL alone does not prove how the request was triggered.

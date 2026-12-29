# Game data: pairs, Gym Battles and rosters

| Data | Source |
| --- | --- |
| Which pairs exist, type, role, rarity, superawakening, themes, dates, moves, grids | Brybry's copy of the game data, through BattlePlanner (`vendor/battleplanner`) |
| Pair ids, names, icons, tags | SyncPairsTracker |
| Gym Battles: leaders, HP, rules; a second opinion on new pairs | absolutelypm's datamine (`vendor/pokemas-datamine`) |
| Members' rosters | SyncPairsTracker exports, or edited on the Roster page |

A pair's id is `trainer number|Pokédex number`, with `|2` when that trainer already has a pair with the same Pokémon. A pair SyncPairsTracker doesn't list yet gets the id its numbering gives, without icons or tags. If the tracker later uses another id, the scripts stop before writing anything. Never identify a pair by its name.

## When a game version adds pairs

```powershell
npm.cmd run battleplanner:update -- --fetch    # preview; --apply commits and pins the new battle data
npm.cmd run datamine:sync -- --latest
npm.cmd run check:new-pairs                    # compares moves, passives and stats with the datamine
npm.cmd run sync:catalog-local
npm.cmd run sync:catalog-remote -- <project-ref>
```

Then import rosters again: a pair that wasn't in the catalog was recorded as unmatched, and only a new import fixes that. The hosted commands need `SUPABASE_ACCESS_TOKEN`, a [personal access token](https://supabase.com/docs/guides/platform/personal-access-tokens) with *Database › Read and write*. `SUPABASE_PROJECT_REF` can stand in for the argument.

## When a new Gym Battle is announced

The in-game notice gives the weakness types, dates and rules, usually weeks before the datamine has the leaders. Write it down as a draft like `scripts/data/no6-draft.json` and save it:

```powershell
npm.cmd run agent -- challenge-draft <file.json> --remote           # preview
npm.cmd run agent -- challenge-draft <file.json> --remote --apply
```

- Leaders are named by weakness ("Ice-Weak"). HP and stats are assumed from the battle in `statsFrom`.
- `superEffectiveFrom` is the circuit from which only supereffective attacks count. `superEffectiveBonusFrom` adds a power bonus from a circuit on.
- The draft doesn't become the current Gym Battle.

**No. 6** (February 2 to 9, 2027 in Pacific time) is such a draft. The gym assumes No. 4's HP, the supereffective rule from circuit 7, and no +50% supereffective bonus; everything else as in No. 5.

## When the datamine has it

```powershell
npm.cmd run datamine:sync -- --latest
npm.cmd run test:gvg-datamine
npm.cmd run import:gvg-local                          # preview: exports/gvg-datamine-preview.json
npm.cmd run import:gvg-local -- --apply --into auto   # attach to the draft of the same name
```

- `--into auto` finds the one Gym Battle of that name without a datamine; `--into <challenge id>` names it. Without `--into` a new, inactive one is made. The import stops when a weakness doesn't match.
- The draft's plan, rotations, reports and notes stay. Plans are stored by slot, so the importer sorts the datamine's leaders into the draft's slots by weakness. The slots then differ from the in-game order.
- The newest Gym Battle file of the pinned datamine commit is read, from Git and not from the folder. `--source "<path>"` picks another. Commit the new submodule pointer.
- Importing the same source again updates it in one transaction and keeps pair choices, notes and plans.
- Applying needs `SUPABASE_SERVICE_ROLE_KEY`, and `--gym-id` when there are several gyms.
- The last tier ("and onward") supplies circuits 15 to 30. A schedule is kept as text and read as day/month/year in UTC.

Use `datamine:sync` and not a full checkout: the datamine has file names with colons and pipes, which Windows can't write. SQL tests: `scripts/lib/gvg-datamine.integration.sql`, `scripts/lib/gvg-datamine-adopt.integration.sql`.

By default `--apply` writes to the database in `.env.seed.local`, which is the local one. For the hosted project set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in that terminal first; the last line names the address it wrote to.

Then:

1. In Challenge Admin, check the start time, and take out of the notes what the draft assumed. Attaching the datamine leaves the notes as they were.
2. Compare its HP and rules with what the draft assumed. Attacks planned or rotations calculated before may need another look.
3. Make it the current Gym Battle.
4. Write a new challenge file for BattlePlanner: `npm.cmd run agent -- challenge-export --remote`.

To try all of this beforehand: [REHEARSAL.md](REHEARSAL.md).

**Challenge Admin** edits names, weaknesses, boss types, effects, rules and notes by hand, and decides whether guests see the plan ([ACCESS.md](ACCESS.md)).

## Rosters

- **Roster page.** Members edit their own pairs (move level or superawakening, stars, EX role, grid energy), admins anyone's. **Import** takes the code from SyncPairsTracker's *Backup › Export code* and shows first what would change; pairs missing from the code are kept unless you say otherwise. **Export** gives a code the tracker can read.
- **Many at once.** Reads every SyncPairsTracker `.json` file in a folder (`mastersofdiscord` unless named); the file name is the member's name.
  ```powershell
  npm.cmd run import:rosters -- --project-ref <project-ref>            # preview, local and hosted
  npm.cmd run import:rosters -- --project-ref <project-ref> --apply
  ```
  `--local-only` and `--remote-only` limit it. Each database matches against its own catalog, so sync the catalogs first.
- `mastersofdiscord/` holds real members' rosters. It is gitignored and stays on the admin's computer.

**The static roster browser** (`gym-roster-browser/`) is a separate page without a database. It reads the same folder: `npm.cmd run browser:data`, then `browser:dev` or `browser:deploy`. Its data and the database's are refreshed separately. Note that `browser:data` writes the members' names and rosters to `gym-roster-browser/public/data/rosters.json`, which is committed to this public repository, and `browser:deploy` publishes it.

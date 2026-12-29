# Architecture

```
SyncPairsTracker ─ ids, names, icons ┐
Brybry's game data ─ BattlePlanner ──┼─> Supabase (Postgres, row level security)
absolutelypm's datamine ─ battles ───┘        │            │             │
                                         website (src/)  bot (bot/)  command line tool (scripts/gvg-agent.ts)
                                              │            │             │
                          BattlePlanner's engine, pinned in vendor/battleplanner, runs in each of them
```

| Folder | |
| --- | --- |
| `src/` | The website. Components in `src/*.tsx`, everything without React in `src/lib/`. |
| `src/activity/`, `worker/` | The Discord Activity and its Cloudflare Worker: [DISCORD-ACTIVITY.md](DISCORD-ACTIVITY.md) |
| `shared/` | Plain JavaScript with `.d.mts` types that the site, the bot and the tool all use |
| `bot/` | Rampardos: [bot/README.md](../bot/README.md) |
| `scripts/` | Data imports, exports and the command line tool. Tests and SQL tests are in `scripts/lib/`. |
| `supabase/migrations/` | The database, in order. Never edit one that has been applied. |
| `battle-engine/` | What the site bundles of BattlePlanner's engine, and a stand-in for builds without it |
| `vendor/` | Submodules: `battleplanner` and `pokemas-datamine` |
| `gym-roster-browser/` | A separate static page: [GAME-DATA.md](GAME-DATA.md) |
| `exports/` | Generated files, screenshots and debug scripts (gitignored) |

Every file in `src/lib/`, `shared/` and `bot/src/` starts with a comment that says what it is for; `head -3` answers most "where is…" questions.

## Where to put things

- **Calculations** go in `src/lib/` as pure functions without React or Supabase, with a test in `scripts/lib/`. Database access is in the files ending in `-data.ts`.
- **Rules the bot needs too** go in `shared/`.
- **Game rules** (which moves a pair has now, how often one can be used, what a passive does) go in BattlePlanner's engine, never here. `hasMove` and `usesAroundSync` there are the only answers to "can this pair use this move".
- **Permissions** go in the database.
- **Explanations of how a number is worked out** go in a `DevNote` (`src/DevNote.tsx`), which only shows in developer mode. Members should see little text, and no "nothing here" lines.
- Anything about damage over many rotations or members runs in a web worker (`src/lib/*-worker.ts`).

## Things that have gone wrong

- **The bot loads `src/lib/` files with Node's own type stripping.** An import of a value there needs its `.ts` ending, although the site builds without it. After changing `src/lib/` or `shared/`, run `npm.cmd --prefix bot test` with battle data generated.
- **Stale battle data gives wrong damage.** After changing the BattlePlanner pin, run `npm.cmd run battle:data` before replaying anything.
- **The shared guest login reads copies.** A field that its view needs has to be added to `read_guest_snapshot()` or `read_guest_rotations()`.
- **Conflicts must not use SQLSTATE 40001.** The API retries those forever. The plan and report functions raise `PT409`, which becomes HTTP 409.
- **PGRST202** when saving means that the API can't find a database function with those parameters: a migration is missing, or its schema cache is old.
- **Fields need a duration.** A rotation step without `durationSeconds` lets zones and circles last forever, and totals come out too high.
- **Discord limits**: 25 subcommands and 8,000 characters per command, 25 choices in a dropdown, 3 seconds to answer.

## Updating BattlePlanner

`npm.cmd run battleplanner:update` regenerates its data in the sibling checkout, runs its checks and shows what would be committed; `--apply` commits, pushes and pins it here. `-- --pin-only` just pins what is on its main. Its options are in the head of `scripts/update-battleplanner.mjs`.

## Tests

`npm.cmd test` runs all of the site's, `npm.cmd --prefix bot test` the bot's. `test:<area>` runs one area. The SQL tests (`*.integration.sql`) run against local Supabase and roll back:

```powershell
Get-Content -Raw scripts/lib/battle-plan.integration.sql | docker exec -i supabase_db_gvgplanner psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

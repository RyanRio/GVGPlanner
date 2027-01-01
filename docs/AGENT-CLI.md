# Command line tool

`npm.cmd run agent -- <command>` reads and changes a Gym Battle's plan, teams, availability and rotations from a terminal. Claude uses it, and so
can an admin. `help` lists everything, `help <command>` one command.

- It signs in and goes through the same functions and permissions as the site.
- **Reading is free. Every write shows what would change and saves only with `--apply`.**
- It works on the local database. `--remote` works on the hosted one, so `--remote --apply` changes what members see: get an OK first.
- `--json` prints the result of a read command for another program.
- A leader is its slot, its name or its weakness type. A pair is its id, such as `084|0025|2`; quote it, because `|` means something to the shell.

## Signing in

| | |
| --- | --- |
| Local (default) | `.env.local` and the local admin account: [SETUP.md](SETUP.md) |
| `--remote` | `bot/.env`: the hosted address, the service key, which is used only to create a one-time sign-in, and the profile to act as (`RAMPARDOS_REPORTING_PROFILE_ID`). The publishable key comes from `REMOTE_SUPABASE_ANON_KEY` in `.env.remote.local`, or is looked up with `SUPABASE_ACCESS_TOKEN`. `REMOTE_AGENT_EMAIL` and `REMOTE_AGENT_PASSWORD` sign in as another admin. |

Never print or copy what is in those files.

## Commands

| To | Use |
| --- | --- |
| See where the plan stands | `status`, `show`, `outlook`, `schedule`, `rules` |
| See what was played | `reports`, `report-dump` |
| Find members, pairs and teams | `members`, `pairs`, `owners`, `teams`, `coverage`, `availability` |
| Look up what a pair can do | `kit`, with `--grid` for its cells |
| Change battles | `set`, `add`, `remove`, `clear`, `fill`, `protect`, `unprotect`, `notes`, `notes-replace`, or several in one save with `batch` |
| Change the plan's settings | `goal`, `tickets` |
| Change teams | `team-save`, `estimates-clear` |
| Work with rotations | `rotations`, `rotation-show`, `rotation-save`, `clear-save` ([SAVE-ROTATIONS.md](SAVE-ROTATIONS.md)) |
| Correct reports | `report-dump`, then `report-patch` |
| Import | `availability-import`, `records-import` ([CLEAR-RECORDS.md](CLEAR-RECORDS.md)) |
| Prepare the next Gym Battle | `challenge-draft` ([GAME-DATA.md](GAME-DATA.md)) |
| Give BattlePlanner the battle | `challenge-export` |

Commands work on the current Gym Battle. `challenge-export` and the rotation commands also take `--challenge "No. 6"`.

## Common jobs

**Fill a gap and carry it forward**

```powershell
npm.cmd run agent -- show --leader Rock --from 7 --to 12
npm.cmd run agent -- teams --type Rock --member alice
npm.cmd run agent -- set --leader Rock --circuit 7 --attempt "alice:attack:2:-:@Rock hitters"
npm.cmd run agent -- fill --leader Rock --circuit 7 --through 9
```

`fill` goes only to circuits with the same rule, and skips protected battles and those with reports.

**Improve a saved rotation without touching it**

```powershell
npm.cmd run agent -- rotations --leader Rock --challenge "No. 6" --remote
npm.cmd run agent -- rotation-show "Rock 1-2 for C9" --file r.json --challenge "No. 6" --remote
```

Change the file, give it another name, and check it with `rotation-save r.json`. The lines that start with `!` say what the file can't hold, such as
a form set by hand. `rotations --dc` and `rotation-show <name> --dc` are for the Damage Challenge.

**See which battles have a full clear**

```powershell
npm.cmd run agent -- rotations --clears --challenge "No. 6" --remote
```

Each leader's clears come by circuit and level, with the attacks they take. Without `--clears` every team follows with its single attacks.

**Write a team's grids**: `kit "084|0025|2" --grid` lists each cell's id, energy, move level and effect.

## Without a sign-in

A cloud session has neither `.env.local` nor `bot/.env`. There, `help`, `kit`, `rotation-save --battles` and `clear-save --battles` work, after `npm run battle:data`.
Whatever reaches the database another way can run the SQL that their `--sql` writes.

## Changing the tool

`scripts/gvg-agent.ts` reads the arguments and prints. Rules are in `scripts/lib/`: `agent-ops.ts` for the plan and teams, `agent-help.ts` for the help,
`pair-kit.ts`, `saved-rotations.ts`, `rotation-save.ts` and `clear-save.ts`. A new command needs a line in the help and one here, which `npm.cmd run test:docs` and
`npm.cmd run test:agent` check.

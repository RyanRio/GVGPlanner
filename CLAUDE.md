# GVGPlanner — Claude instructions

@AGENTS.md

## Environment
- Ryan's computer runs Windows. Use `npm.cmd` and PowerShell syntax in instructions to the user.
- Local Supabase runs in Docker (`supabase_db_gvgplanner`). Apply migrations with `npx supabase migration up --local`.
- Beside this repository: `../BattlePlanner` (damage engine, reads this repository's current challenge) and `../GauntletPlanner` (owns the SyncPairsTracker submodule).
- A cloud session has no `.env.local` or `bot/.env`, so it can't sign in. What works there: *Without a sign-in* in `docs/AGENT-CLI.md`.

## Command line tool
- `npm.cmd run agent -- help` reads and writes the current Gym Battle's plan, teams and rotations. Writes print what changes and save only with `--apply`. `--remote` is the hosted project, which members use: it needs the user's OK to write. Guide: `docs/AGENT-CLI.md`.

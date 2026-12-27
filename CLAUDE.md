# GVGPlanner — Claude instructions

@AGENTS.md

## Environment
- Windows host (D:\AlgorithmicArtisans). Use `npm.cmd` / PowerShell syntax in instructions to the user.
- Local Supabase in Docker (`supabase_db_gvgplanner`). Apply migrations with `npx supabase migration up --local`.
- Sibling repos: `../BattlePlanner` (damage engine + simulator, reads this repo's current challenge), `../GauntletPlanner` (Legendary Gauntlet planner; owns the SyncPairsTracker submodule).

## Hard rules
- The Rampardos Discord bot (`bot/`) is run by the user. Never start, stop, or restart it; never register slash commands or send Discord messages. Implement + test, then give the user restart/register commands.
- Never print or copy secrets (`.env*`, `bot/.env`, `RAMPARDOS_TOKEN`, service-role keys).
- `mastersofdiscord/` holds real gym members' rosters — keep it local; never publish it.
- Integration SQL tests must roll back. Bulk/planner writes stay preview-first (`--apply` is explicit).
- Pair identity = SyncPairsTracker canonical id, never display names.

## Agent CLI
- `npm.cmd run agent -- help`: read/write the current challenge's Battle Plan and team library on local Supabase (signs in as the local admin). Writes print a diff and save only with `--apply`. Add `--remote` to target the hosted project (signs in as `RAMPARDOS_REPORTING_PROFILE_ID` using `bot/.env`; never print those values). Pure logic lives in `scripts/lib/agent-ops.ts`.
- Save rotations and 1-2s only with `rotation-save` (`docs/SAVE-ROTATIONS.md`), never with hand-written rows. In a cloud session use its `--battles` and `--sql`.

## Verification
- `npm.cmd run test:battle-plan`, `test:type-catalog`, `test:challenge-form`, `test:gvg-datamine`, `test:agent`, `test:teams`, `test:clear-check`, `test:suggestions`, `test:roles`, `test:player-teams`, `test:leftover`, `test:schedule`, `test:discord-post`, `test:availability`, `test:gym-gear`, `test:clear-records`, `test:player-videos`, `test:ideal-damage`, `test:rotations`, `test:reported-rotations`; `npm --prefix bot test`.
- UI changes: build (`npm.cmd run build`) and check desktop + mobile widths.
- Debug scripts/screens go in `exports/` (gitignored); don't add new ones to the repo root.

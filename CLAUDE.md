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

## Verification
- `npm.cmd run test:battle-plan`, `test:type-catalog`, `test:challenge-form`, `test:gvg-datamine`; `npm --prefix bot test`.
- UI changes: build (`npm.cmd run build`) and check desktop + mobile widths.
- Debug scripts/screens go in `exports/` (gitignored); don't add new ones to the repo root.

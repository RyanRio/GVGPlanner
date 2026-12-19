# Legendary Gauntlet planner

The **Gauntlet** tab replaces the standalone GauntletPlanner app. One round clears every boss of the current Legendary Gauntlet with a different sync pair each, and a pair is used once per gauntlet.

## Data
- Community solo data comes from the "PoMa Legendary Arena Solos & Info" sheet. `npm.cmd run gauntlet:sync` downloads its xlsx export (cached in `exports/gauntlet/`, add `-- --cached` to reuse it) and writes `public/gauntlet/lg.json`, which the app loads lazily. Commit the refreshed file to deploy it.
- Sheet labels ("Cynthia (SSA)") are tied to SyncPairsTracker canonical pair ids using the PoMa Tools grid links in the sheet plus costume/acquisition codes. Anything left over is printed by the sync and can be fixed in `scripts/lib/gauntlet-overrides.json` (`"label": "pairId"`).
- Rosters come from `member_current_roster`: move level (+ superawakening), EX, EX role and grid energy are compared against each solo's requirement ("5 EX R +10E").
- Progress lives in `gym_gauntlet_marks` (pair `used` for a boss, or `reserved`), writable by the linked member or an admin.

## Planning
`src/lib/gauntlet.ts` solves round planning as a min-cost flow (pairs capacity 1, each boss needs T), so "rounds possible" and the cheapest set of pairs are exact. Cost is upgrade cost plus a weighted difficulty penalty from the sheet's icons.

Tabs: Plan, Bosses (sheet boss info and candidates), Upgrades & gaps, Debuffs & status (pairs that apply drops/statuses a boss doesn't resist, from SyncPairsTracker tags).

Tests: `npm.cmd run test:gauntlet`; marks RLS: `scripts/lib/gauntlet-marks.integration.sql`.

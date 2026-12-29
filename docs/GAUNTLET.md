# Legendary Gauntlet planner

The **Gauntlet** tab replaces the standalone GauntletPlanner app. One round clears every boss of the current Legendary Gauntlet with a different sync pair each, and a pair is used once per gauntlet.

## Data
- Community solo data comes from the "PoMa Legendary Arena Solos & Info" sheet. `npm.cmd run gauntlet:sync` downloads its xlsx export (cached in `exports/gauntlet/`, add `-- --cached` to reuse it) and writes `public/gauntlet/lg.json`, which the app loads lazily. Commit the refreshed file to deploy it.
- Sheet labels ("Cynthia (SSA)") are tied to SyncPairsTracker canonical pair ids using the PoMa Tools grid links in the sheet plus costume/acquisition codes. Anything left over is printed by the sync and can be fixed in `scripts/lib/gauntlet-overrides.json` (`"label": "pairId"`).
- Rosters come from `member_current_roster`: move level (+ superawakening), EX, EX role and grid energy are compared against each solo's requirement ("5 EX R +10E").
- Progress lives in `gym_gauntlet_marks` (pair `used` for a boss, or `reserved`), writable by the linked member or an admin.
- Clears live in `gym_gauntlet_clears`: the team (1-3 pairs, each with its grid link and lucky skill) that beat a boss. Every pair in a clear counts as used. The whole gym can read them; only the owner or an admin writes. Investment isn't stored; it is read from the roster.
- The roster can be corrected per pair from the Clears tab (`update_member_roster_pair`). It writes `member_current_roster`, so the GVG planner sees it; a full re-import replaces it.

## Planning
`src/lib/gauntlet.ts` solves round planning as a min-cost flow (pairs capacity 1, each boss needs T), so "rounds possible" and the cheapest set of pairs are exact. Cost is upgrade cost plus a weighted difficulty penalty from the sheet's icons. Two cookie preferences, each a checkbox and each a soft penalty (a solo is used only when the alternatives cost more): "Avoid Deluxe Lucky Cookie skills" (level 2-3 skills such as Fast Track 2 and Stoic 2, shown with a 🍪 tag; a "Which skills count as deluxe?" chip list turns individual skills off, and Critical Strike 2/3 start off because they are easy to get) and "Avoid personal Event/Tower/Gym cookies" (the sheet's 🥠 tag, or notes naming a Tower/Personal/Event/Deluxe skill or cookie; a bigger penalty). Solos with no difficulty icon at all are "unrated": they take a small penalty (worse than ✔/🔰, better than ⚠) and show an "unrated" marker, because the sheet doesn't say how hard they are.

The Cleared, With others… (opens a dialog to record a multi-pair clear from the plan) and Reserve buttons sit on every solo line. Tabs: Plan, Bosses (sheet boss info and candidates), Clears (a board with a column per boss and one round per row, trimming detail on narrow screens; record and share teams, with a bubble per person plus the whole gym; quick "Cleared" marks appear here too, with "Add details" to turn one into a full clear; pick a sheet example to prefill lucky skill and grid, with your own move level), Upgrades & gaps, Debuffs & status (pairs that apply drops/statuses a boss doesn't resist, from SyncPairsTracker tags).

Tests: `npm.cmd run test:gauntlet`; RLS: `scripts/lib/gauntlet-marks.integration.sql`, `scripts/lib/gauntlet-clears.integration.sql`.

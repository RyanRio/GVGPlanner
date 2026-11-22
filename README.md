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
4. Run `npm run seed:catalog` to regenerate the SQL catalog seed from SyncPairsTracker data.
5. Start local Supabase with `npx supabase start`.
6. Reset the local database with `npx supabase db reset --local --yes`.
7. Seed the shared auth users and gym membership with `npm run seed:auth-local`.
8. Start the frontend with `npm run dev`.

The local frontend expects the Supabase API URL and publishable key in `.env.local`.

## Import Gym Battle datamines

### Battle planning and ticket usage

The main development app now opens **Battle Plan**, with **Players & Tickets** and **Battle Progress** beside it. Apply local migrations with `npx supabase migration up --local` before opening these views. Admins edit; the shared member login has read access.

Select a leader/circuit to build an ordered rotation of setup and attack attempts. Each attempt has a player, 1–3 tickets, optional event day, three-pair team, and instructions. Repeat players or reuse teams freely. Drag or use Earlier/Later to reorder unreported attempts. Copy a rotation and paste it into another battle, save it as a leader/rule preset, or set a setup player across a circuit range. Bulk operations have a preview, preserve manual overrides by default, and always skip reported cells. **Undo** restores previous unsaved drafts; **Save plan** persists them. Drafts stay open when changing app tabs. Stale saves are rejected and keep the local draft for review.

Players receive 12 tickets on day 1 and 3 on days 2–7 (30 total). Budgets separate actual spending, scheduled pending work, and unscheduled commitments, with warnings for daily and event-wide shortfalls. Set the day manually or configure the first reset timestamp in Event settings; subsequent event days start every 24 hours. Unassigned work is shown separately. Pair ownership warnings do not prevent planning; imported rosters may need updating.

Use **Report attempt** after saving the plan, or **Record unplanned attempt** for unexpected work. In-progress/completed reports count actual tickets; skipped/void reports count zero. Actuals replace planned commitments. A clear releases unused pending commitments in that leader/circuit. Record unknown HP as blank and defeated units as zero. Reports are revisioned and audited; reported planned steps cannot be edited/reordered/deleted until their report is voided. Shared views refresh every 30 seconds while no draft/report is open.

**Export plan .xlsx** exports the current workspace (including draft changes); `npm run export:ticket-plan-local` exports the saved current challenge plan instead of the old blank template. Both include rotations, reports, and seven-day player budgets.

Design/work notes: [battle-planner-implementation.md](docs/battle-planner-implementation.md). Authenticated reporting HTTP routes and the future Discord bot contract: [discord-reporting.md](docs/discord-reporting.md). No Discord bot is deployed.

Run `npm run test:battle-plan` for planning/accounting/rule/export regressions. Run `scripts/lib/battle-plan.integration.sql` against local Supabase for permissions, optimistic concurrency, report idempotency/corrections, history preservation, datamine reimports, and current-challenge switching; its fixtures roll back.

### Reusable Type Pair Catalog

The main development app (`npm run dev`) has an admin-only **Type Pair Catalog** tab. Maintain useful pairs for all 18 types with Physical, Special, Both, Sub DPS, or Unclassified categories and optional notes. Useful type is independent of native type, and the same canonical SyncPairsTracker pair can appear under multiple types. The catalog belongs to the current gym.

Apply `npx supabase migration up --local` before using it (migration `20261121010000_type_pair_catalog.sql`). Existing challenges now follow the live type catalog while preserving manual additions, category overrides, and exclusions. Existing hand-curated picks remain manual; importing those into the catalog still requires review. **Preview import** offers existing leader picks grouped by weakness; existing catalog entries are skipped, and conflicting or unclassified rows require review before selection.

In **Challenge Admin**, set the useful types and Physical/Special/both attacker preference, with a separate Sub DPS toggle. Types default to the challenge weaknesses. **Preview all leader picks** shows additions, removals, and resulting lists before **Apply all picks to draft**. Each leader also has **Select from catalog**, with independent types, damage filters, and individual pair exclusions. Mixed attackers match either damage filter; unclassified catalog entries are omitted.

Save the challenge to persist its filters and manual overrides. Catalog additions, edits, and removals automatically update generated important pairs in the database, including new/custom and datamined challenges. Manual additions, category overrides and exclusions remain exceptions even when they also match the catalog. Recommendations for catalog-configured leaders use the saved important pairs without automatic fallback strikers that could bypass exclusions. Standard planner workbooks and move-level exports continue to read saved challenge picks. Datamine reimports retain filters, picks, and leader IDs.

Run `npm run test:type-catalog` for filtering, refresh, legacy import, and recommendation regressions. `scripts/lib/type-pair-catalog.integration.sql` checks local Supabase permissions, gym isolation, atomic saves, snapshots, and datamine reimport preservation in a rolled-back transaction; it expects seeded admin/member accounts and at least one imported datamine challenge.

### Keep Excel and browser rosters in sync

Excel exporters read `member_current_roster` in Supabase. The static roster browser reads JSON files in `mastersofdiscord` directly, so rebuilding the browser does not refresh database ownership. When new pairs or roster files arrive, refresh the catalog **before** importing rosters:

```sh
npm run sync:catalog-local
npm run import:rosters-local
npm run export:challenge-move-levels-local
npm run browser:data
```

The roster importer defaults to the same `mastersofdiscord` folder as the browser; pass another directory as a positional argument if needed. Catalog updates alone do not recover pairs previously recorded as unmatched. Reimporting preserves import history and refreshes ownership without altering challenge pair selections.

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

The default source is `2.73/🥊 Pasio Gym Battle No. 4.txt`. Override it with `--source "2.74/…txt"`. Commit the updated submodule pointer with any reviewed source update. Imports read the pinned Git blob, so working-tree edits cannot silently change source provenance.

Without `--apply`, this only writes `exports/gvg-datamine-preview.json`; no credentials or database connection are needed. `--output` changes that path. Applying uses the existing `.env.seed.local` / `.env.local` settings and requires `SUPABASE_SERVICE_ROLE_KEY`. Supply `--gym-id UUID` when multiple gyms exist. `apply:gvg-meta-local` now invokes this same importer rather than overwriting the current challenge with hard-coded Johto metadata.

Imports create a separate, initially inactive challenge. Select it as current in the app when ready. Reimporting the same source path for the same gym updates it in one database transaction, retaining leader IDs, curated notes, pair selections, and assignments. The previous current challenge is preserved.

The planner's eight leaders, three battle effects, rotating modifier labels, and 30 round-stat rows are populated. The source's final “and onward” tier supplies stats/points for rounds 15–30; cumulative points count all eight leaders. The `gym_challenges.datamine` JSON also retains all 15 source tiers, per-leader rules, separate center/side passives and adjustments, ticket effects, schedule strings, original text (including rewards), source URL, commit, and SHA-256. Schedule strings retain the source's day/month/year notation without assuming a timezone.

The legacy Gym Challenge view still displays its existing global modifier cycle; Battle Plan uses the imported per-tier rules. Detailed per-tier restrictions, schedules, ticket effects, and rewards are stored in the database and preview, but do not yet have dedicated UI. For No. 4, super-effective-only restrictions start at Extra Battle 4; the imported notes flag this.

Validation rejects incomplete files and stats that the current shared-round schema cannot represent. Run `npm run test:gvg-datamine` after initializing the submodule. The database RPC is executable only by the service role; frontend users retain their existing gym-scoped read access.

## Local auth users
- Member login: `member@gvgplanner.local` / `GauntletMember123!`
- Admin login: `admin@gvgplanner.local` / `GauntletAdmin123!`

## Bulk local roster import
- Run `npm run import:rosters-local -- "<directory>"` to recursively import every `.json` roster file in a folder.
- The member name is taken from the filename stem.
- Example: `Ryan.json` imports as member `Ryan`.
- If you omit the directory, it defaults to `../GauntletPlanner`.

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

Ticket targets in **Player allocations & day-one pool** are event budgets, not additional spent/reserved tickets. Exact attempts remain in the rotation editor. Conditional helpers and instructions preserve unresolved availability and pair variants. Workbook exports include an Allocations sheet.

No. 5 was absent from the checked upstream datamine revision, so this preparation draft deliberately has no imported HP/stat rows or asserted leader identities/rule rotation. Its notes begin `[Preparation draft]`; the board displays pending battle details until authoritative metadata is supplied. `npx tsx scripts/prepare-no5-assignments.ts` creates a preview; `--apply` imports allocations idempotently without changing the current challenge or inventing attempts. `scripts/lib/live-catalog.integration.sql` covers live catalog propagation, manual override protection, and allocation round trips in a rolled-back transaction.

Challenge Admin now validates incomplete submissions before sending a request, lists missing required fields inline, and retains the draft. `npm run test:challenge-form` checks empty/partial/valid inputs and all nine RPC payload keys. PGRST202 from a Submit action is an API function-resolution problem; the REST URL alone does not prove how the request was triggered.

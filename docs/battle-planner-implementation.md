# Assignment and ticket planner

## Agreed requirements

- One leader/circuit contains an ordered rotation of setup and attack attempts. Each attempt has its own player, 1–3 tickets, optional team, day, and instructions. No setup means no setup attempt, displayed as 0 setup tickets.
- Repeated and alternating attackers are supported. Teams and pairs can be reused without limits.
- Players receive all 30 tickets at the start (from the battle after No. 5), or 12 on day 1, then 3 on days 2–7 (No. 5 and earlier); see `shared/ticket-rules.mjs`. Show actual spend, pending commitments, and release-day constraints separately.
- Support advance planning and live coordination. Track each leader independently, including center/left/right remaining HP.
- Bulk defaults by leader/rule, circuit range copy/paste, protected manual overrides, preview and undo. Reported history must survive later planning edits.
- Admins edit; shared member login reads. Do not pretend shared login identifies a roster player.
- Discord reporting is a follow-on integration using the same reporting operations; no bot account, hosting, or guild configuration is available yet.

## Data and implementation decisions

- One versioned plan per challenge; normalized leader/circuit cells contain ordered JSON attempts using UUIDs and canonical SyncPairsTracker pair IDs. Presets are saved separately in the plan.
- Full plan saves use optimistic concurrency and a database transaction. A stale editor keeps their draft and must reload explicitly. Team ownership is advisory, canonical IDs and gym membership are validated.
- Reports are separate from plans, revisioned, idempotent by report UUID, and audited. Actual usage replaces a planned commitment rather than adding to it. In-progress attempts consume actual tickets; skipped/void reports spend zero. Voiding a report reopens its planned commitment. A completed clear releases unused commitments in that battle; the original planned sequence stays visible and is retained in exports.
- Reported planned attempts are protected from edits, moves and deletion until their report is voided. Future attempts in the same cell remain editable. Unplanned reports do not require inventing a planned assignment.
- Event start is an explicit timestamp for the day-1 reset. Subsequent days are 24-hour boundaries; leave start unset and select a day manually until the gym configures it. No invented schedule/timezone from datamine strings.
- Bulk operations preserve overrides by default, always skip reported cells, generate new attempt UUIDs, and show a before/after preview. Undo is an unsaved draft operation; server-side history protects actual reports.
- Battle rules use the imported tier metadata and final-tier rotation, sharing the existing ticket exporter logic rather than the legacy UI modifier approximation.
- Ticket amounts are warnings rather than hard spending locks: coordinators must be able to record a truthful over-budget result or repair incomplete records.
- New reporting RPCs are intended for a future trusted HTTP bridge. Do not expose service keys in frontend or create an unauthenticated Discord endpoint.

## Delivery checklist

- [x] Database migration: plans, cells, reports, report audit, RLS, versioned admin RPCs.
- [x] Pure planning logic: copying/defaults, undo, day budgets, progress, rule lookup.
- [x] Battle Plan board and rotation editor; roster/team context.
- [x] Players & Tickets view and live results/report correction.
- [x] Saved-plan workbook export; simpler site styling and navigation.
- [x] Local migration, unit/integration/browser verification; fixture cleanup.
- [x] Document Discord HTTP/bot contract and remaining deployment prerequisites.

## Work log

- 2026-11-21: Reviewed workspace and existing challenge/roster/auth/export flows. Existing catalog work and unrelated roster-browser data edits remain in the working tree. Current ticket export is a blank template with outdated 15-ticket starting budget; it needs replacement with saved plan data. Current manual assignments remain specialist preferences, not execution history.

- 2026-11-21: Implemented Battle Plan, Players & Tickets, and Battle Progress in the main development app. Added roster-aware teams/portraits, ordered/repeated attempts, copy/paste, drag/button reordering, leader/rule presets, range previews, override protection, undo, and explicit saves. Seven-day budgets include inactive roster members and flag unassigned work.
- 2026-11-21: Applied local migrations for versioned plans, normalized cells, revisioned reports/audit, private write RPCs and gym-scoped reads. Reporting supports unexpected attempts, in-progress spend, skips, clears, HP, voids and corrections. Datamine reimports leave plan/report tables intact.
- 2026-11-21: Replaced the blank ticket workbook with saved-plan export and added browser export of the current draft. Shared rule lookup now reads imported tier data in both the board and exports.
- 2026-11-21: Browser QA exposed an existing current-challenge partial-unique-index failure; fixed it with a gym lock and separate clear/set updates. HTTP QA also exposed endless API retries when application conflicts used SQLSTATE 40001; added a follow-up migration returning immediate HTTP 409/PT409 for stale plan/report revisions. SQL-only concurrency tests would not have caught this transport behavior.
- 2026-11-21: Verified daily income/accounting, release of unused commitments on clear, copying/defaults, rule rotation, export content, RLS, admin-only writes, cross-gym rejection, report retry idempotency, correction audit, protected history, and reimports. Browser fixtures use an isolated challenge and restore the original current challenge on cleanup.
- Follow-on: Discord HTTP contract is documented in discord-reporting.md. Actual bot deployment requires guild/channel authorization, player identity mapping, hosting, and a dedicated backend reporting identity; no external bot or messages have been created.

- Final validation: production build; 24 unit tests across battle planning/ticket rules, important-pair catalog/categories, and datamine parsing; battle-plan, type-catalog, and important-pair SQL integrations; full admin/member browser flow on desktop and 390px mobile; two independent admin editors confirming immediate conflict feedback and preserved drafts; workbook downloads/CLI export. Browser console had no unhandled errors. Original current challenge restored and all browser test fixtures removed.

## Update ? 2026-11-22: No. 5 allocations and live catalog

- User changed catalog semantics: catalog edits now propagate automatically to challenges; manual additions, category changes, and exclusions remain overrides. Earlier snapshot-only behavior is superseded. Private database synchronization updates the existing leader-pair relation, keeping UI, CLI exports and backend readers consistent.
- Challenge save succeeded through the dev UI with all nine JSON parameters. User supplied the REST RPC URL; a direct GET has no parameters and returns PGRST202. Removed the legacy eight-argument overload and notified the schema cache. Frontend now gives actionable save errors.
- Added high-level strategy allocations to versioned plans, separately from exact attempts and actual spending. Added a planner challenge selector/direct query link for upcoming-event work without changing the current challenge. Unsaved plans/reports block switching.
- Created Pasio Gym Battle No. 5 preparation draft 95782e51-e6f7-4088-921a-6e4e45cb0a96 with 23 allocations and six day-one members. Existing No. 4 remains current. Alias mappings: Samuel?samuelhm, Suny?sunyshore, Chere?chereyumi, Wally?justwally, Neo?neodoombot, Angel?angelnickl, Micheal?Michael. No ticket attempts, spending, or speculative full teams were created.
- Explicit targets: Mekanixx/Javoxxib/Vortex/lambda/Neo/Angel each 30; Samuel and Pinappio each all tickets (30); Sid and Michael 15 each for Ghost. Ground Suny's target is unspecified because the supplied text gave Sabi investment, not a ticket amount. Ryan/Rudy are conditional alternatives shared between Rock/Bug; Wally is conditional later-day help. Pair names/investment and finisher/setup instructions are preserved as notes, not guessed canonical variants.
- Checked the latest available upstream datamine commit b44b95cf5462aa351c31fcaf40c54610eaee1482: only No. 3/4 files exist. No No. 4 metadata was copied into No. 5. Draft leader labels identify weakness types; HP, scores and battle rules remain pending. Keep the original vendor pin because the exploratory update supplied no No. 5 data.
- Desktop-only preference applies to ongoing work; no mobile implementation/testing in this update.

Validation for this update: production build; 26 planner/catalog/datamine unit tests plus 13 bot tests; live-catalog/allocation, existing type-catalog, battle-plan and Discord bridge SQL integrations; desktop browser validation of No. 5 direct links, 23 allocations, six day-one members, unsaved-plan switch protection, authenticated challenge creation, live propagation to existing/new challenges, and manual override persistence. Exported Allocations sheet contains all 23 entries. Reapplying the No. 5 seed is a no-op. Test catalog entry and test challenge removed; No. 4 remains current and No. 5 remains an upcoming preparation draft.

## Correction ? incomplete Submit behavior (2026-11-22)

The user clarified PGRST202 appeared after clicking Submit with only a few fields filled, not by opening the REST URL directly. The earlier direct-GET diagnosis was an assumption and is not established as their original cause. Reproducing a completely blank submit against the current local app sent all nine named JSON parameters and returned P0001 / Challenge name is required, not PGRST202. The original function-resolution error was not reproduced after the prior schema/overload update.

Added shared validation and payload construction: incomplete forms list every missing required name/weakness/modifier, focus the first missing field, retain the user's draft, and send no RPC. The save helper independently validates before constructing a request. Valid requests retain all nine keys, including explicit nulls/empty arrays for optional data. Removed the misleading frontend error suggesting the user opened the wrong page; unresolved API errors now preserve inputs and describe a function/schema problem without claiming its cause.

Incomplete-form fix verified: five unit tests pass; production build passes; desktop browser blocks empty and partial submits with zero RPCs, preserves typed values, and successfully creates a fully completed challenge with all nine RPC keys (HTTP 200). Test challenge removed. Bot doctor also confirms no required IDs are missing; integration remains disabled.

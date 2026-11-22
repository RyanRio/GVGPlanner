# Rampardos worker implementation notes

## Scope and design

- User explicitly requested a delegated agent to build the Discord bot and supplied the environment variable name `RAMPARDOS_TOKEN`. No secret values are stored here or in tracked files.
- The token was present in the Windows User environment, not the inherited process environment. The config loader reads it in memory when needed. Read-only API verification identified the `rampardos` application (`1573966970397925427`) in one guild, `MastersOfDiscord - Gym` (`1472568350507794483`).
- The worker is a separate Node package under `bot/`, with its own dependencies/lockfile. It does not change the planner UI, root package dependencies, portfolio, or static roster browser.
- Only the Guilds gateway intent is requested. Structured slash commands preserve reporting specificity without reading arbitrary messages. All responses are ephemeral and mentions are disabled. Registration is a separate, preview-first guild-only upsert; startup never registers commands or sends messages.
- Backend identity/authorization lives in private Supabase tables. Service-role-only RPCs validate enabled guild, exact channel, trusted actor roles/permission bits, officer privilege, linked player ownership, and challenge gym before delegating to the existing report RPC. The delegated profile must be an admin. The base planner currently assumes one gym; multi-gym hosting needs further auth work.
- Core report history and verified Discord interaction audit are written atomically. UUIDs are deterministic per interaction. Durable receipts prevent a redelivered command from rebuilding a different payload after the first result or a later correction.
- All seven-day ticket calculations match the planner: 12 on day 1 plus 3 on days 2–7, actual replaces pending, in-progress consumes actuals, clear releases unused commitments, void reopens pending work. Unconfigured event resets require an explicit event day.
- Repeated attackers require exact attempt IDs/autocomplete selection when ambiguous. Corrections require a reviewed revision. Linked members can report/correct only their own player; officers can operate for other players and manage links.

## Delivered

- [x] `/gvg status`, `next`, `tickets`, `start`, `report`, `correct`, `link`, `unlink`.
- [x] Roster/attempt autocomplete, scheduled/actual budgets, HP/clear reporting, private confirmed receipts.
- [x] Safe config/environment loader and `doctor`, `discover`, `configure`, `register`, `start` scripts.
- [x] Explicit local-backend opt-in using the existing ignored seed environment file; backend keys never enter frontend assets.
- [x] Private integration/link/event tables and context/link/report/receipt RPCs.
- [x] Bot unit tests and rolled-back service-role SQL integration checks.
- [x] Setup/security/runbook in `bot/README.md`; existing reporting contract updated.

## Deployment configuration still needed

- Exact allowed reporting channels. Read-only discovery found candidates including `#ticket-tracker-pls-send` (`1556194739613859840`), `#gvg-5` (`1560034671440568461`), and `#gvg-plan-check-the-pins` (`1473409046454337607`). None was enabled automatically.
- Officer roles/users. Candidates include `Central Committee` (`1474839683589476533`) and `endgame planning` (`1490614663950635008`). Discord Administrator/Manage Guild permission is the default officer fallback and can be disabled in the integration row.
- Gym ID and explicitly delegated admin profile ID, server-side backend configuration, and a running process/host. The service key is available in the existing local seed file but is read only after explicit local opt-in.
- Officer-run `/gvg link` mappings for real Discord users to canonical roster slugs. No mapping is guessed from names.

No slash commands have been registered, worker started, or Discord messages sent. Migration tests use fake guilds/identities and roll back all fixtures.

## Validation results

- 13 bot unit tests passed.
- Discord bridge SQL integration passed in a rolled-back transaction, including null/wrong channel denial, ownership, officer operations, delegated-identity restoration, interaction replay, correction audit, and browser/anonymous privilege denial.
- Existing battle-plan SQL integration passed after the new migrations.
- New migrations applied to local Supabase; no real integrations, identity mappings, or reports were provisioned.
- Read-only Discord application/guild/channel/role discovery succeeded. Bot dependency audit reported zero vulnerabilities at install.
- Startup intentionally fails closed while integration settings are missing. Registration and configuration remain preview-first scripts with explicit --apply.

## Local configuration update ? 2026-11-22

User requested filling the reporting channel, gym and delegated profile IDs. Updated ignored bot/.env with verified #ticket-tracker-pls-send (1556194739613859840), existing local Gauntlet Gym (7699f4c8-393f-4f81-8cfb-12ee8a928067), and existing GVG Admin profile (c6b138d6-5b96-418f-8b00-1fb660527596). Verified the channel belongs to the configured Discord guild via read-only API. The reporting profile is a backend planner identity, not a Discord user ID. Existing local-backend opt-in was already enabled. No channel messages, command registration, integration enablement or worker startup performed by this configuration update.

## User-requested ping ? 2026-11-22

Added `/gvg ping user:<Discord member>`, posting the exact phrase `bonk stop being lazy` with a public mention of the selected user in the approved reporting channel. The existing backend context verifies enabled guild/channel authorization before posting. Private acknowledgement is completed first, so the public follow-up does not inherit ephemeral visibility. All other command replies stay private; only the target user can be mentioned. Tests cover the command schema, exact public payload, allowlist/backend denial, invalid/injected targets, and failed-send handling. All 17 bot tests passed; no test message was sent to a real user.

Deployment for ping update: upserted the guild-scoped /gvg command and verified the registered ping/user option by read-only API. Restarted the verified existing worker (old PID 22012); replacement worker PID 48660 connected successfully as rampardos#7338. It runs hidden with stdout/stderr under exports/rampardos-worker.*.log. No actual user was pinged during verification.

## Server-wide /gvg ? 2026-11-22

User requested /gvg from anywhere. Enabled every channel/thread within MastersOfDiscord - Gym, using explicit RAMPARDOS_ALLOW_ALL_CHANNELS=true in ignored bot/.env and allow_all_channels=true on the existing enabled backend integration. Added a matching schema migration and startup policy comparison; channel IDs remain available for restricted mode. Guild scope, player ownership and officer permissions are retained. Twenty unit tests and rolled-back Discord bridge integration tests pass, including other channels, threads, wrong guild, null channel, and unchanged officer privileges. Restarted the existing worker; replacement PID 68428 connected successfully. Verified read-only backend access through a real channel outside the old allowlist. No messages or pings were sent while verifying.

## Runtime ownership ? 2026-11-22

User explicitly instructed that they will run the bot. Stop only the background worker started by Codex (last known PID 68428), and do not launch or restart the bot in future work. Implement/test changes without running the worker; provide the user with registration/restart instructions when needed. Do not stop user-started workers.

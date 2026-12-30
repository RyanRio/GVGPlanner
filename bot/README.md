# Rampardos Discord bot

A separate server process for the planner. It answers slash commands in one Discord server and reads and writes the planner's database through its own functions. What the commands do is in [COMMANDS.md](COMMANDS.md).

- It doesn't read ordinary messages and doesn't need the Message Content intent.
- Starting it registers no commands and sends no messages. Pings an officer scheduled with `ping_online` go out later (it looks for due ones every minute).
- Only the gym admin runs it. Coding agents implement and test changes, then hand over the commands to register and restart; see `CLAUDE.md`.
- Everything it keeps on disk is in `bot/state/` (gitignored): daily logs in `logs/rampardos-YYYY-MM-DD.log` with the reason for each failed command and ping, screenshots, purposes, Samuel's entries and the datamine date. Logs never include credentials.

## Local setup

1. Install Node 22.12 or newer (23.6 or newer for `/compare`, `/rotation` and for `/gvg build` to read PoMaTools links), then run `npm --prefix bot install` from the repo root. For grid checks, also run `npm.cmd run battle:data` once (and after BattlePlanner updates).
2. Apply the planner and Discord bridge migrations: `npx supabase migration up --local`.
3. Copy `bot/.env.example` to `bot/.env` (ignored by Git). Fill in the gym ID and delegated admin reporting profile ID. Set `RAMPARDOS_ALLOW_ALL_CHANNELS=true` to use every channel/thread in this server, or provide explicit reporting channel IDs for restricted mode. The discovered application/guild IDs are already shown in the example but must be copied to the ignored file before use.
4. Provide `RAMPARDOS_TOKEN` as a process environment variable. On Windows the worker also reads the existing **User** environment variable directly, so newly created variables need no token copy into a file or frontend.
5. Provide a Supabase URL and service-role key **only in the server process**. Local development can explicitly set `RAMPARDOS_USE_LOCAL_SUPABASE=true` to read the repo's existing ignored `.env.seed.local`; this is not enabled automatically. For remote hosting, use the remote backend URL and its server-side secret store.
6. Run `npm --prefix bot run discover` for read-only application/guild/channel/role discovery and, when backend credentials are configured, gym/admin profile candidates. It never prints tokens or service keys.
7. Run `npm --prefix bot run doctor`. Review `npm --prefix bot run configure` (preview), then `npm --prefix bot run configure -- --apply --enable` to save and enable the reviewed guild/channel configuration.
8. Review `npm --prefix bot run register` (preview). Run `npm --prefix bot run register -- --apply` to upsert the guild-scoped `/help`, `/gvg`, `/datamine`, `/compare`, `/rotation`, `/samuel` and `/summon` commands and the **Report GVG run** message menu. Existing unrelated commands are preserved. The bot invite must include the application-command scope.
9. Start with `npm --prefix bot start`, or let Windows keep it running (see "Automatic start and updates"). Leave that server process running; GitHub Pages cannot host the bot or reach a database running only on your PC from another host.
10. In an approved reporting channel, a guild officer uses `/gvg link` for each player. An officer is an explicitly allowed user, an allowed role, or (by default) a user with Discord Administrator/Manage Guild permissions. Unmapped members cannot submit reports.

`configure` without `--enable` saves a disabled integration. Disabling the backend integration stops all bot data access even while the worker is connected. Changes to the local channel list require matching backend reconfiguration before startup. A configured guild is always required. Restricted mode requires a channel allowlist; server-wide mode must be explicitly enabled in both the worker configuration and backend integration.

## Reading screenshots

`/gvg run` with a screenshot needs Python and Tesseract on the bot machine.

```powershell
winget install UB-Mannheim.TesseractOCR
python -m pip install pillow numpy
python bot/screenshot_reader.py bot/test/fixtures/screenshots/falkner.png
```

The reader finds `C:\Program Files\Tesseract-OCR\tesseract.exe` automatically; otherwise set `RAMPARDOS_TESSERACT`. Set `RAMPARDOS_PYTHON` if Python isn't `python` on PATH. Without Python/Tesseract, screenshots are refused with a hint to type `hp:` instead. Reader regression tests: `python -m unittest discover -s bot/test -p "test_*.py"` (fixture screenshots in `bot/test/fixtures/screenshots/`, git-ignored because they can show players' in-game names).

## Updating by hand

```powershell
git pull
git submodule update --init vendor/battleplanner
npm.cmd run battle:data                            # GVGPlanner's command, not BattlePlanner's update:data
npm.cmd --prefix bot run register                  # preview; add -- --apply when commands changed
npm.cmd --prefix bot start                         # after stopping the old one
```

Apply new database migrations before starting a version that needs them. The bot stops when the computer restarts or the program that started it closes.

## Automatic start and updates (Windows)

> Off since it was built (December 2026): the gym updates the bot by hand. This section is for whoever turns it on.

A scheduled task, **Rampardos bot**, runs at sign-in and every 15 minutes under your own account. It starts the bot if it isn't running and puts new commits on `main` live. **Anything merged to `main` goes live by itself**, usually within 20 minutes.

```powershell
npm.cmd --prefix bot run auto -- install     # stop a bot you started by hand first
npm.cmd --prefix bot run auto -- status
npm.cmd --prefix bot run auto -- stop        # turn the bot off; it stays off, also after a reboot
npm.cmd --prefix bot run auto -- start
npm.cmd --prefix bot run auto -- run         # check now
npm.cmd --prefix bot run auto -- uninstall   # remove the task; a running bot keeps running
```

- It never changes the folder you work in. The code runs from two copies in `bot/state/auto/` (`a` and `b`), cloned from GitHub. Settings still come from `bot/.env`, and purposes, Samuel's entries, the datamine date and logs stay in `bot/state/`.
- A new version is downloaded, built and tested (`npm test`) in the idle copy while the bot keeps running. Then the bot is switched over, which takes a few seconds. If the new version doesn't connect within a minute, the previous one is started again. A failing commit is tried 3 times.
- Commands are registered with Discord only when their definitions changed.
- Database migrations are never applied. A version that adds one is held until you apply it to the hosted project and use `run --migrations-applied`.
- Only one bot runs per computer: a second copy stops itself at startup. (Bots from before this feature don't take part in that check, so stop an older one before installing.) While a bot you started by hand is running, the task leaves it alone and doesn't update.
- What it did is in `bot/state/auto/auto.log`. Code: `bot/src/auto-update.mjs`, `bot/src/instance.mjs`.

## Backend trust boundary

`20261121050000_discord_reporting_bridge.sql` adds private integration, identity-link, and Discord-event audit tables. Browser/member/anonymous roles have no access. Only a trusted service-role worker can call the Discord bridge RPCs.

The bridge checks enabled guild, exact channel, verified interaction actor/roles/permissions, gym membership, linked player ownership, and officer privileges before delegating to the existing report RPC. Its delegated profile must be a planner admin. The existing planner currently has one-gym context semantics; a multi-gym hosted service needs its own gym-aware auth model before expanding this worker across gyms.

Every accepted write stores the Discord interaction ID, guild, channel, verified actor ID, payload, report ID, and revision in the same transaction as the core report history. Retried interaction IDs return the original revision; reusing an interaction with different content is rejected. Stable UUIDs prevent duplicate new attempts/reports. No report is acknowledged as saved until the database confirms it.

## Checks

```powershell
npm --prefix bot test
Get-Content -Raw bot/test/discord-bridge.integration.sql | docker exec -i supabase_db_gvgplanner psql -U postgres -d postgres -v ON_ERROR_STOP=1
Get-Content -Raw bot/test/availability.integration.sql | docker exec -i supabase_db_gvgplanner psql -U postgres -d postgres -v ON_ERROR_STOP=1
Get-Content -Raw bot/test/builds-teams.integration.sql | docker exec -i supabase_db_gvgplanner psql -U postgres -d postgres -v ON_ERROR_STOP=1
Get-Content -Raw bot/test/gear-sets.integration.sql | docker exec -i supabase_db_gvgplanner psql -U postgres -d postgres -v ON_ERROR_STOP=1
```

Integration fixtures roll back. Tests cover income/accounting parity, report IDs, correction revisions, ambiguous/repeated assignments, impersonation rejection, private acknowledgements, guild/channel authorization, identity links, interaction idempotency, officer overrides, and both audit histories.

`npm --prefix bot run preview [-- <part of a name>] [--as ann|officer|guest|stranger] [--before]` shows the bot's answers as Discord does on a computer and a phone, without Discord: the real handler with a made-up gym (`bot/preview/`). Pictures and HTML go to `exports/bot-preview/`, and anything Discord would refuse is listed. Add a new card or form to `bot/preview/scenes.mjs`; the tests check every scene against Discord's limits.

`preview:local` and `preview:play` do the same against a local database with an invented gym: [REHEARSAL.md](../docs/REHEARSAL.md).

`npm --prefix bot test` also covers code the bot shares with the site. The bot loads files from `shared/` and `src/lib/` with Node's own type stripping, so an import of a value there needs its `.ts` ending. Run the bot's tests, with battle data generated, after any change to those folders.

## Adding a command

Discord allows 25 subcommands and 8,000 characters for one command, and `/gvg` is close to both. New commands should be top-level, like `/compare`. Definitions are in `src/commands.mjs`, answers in `src/handler.mjs`. Name the command in [COMMANDS.md](COMMANDS.md); `npm.cmd run test:docs` checks that.

Reference: [Discord application commands](https://docs.discord.com/developers/docs/interactions/slash-commands), [private replies](https://discordjs.guide/legacy/slash-commands/response-methods).

# GVGPlanner: guide for coding agents

What this is and which guide covers what: [README.md](README.md). Where code belongs and what has gone wrong before: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The gym's rules for planning: [docs/PLANNING-RULES.md](docs/PLANNING-RULES.md).

## Rules
- The Rampardos Discord bot (`bot/`) is run by the user. Never start, stop, or restart it; never register slash commands or send Discord messages. Implement and test, then give the user the restart or register commands.
- Never print or copy secrets (`.env*`, `bot/.env`, `RAMPARDOS_TOKEN`, service-role keys).
- `mastersofdiscord/` holds real gym members' rosters. Keep it local; never publish it. This repository is public: no member names, rosters or Discord ids in docs, tests or examples.
- Integration SQL tests must roll back. Bulk and planner writes stay preview-first (`--apply` is explicit).
- Never change or delete a saved rotation unless asked; save a new one ([docs/SAVE-ROTATIONS.md](docs/SAVE-ROTATIONS.md)), only with `rotation-save`, never with hand-written rows.
- A pair is its SyncPairsTracker id, never its display name. Store the id, with a label for the screen.
- Which pairs exist, and their type, role, themes and dates, comes from Brybry's data through BattlePlanner's `pair-catalog.json`. Ids, names, icons and tags come from SyncPairsTracker. More: [docs/GAME-DATA.md](docs/GAME-DATA.md).
- A member can refresh their roster without losing its history.
- Permissions live in the database. Anything new that guests can read has to respect a private Gym Battle: [docs/ACCESS.md](docs/ACCESS.md).

## Website
- Members should see little text: what to do and the figure, not how it was worked out. Explanations go in a `DevNote`, and an empty section shows nothing.
- Phones matter as much as desktops. Check both widths after a change.

## Checks
- `npm.cmd test` runs every test in about 3 minutes; `test:<area>` in `package.json` runs one area. The game data tests need both submodules and `npm.cmd run battle:data`.
- `npm.cmd --prefix bot test` after changes in `bot/`, `shared/` or `src/lib/`, with battle data generated: the bot loads those files too.
- `npm.cmd run build` checks the types.
- Debug scripts and screenshots go in `exports/` (gitignored), not in the repository's root.

## Documentation
- One guide per subject in `docs/`, listed in the README. Change it with the code, in the same pull request. `npm.cmd run test:docs` checks links, named files, scripts and commands.
- Write how things are now. Who decided what and when, finished plans and test results belong in the pull request.
- A new bot command goes in `bot/COMMANDS.md`, a new command of the tool in its help and `docs/AGENT-CLI.md`.

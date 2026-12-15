# Sync grid editor and Discord Activity

The sync grid editor is a visual editor for a pair's sync grid. It is an SVG hex map that you can pan and zoom, with touch support. It runs in two places:

- **On the website.** `src/SyncGridEditor.tsx` is a component for the Teams › Builds editor.
- **In Discord**, as an Activity. `activity.html` loads it inside Discord's activity iframe on desktop, web and mobile. Members edit their own builds there, and officers edit anyone's. The permissions are the same as the bot's `/gvg build`.

## What the editor does

- It draws the pair's grid from the shipped battle data (`public/battle-data/pairs/<id>.json`). Each cell has cube hex coordinates `x, y, z`, plus `energyCost`, `orbCost`, `requiredMoveLevel` and `abilityId`. These come from BattlePlanner's structured pairs, so `build-battle-data.mjs` needed no change.
- Cells are coloured by kind: stat, move power, accuracy, passive skill, move effect and new move. A selected cell gets a filled hex with a heavy outline. A free cell (0 energy, always on) has a dashed outline. A cell that is locked by move level is faded.
- Tapping a cell selects or removes it. Switch to **Tap inspects** to read cells without changing the grid. The detail panel shows the effect text, using the passive descriptions from `mechanics.json`. It also shows the cost, the move level the cell needs, and why the cell can't be added yet.
- The rules are in `shared/sync-grid.mjs`. They match BattlePlanner's `validateGridSelection`, and `npm.cmd run test:sync-grid` checks that against the engine:
  - The energy limit is **60 + 2 × move level**. Superawakening adds no energy, which is also how the engine works.
  - A selected cell must connect to the free cells around the center through active cells.
  - A cell is locked until the pair reaches its required move level.
  - Adding a cell is refused, with a reason, if the cell is locked, costs too much, or isn't next to an active cell.
  - Removing a cell also removes the cells that were connected only through it.
- The toolbar has an energy bar with the remaining energy, plus **Undo**, **Clear** and **Fix**. Fix prunes cells that break the rules, for example after you lower the move level.
- **PoMaTools links** can be imported and exported. `encodePomaToolsSnapshot` is the inverse of BattlePlanner's `decodePomaToolsSnapshot`. Real PoMaTools links decode and then re-encode byte for byte, and that is tested. Exported links carry the build's level, potential, move level, superawakening, EX role and lucky skill. Gear is written as PoMaTools' fresh-pair defaults, because GVGPlanner's gear model is different. An EX pair is written as rarity 6.

## Architecture

```
Discord client ──iframe──> https://<app id>.discordsays.com/  (Discord proxy; URL mapping "/" -> the Worker host)
   activity.html (src/activity/)                                 relative URLs only, so every request stays in the proxy
     1. GET  /api/activity/config              -> { clientId }
     2. sdk.ready(); sdk.commands.authorize({ scope: identify, guilds.members.read }) -> code
     3. POST /api/activity/token { code }      -> Worker exchanges the code with DISCORD_CLIENT_SECRET -> access_token
     4. sdk.commands.authenticate({ access_token })
     5. GET  /api/activity/session[?member=]   ┐ Authorization: Bearer <token>, X-Discord-Guild, X-Discord-Channel
        POST /api/activity/builds { build }    ┘
                                                Cloudflare Worker (worker/index.ts, worker/activity-api.ts)
                                                  GET /oauth2/@me                        token is for this app; user id; scopes
                                                  guild == DISCORD_GUILD_ID
                                                  GET /users/@me/guilds/{guild}/member   roles (from Discord, never the client)
                                                  Supabase RPC as the service role:
                                                    read_discord_activity_context(...)   (migration 20261214060000)
                                                    save_discord_member_build(...)       (the bot's own write function)
```

- **Permissions are the bot's.** Both database functions start with `require_discord_context`. It checks:
  - the guild is enabled;
  - the channel is approved;
  - whether the user is an officer, by user id or role;
  - the user's roster link.

  `save_discord_member_build` then lets members change only their own builds, and officers change anyone's. Standard builds remain website-only. Reads follow the website: everyone can see every player's builds.
- The browser never talks to Supabase. The client secret and the service-role key exist only as Worker secrets.
- Verified tokens are cached for 60 s per isolate, keyed by a SHA-256 hash of the token. Errors never echo tokens, ids or database details. Only the planner's own exception messages are passed through, such as "You can only change your own builds".
- **Routing.** `wrangler.jsonc` is now a Worker with assets. `assets.run_worker_first` sends only `/api/activity/*` and `/` to the script, so every other path is served straight from `dist/`, as before. For `/`, the script returns `dist/activity.html` when Discord's launch parameters (`instance_id` and `frame_id`) are present, and passes through to the assets otherwise. The main site behaves exactly as before.
- Vite builds two pages: `index.html` (the planner) and `activity.html`. The activity loads the BattlePlanner engine and battle data lazily, from the same `/battle-data/` files.

### Files

| File | What |
| --- | --- |
| `shared/sync-grid.mjs` (+ `.d.mts`) | Grid rules, toggling, pruning, hex layout, cell text, PoMaTools encoder and decoder. The bot can use it too. |
| `src/SyncGridEditor.tsx`, `src/lib/sync-grid-text.ts` | The editor component and the passive description loader. |
| `src/styles.css` (appended block) | `.sg-*` editor styles and `.activity-*` shell styles. |
| `activity.html`, `src/activity/*` | The Activity page: SDK sign-in (`discord.ts`), API client (`api.ts`), UI (`ActivityApp.tsx`). |
| `worker/index.ts`, `worker/activity-api.ts`, `tsconfig.worker.json` | The Worker. |
| `supabase/migrations/20261214060000_discord_activity.sql` | `read_discord_activity_context` (service role only). |
| `bot/src/activity-entry.mjs`, `bot/src/register-activity.mjs` | The entry point command definition, its registration, and the button helper. |
| Tests | `scripts/lib/sync-grid.test.ts`, `scripts/lib/activity-api.test.ts`, `bot/test/activity-entry.test.mjs`, `worker/test/activity-context.integration.sql`. |

## Setup (the gym admin does this; names only, never values)

The Activity uses the **same Discord application as Rampardos**, so `DISCORD_CLIENT_ID` is the bot's application id.

### 1. Supabase (hosted)
Apply migration `20261214060000_discord_activity.sql`, in the same way the other migrations reach the hosted project.

The gym's Discord integration row (`gym_discord_integrations`) already lists the approved channels and the officers. The activity uses that row. Two things to check:
- The channel the activity runs in must be approved, or `allow_all_channels` must be on. This includes a voice channel if you launch it there.
- Officers must be listed by **user id or role** (see the limits below).

### 2. Discord developer portal (the Rampardos application)
1. **Activities › Settings**: enable Activities. Under supported platforms, tick Web, iOS and Android.
2. **Activities › URL Mappings**: add one root mapping. **Prefix** `/`, **Target** the Worker's host without `https://`. That is either `gvgplanner.<your-subdomain>.workers.dev` or the custom domain the site already uses. You need no other mappings, because the page, the battle data and the API are all on that host.
3. **OAuth2**:
   - Copy the **Client Secret** for step 3. Use Reset Secret only if you don't have it, because resetting invalidates the old secret.
   - Add the redirect `https://127.0.0.1`. The Embedded App SDK's authorize flow requires one registered redirect, but this one is never visited.
4. **Installation**: the app is already installed in the gym server as Rampardos, with `applications.commands`, so nothing changes here.
5. **Entry point**: when Activities are enabled, Discord creates a default **Launch** entry point command. To give it the name `/grid` and the planner's description, run:
   ```powershell
   npm.cmd --prefix bot run register-activity              # preview
   npm.cmd --prefix bot run register-activity -- --apply   # edits the existing entry point (global command; sends no messages)
   ```
   Your guild `/gvg` commands are not touched. To get the "Open grid editor" button on the build card, see the bot integration section below.

### 3. Cloudflare (Worker secrets)
From the repo root, run each command and paste the value when prompted. The values never go into files in the repo.
```powershell
npx wrangler secret put DISCORD_CLIENT_ID          # the Rampardos application id
npx wrangler secret put DISCORD_CLIENT_SECRET      # OAuth2 client secret
npx wrangler secret put DISCORD_GUILD_ID           # the gym server id (same as RAMPARDOS_GUILD_ID)
npx wrangler secret put SUPABASE_URL               # hosted project URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY  # service-role / secret key (same kind the bot uses)
npm.cmd run build
npx wrangler deploy
```
If Cloudflare builds the site from Git, its deploy command already runs `wrangler deploy` with this `wrangler.jsonc`, so the Worker ships with the next deploy. The secrets still have to be set once.

## Integration points (not wired yet)

### Website: `src/BuildManager.tsx` › `BuildEditor`
Replace the `GridMap` block with the component. The block is the paragraph with the energy text, `<GridMap …/>` and the `grid-legend` div. The editor has its own PoMaTools import and export, so remove the old "PoMaTools link" input and "Import link" button as well. Otherwise, an import from the old input would not reach the editor, which keeps its own selection.
```tsx
import SyncGridEditor from "./SyncGridEditor";
// …inside BuildEditor, where `kit && pair`:
<SyncGridEditor key={`${b.id}:${pair.id}`} kit={kit} pair={pair} initialSelection={b.gridCellIds} moveLevel={effectiveMoveLevel}
  linkBuild={{ level: b.level, potential: b.potential, superawakening: b.superawakening ?? progress?.superawakening ?? 0,
    isEx: b.isEx ?? progress?.isEx ?? false, exRoleUnlocked: b.exRoleUnlocked ?? progress?.exRoleUnlocked ?? false, luckySkillId: b.luckySkillId }}
  onChange={(ids) => set("gridCellIds", ids)}
  onImportLink={(slot, link) => setB((prev) => ({ ...prev, gridLink: link, gridCellIds: slot.cellIds,
    moveLevel: Math.min(5, Math.max(1, slot.moveLevel)) as MoveLevel, superawakening: Math.min(5, slot.superawakeningLevel) as Superawakening,
    potential: slot.potential, level: slot.level, ...(slot.exRoleEnabled ? { isEx: true, exRoleUnlocked: true } : {}),
    ...(slot.luckySkillId ? { luckySkillId: slot.luckySkillId } : {}) }))} />
```
The props are `kit`, `pair`, `initialSelection`, `moveLevel` and `onChange`, plus the optional `linkBuild`, `onImportLink` and `readOnly`. `initialSelection` is read only on mount, so change the `key` to reset the editor. The old `.grid-node` and `.grid-map` CSS can go once `GridMap` is removed.

### Bot: "Open grid editor" button on the `/gvg build` card (`bot/src/builds.mjs`)
A `LAUNCH_ACTIVITY` response (type 12) must be the interaction's first response, so don't defer or reply before it. Discord passes no data to the launched activity. The activity opens on the user's default build, and they can pick another build there.
```js
import { launchGridEditor, OPEN_GRID_EDITOR_LABEL } from "./activity-entry.mjs";
// buildCard(): the edit row already has 5 buttons, so add a row of its own (after the edit row, before `last`):
if (b) rows.push(new ActionRowBuilder().addComponents(button("act", b.id, OPEN_GRID_EDITOR_LABEL, ButtonStyle.Primary)));
// component(): first thing after `const { action } = parsed;`
if (action === "act") { await launchGridEditor(interaction); return; }
```
Restart the bot after that change. No command re-registration is needed for a button.

## Local testing
- **Editor only, without Discord**: run `npm.cmd run build` and then `npx wrangler dev --port 8799`. Open `http://127.0.0.1:8799/activity?demo=<pair id>&ml=<1-5>`. The pair id can be a GVGPlanner or BattlePlanner id, for example `10091900000`. In this preview nothing is saved. `npm.cmd run dev` also serves `/activity.html?demo=…`, but without the API. `exports/sync-grid-check.cjs` runs the desktop and mobile checks against that URL.
- **Worker with secrets**: put the five names above in `.dev.vars`, which is gitignored. Point `SUPABASE_URL` and the service key at local Supabase if you like. Then run `npx wrangler dev`.
- **Inside Discord**: Discord can only load a public HTTPS host.
  1. Expose `wrangler dev` with a tunnel, for example `cloudflared tunnel --url http://127.0.0.1:8787`.
  2. Temporarily set the root URL mapping to the tunnel host.
  3. Launch from the App Launcher.
  4. Set the mapping back afterwards.
- Tests:
  - `npm.cmd run test:sync-grid` covers engine parity and PoMaTools round trips.
  - `npm.cmd run test:activity` covers the Worker: token exchange, verification, permission pass-through and routing, with Discord and Supabase mocked.
  - `npm --prefix bot test` covers the entry point.
  - To run the SQL test against local Supabase, apply the migration first. The test rolls back.
    ```powershell
    Get-Content -Raw worker/test/activity-context.integration.sql | docker exec -i supabase_db_gvgplanner psql -U postgres -d postgres -v ON_ERROR_STOP=1
    ```

## Limits
- **Officers by "Manage Server" are not recognised in the activity.** A user token doesn't give the Worker the member's computed permissions, so the Worker passes permissions 0. Officers must be in the integration's officer user ids or officer role ids.
- **The channel id comes from the Discord client.** The Worker verifies the token, the gym guild, guild membership and the roles. The channel only selects which approved-channel rule applies, so spoofing it gains nothing beyond what the user could already do in an approved channel.
- In the activity you can edit the grid, the build's move level override, the name and the default flag, and create a build for a pair on the roster. Progress, gear and lucky skill stay on the website and `/gvg build`. Standard (gym) builds are website-only, as with the bot.
- Saving writes a fresh PoMaTools link into the build's `gridLink`.
- The first open downloads `mechanics.json` (about 1.9 MB, gzipped by Cloudflare) for the passive descriptions. After that the browser cache serves it.
- The activity needs a BattlePlanner build of the site, the same as the damage check. A pair with no battle data can't be edited.

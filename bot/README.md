# Rampardos Discord bot

This is a separate server process for the GVG planner. It uses guild slash commands; it does not read ordinary messages, need the Message Content intent, broadcast messages, or register commands on startup. Planner replies are private with mentions disabled. The exceptions are `/gvg ping` (a public reminder that mentions only the selected user), the fun commands `/samuel`, `/summon` and `/gvg pineapple` below, the **Share** buttons on a `/gvg build` card and on a report card (post that build or run, no mentions) and the officer-only plan posts below, including pings scheduled with `ping_online`, which the bot sends later (it checks for due ones every minute; nothing is sent at startup). Console output is also written to daily files in `bot/state/logs/rampardos-YYYY-MM-DD.log` (gitignored), including the reason for each failed command and ping. Logs never include credentials.

Implemented commands:

- `/gvg ping user:<Discord member>`: post `@member *head smash* stop slacking` in the approved reporting channel. It uses the same enabled integration/channel authorization and does not require a current challenge or roster link.
- `/samuel`: posts a random line and/or image that Samuel added (no mentions). Until Samuel adds something, it says so privately.
  - Samuel adds with `/samuel line:<text>` and/or `image:<file>` (PNG, JPEG, WebP or GIF, up to 10 MB; 100 entries at most). "Samuel" is whoever is linked to the roster id `samuelhm` with `/gvg link`.
  - `/samuel list:True` privately lists the entries with their numbers and `/samuel remove:<number>` deletes one; Samuel and officers can use both.
  - Entries are kept on the bot host in `bot/state/samuel/` (ignored by Git).
- `/gvg pineapple`: posts the conga rotation video link.
- `/summon user:<Discord member> [times] [reason]`: draws a summoning circle, a temporary `#summoning-<name>` channel under the `summoning-circles` category that pings the player once a minute, each time with a different rite from folklore or mythology. Anyone can use it, and anyone who can see the server's channels can watch.
  - It stops after `times` pings (default 5, at most 10), when the player presses **I have arrived**, or when the summoner, the player or an officer presses **Break the circle**.
  - The channel is deleted 10 minutes after it is stopped, or 30 minutes after the last unanswered ping. Its messages go with it.
  - A player can be summoned once an hour, and each summoner can have one circle going. Only the summoned player is mentioned.
  - A bot restart ends the pings; leftover circles are deleted an hour after they were opened. Only channels in that category with the circle's topic are ever deleted.
  - Needs **Manage Channels** and **Manage Roles**, like `/gvg channels`. Texts and limits: `bot/src/fun.mjs`.
- `/gvg purpose`: posts your purpose publicly (the image and/or text an officer set for you). Without one, it tells you privately.
- `/gvg set_purpose members:<names|all> [image] [text] [clear]` (officers): sets the purpose of one or more players. `members` takes roster names or ids separated by commas (autocomplete completes the last name), `@mentions` of linked players, or `all` (every active member). Each set replaces the old purpose; `clear:true` removes it. The bot downloads the image right away (Discord attachments, PNG/JPEG/WebP, ≤10 MB) and keeps it under `bot/state/purposes/` with `purposes.json` (ignored by Git; override with `RAMPARDOS_PURPOSE_DIR`), so purposes live on the bot host, not in Supabase.

- `/gvg plan [day] [from] [to] [leader] [mine] [post] [ping] [ping_online] [leader_pings] [leader_channels] [channel]`: the day's open attempts grouped by circuit/leader, as cards, with what each attempt plays. Mentions stand above the card, because Discord doesn't ping from inside one. Private preview by default; `leader:` (autocomplete: name, slot or weakness) limits it to that leader's battles, for previews, posts, pings and `leader_pings` (only that leader's channel); `mine:true` shows only your own attempts (private); officers can `post:true` publicly and add `ping:true` to mention only linked players with attempts that day. Unlinked players are listed back privately. `ping_online:true` mentions only players who are on now (or have no timezone) and schedules a ping for each of the others at the start of their next online window from their availability (if it starts before that event day ends; otherwise they are pinged now). A scheduled ping goes to the channel the plan was posted in and lists that player's attempts; it is dropped if they report all of them first, if the bot was offline for more than 3 hours past its time, when a new `ping_online` post replaces it, or when the plan is saved again (every pending ping for the challenge is dropped as `outdated`, so nobody is pinged with an old plan; post again to reschedule). Pings are stored in `gym_discord_scheduled_pings`, so they survive restarts. Each delivery is logged with its result (`sent`, `skipped`, `expired`, or `failed` with the reason). Officers can add `channel:circuits-1-to-3` to post into that channel under the challenge's category (e.g. `gvg-5`), creating it if needed; plan channels inherit the category's access. `leader_pings:true` (officers) first updates the leader channels exactly like `/gvg channels apply:true` (so everyone now planned on a leader can see its channel), then posts the plan without mentions, then posts each leader's own assignments in its leader channel, mentioning that leader's linked players. With `ping_online`, players who aren't on yet get their scheduled ping in their leader channels instead. `leader_channels:true` (officers) does the same leader-channel update and per-leader posts but mentions nobody, and skips the full plan post unless you add `post:true` (or `channel:`). Leader channel posts (and scheduled pings there) also show each attempt's saved-team notes from the team library on a `↳` line under it; the team is the one named in the attempt's notes, else the saved team its pairs match. The full plan post leaves them out to stay short.
- `/gvg channels [apply] [category]` (officers): creates/updates the challenge category (`gvg-5`, from the challenge name) with one private channel per leader, e.g. `#brock-fighting`. Each is visible to the bot, the officer roles and every linked player with a planned attempt or a reported run on that leader; re-running adds new contributors and removes players no longer on that leader (other member overrides on those channels are replaced). Preview by default; `apply:true` makes the changes. Players who aren't linked are listed so an officer can `/gvg link` them. The bot needs the **Manage Channels** and **Manage Roles** permissions in the server for this.
- `/gvg run leader:<name> hp:41/23/33` (or `cleared:true`): report your run. With no options it shows a button per job you can play now. `leader` is picked by name (your open runs are listed first) and can be left out when you have exactly one run open. The circuit (the leader's open one), your planned attempt, its tickets and the day are filled in; a private **confirm card** shows what was matched and nothing is saved until **Confirm & save**. Or attach the results `screenshot` instead of typing HP. Other options: `skipped:true` (a planned run you won't do: 0 tickets), `purpose` (setup/attack when both are planned there, or for an unplanned run), `tickets` (if different from the plan, e.g. an extra ticket), `circuit`, `score`, `notes`, `player` (officers reporting for someone) and `day` (only if the plan has no event start).
- **Run context** (saved with the report, to compare the engine's calculated damage with recorded damage later): the card shows *Setup before this run* (yes when a setup is already reported on that battle; the **Setup before** button flips it, or pass `setup_before:`), the **cheer** (the player read from the screenshot, or `cheer:` picked from the roster; their cheer pair is taken from their roster when there is only one Pair Catalog *Cheer* / saved cheer-team pair, else picked from a dropdown) and an optional **rotation** (`rotation:` or the **Add rotation** button). None of these are required. The planner's report editor has the same fields (plus a saved simulation as the rotation).
- `/gvg run … compare:true`: the confirm card also compares the run's damage per ticket with earlier completed runs on that leader (any circuit, in absolute HP, so circuits with different HP and points compare fairly). It uses the team of the attempt picked on the card (a saved team matches with its alternates; otherwise the exact pairs), preferring runs with the same ticket count, and shows the score that rate would give at this circuit. It lists the run's damage per enemy; an enemy killed in a run only gives a minimum for that enemy (`≥X (killed)`, overkill is lost), while the enemies that survived the same run count exactly. Totals come from runs where nothing died; when this run's sides died, or earlier totals are only minimums, it compares center damage per ticket (from runs the center survived) and shows total alongside. Tentative runs are left out of the reference: unplanned runs (no planned attempt or opening-lineup step) and runs whose score and HP drop disagree by more than 5% of the circuit's full HP. With no runs of that team on the leader it uses the team's runs from the most recent earlier challenge that has some (labelled, e.g. `from No. 5`), then the leader's other teams; with no runs on the leader at all it says so. Damage comes from the score when read, else from the drop since the last reported HP.
- Tentative runs are still saved: the confirm card and the receipt say `⚠ Tentative (unplanned run)` or `(score says X, HP drop Y)`, and the planner's Damage log marks them; they are left out of team damage, ticket ratios and projections.
- `/gvg next [player] [day]`: your tickets, attacks in progress and next jobs (with their automatic days), the ones you can play now first. A picture shows the first three jobs: leader, circuit, rule, whether it's your turn (else what it waits for) and the HP left, what to play (the planned rotation, the moves made for that battle, or what the attempt has to leave behind), notes, and a tile per pair with your progress and the build that's ready for you. The other jobs are listed as text.
  - **Report …** opens a form for that attempt (HP % left per enemy, tickets, a note), then the confirm card of `/gvg run`. Only for your own jobs.
  - **Moves: …** shows the planned rotation as text, like `/rotation`, only to you. A job that is only described by what it leaves has no such button.
  - **My reported runs** lists your runs of this challenge; picking one opens its report card.
  - The build is your own (★ default first). If none of yours has a grid, it's the gym's build, without the cells your move level can't use.
  - The dropdown opens a pair's build card, where **Make it mine** copies a gym build so you can change it.
  - **My jobs & builds**, a button on posted plans, leader channel posts and scheduled pings, privately shows the same to whoever presses it. It's only added in channels the bot answers in.
  - Without the battle data (`npm.cmd run battle:data`) the builds show without grids; without the picture library the answer comes as text.
- `/gvg tickets [player] [day]`: released/actual/pending tickets and event budget warnings.
- **Report cards**: a saved run, and every run opened from **My reported runs**, is a card with the HP left, the note and who goes next, with buttons to **Share in this channel** (public, no mentions), **Fix** (a form) and **Remove** (asks first; the planned attempt is then open again). Players can change their own runs, officers anyone's. Cards: `bot/src/run-cards.mjs`, `bot/src/embeds.mjs`.
- `/gvg correct report:<UUID> revision:<reviewed revision> ...`: the same by hand, for what the card's buttons don't cover: correct or void an existing result. Revision checking prevents stale overwrites.
- `/gvg link user:<Discord member> member:<roster>` and `/gvg unlink user:<Discord member>`: officer-only identity mapping. `guest:True` instead of `member` links someone who isn't in the gym: they can sign in on the planner and make their own builds, gear, teams and rotations (README, *Guest access*). `user_id:<Discord user ID>` instead of `user` reaches people outside the server. Display names are never treated as verified roster identities.
- `/gvg status`: current challenge, who you are here, and which command does what.
- **Apps → Report GVG run** (right-click a message with a results screenshot): same as `/gvg run` with that image, reported for the message's author (officers may do this for others).

### Datamine countdown and events

`/datamine` is its own command because `/gvg` is close to Discord's 8,000-character limit for one command. Replies are private unless you add `post:true`.

- `/datamine when [post]`: countdown to the next datamine, marked as an estimate, with the newest published version and the link.
- `/datamine events [show] [post]`: upcoming and running events (or `show:Scouts`), read from the release-date files of the two newest versions in the [public datamine](https://github.com/absolutelypm/pokemas-datamine) that have one. Cached for 15 minutes. It also links [Brybry's schedule](https://pokemon.brybry.ch/masters/programme.html), which the bot doesn't read.
- `/datamine remind on:<true|false>`: be mentioned in the reminder, for every later datamine until you turn it off.
- `/datamine set [date] [time] [note] [remind_in] [clear]` (officers): the expected date. `time` is in the officer's timezone from `/gvg timezone` (UTC without one); a date alone means 05:00 UTC, when game versions release. `remind_in` picks the channel where the bot posts at that time and mentions only the players who opted in. A new date reuses that channel. `clear:true` removes the date and the reminder.

The date and the opt-in list are kept on the bot host in `bot/state/datamine.json` (ignored by Git), not in Supabase. The reminder is sent once; it is dropped if the bot was offline for more than 3 hours past the time.

### Ideal damage comparison

`/compare pair1:<pair> [pair2 pair3 pair4]`: a picture of each pair's sync (or move) damage with everything prepared (best team, field, circles, buffs), against the 9,999,999 cap. Private unless you add `post:true`.

- `attack:Moves` compares every attack move of each pair instead of syncs, before and after the pair's own first sync.
- `sync_buffs`, `up_next`, `rebuff`, `gear`, `gear_stat`, `cheer` and `awakening` change what every pair gets; `team1`-`team4` set a pair's two partners, comma-separated.
- What is assumed: `docs/IDEAL-DAMAGE.md`. Pairs without a usual team take a few seconds each, because the bot searches for their best partners.
- Needs the `vendor/battleplanner` checkout and Node 23.6 or newer. Without the picture library (`npm --prefix bot install`) the answer comes as text.

### Rotations

`/rotation`: pick a folder, then one of its rotations (those for every Gym Battle, then the current one's). The gym's own folders, made on the site's Rotations tab, come first, then one per type; every rotation is in the one of its type and can be in any of the others too. Picking a rotation shows it as text, only to you; **Post in this channel** posts it for everyone. A chain such as a conga shows its first run and its next runs.

- The text is the site's *Copy as text*: a new line for every enemy attack, an empty line before each sync move, attacks by their first word, trainer moves as TM, and in brackets the Special, Physical or Sync Moves Up Next (SMUN, PMUN, SyMUN) a hit uses, with every pair at full investment.
- **Takes too long**, under a rotation and under a posted one: anyone picks the move (or the whole rotation) and can say how many seconds and why. It is recorded with the version they read (`gym_rotation_time_reports`, migration `20261225200000_rotation_time_reports.sql`) and listed on the site's Rotations tab. Nothing uses the times yet.
- Needs the `vendor/battleplanner` checkout, Node 23.6 or newer, and the migration `20261224220000_bot_reads_rotations.sql`. Without `20261224230000_rotation_folders.sql` there are only the folders per type.

### Builds and the team library

Both open a private card; nothing is posted publicly unless you press **Share**. Cards keep working after a bot restart and past Discord's 15-minute command window: every click reloads from the planner, and a build or team deleted meanwhile shows a short notice.

- `/gvg build pair:<pair> [member:<player>]`: your saved builds of a sync pair (the same builds as the planner's Teams › Builds; the damage check uses the ★ default). `pair` autocompletes your roster first (with its tracker build, e.g. `8EXR`), then every pair. Officers can add `member:` to open anyone's builds. The card shows move level / EX / EX role / superawakening (marked `(roster)` when the build follows the imported roster), level, potential, lucky skill, grid cells with their energy check, the PoMaTools link, gear (the member's default gear set with this pair's computed totals, any other sets chosen for teams, and the build's manual gear numbers) and notes. With several builds a dropdown switches between them (first 25).
  - The card has a picture of the sync grid with what each cell does, and the totals. A build saved without a PoMaTools link gets one made from its grid.
  - When none of the player's builds has a grid, the card shows the gym's build for the pair, fitted to their move level, and **Make it mine** saves a copy to change.
  - **Progress** (modal): move level, EX, EX role, superawakening (blank = follow the roster) and level/potential.
  - **Manual gear** (modal): the build's own gear numbers (Attack, Sp. Atk, move and sync damage %), used only where no gear set applies (a team set to "manual numbers", or a member with no default set). Gear sets are edited with `/gvg gear`.
  - **Grid** (modal): paste a PoMaTools link. The bot decodes it with BattlePlanner's own decoder (as the planner's build editor does), sets the grid cells, move level, superawakening, potential, level and EX role, and checks the grid's energy and connections. Blank clears the grid. If the bot host can't run BattlePlanner (no `vendor/battleplanner` checkout, no `public/battle-data` from `npm.cmd run battle:data`, or Node older than 23.6), the link is stored without being read and the card says why.
  - **Lucky skill** (dropdown), **Name & notes**, **Make default**, **New build**, **Delete** (asks first).
  - **Copy from…**: pick a gym-mate (or one of the other builds of this pair, gym builds included). The grid, lucky skill, gear, level and potential are copied; move level, EX, EX role and superawakening follow the new owner's roster.
  - **Share**: posts the build card publicly in the channel (no mentions).
  Members change only their own builds; officers change anyone's. Gym builds can be copied but are edited on the website.
- `/gvg gear [set|new] [slot kind type themes stats effects feather] [team] [default] [name] [member]`: your gear sets (the same as the planner's Teams › Gear). A gear set is the Bandana, Bracelet and Pin a team shares; the damage check uses the set chosen for the team, else your ★ default set, else the builds' manual numbers. Without `set`/`new` it lists your sets.
  - Type gear is always 3★ Lv 15: pick its type, or "the team's attack type" (filled in with the battle's weakness type). Skill gear: `themes` (1–3, autocomplete), `stats` (e.g. `Atk 80, HP 10`, multiples of 5 in the slot's range), `effects` (up to 3, autocomplete; `-` clears), optional `feather` (special feathers fix the themes and effects). Everything is checked against BattlePlanner's gear catalog before saving.
  - Examples: `/gvg gear new:Fire slot:Bracelet themes:Fire stats:Atk 80 effects:<pick> team:<team>`; `/gvg gear set:Fire slot:Bandana type:The team's attack type`; `/gvg gear set:Fire default:true`.
  - The card: a type-gear dropdown per slot (empty, team's type, 18 types), **Stats** (modal, skill gear only), **Name & notes**, **Make default**, **Teams…** (pick a team, then use this set / the default set / manual numbers for it), **Delete** (asks first; teams that used it fall back to the default), **New set**, **All sets**. Members change only their own gear; officers anyone's (`member:`).
  - `/gvg team` cards show the clicker's gear for that team and each pair's computed totals (Atk / Sp. Atk and the move / sync damage effects).
- `/gvg team [team] [slot pair alternates]`: the team library. Without `team` it lists every team (25 a page); with it, the card shows a picture of the team with your own pairs and builds, a dropdown to open one, the slots, alternates, notes and who can field it (active players owning every slot or an alternate, and who is missing one pair). Everyone can browse; only officers edit (the website allows only admins). Officers get **Edit slot N** / **Add slot** (modal: type the pair and comma-separated alternates by name; a blank pair removes the slot; ambiguous names are refused with the candidates) and **Name & notes**. Or use the options with autocomplete: `/gvg team team:<team> slot:2 pair:<pair> alternates:<a, b>` (`alternates:-` clears them) shows the change and saves only on **Save**. A team saved elsewhere since the card was drawn is not overwritten: refresh and redo the edit.

The database enforces the same rules (migration `20261214040000_discord_builds_teams.sql`: `save_discord_member_build`, `set_default_discord_member_build`, `delete_discord_member_build`, `save_discord_team_template`, service-role only, each re-checking the Discord actor like the other bridge functions). Saves are recorded as the integration's reporting profile. Pair identity is always the SyncPairsTracker id; typed names are only matched to find it. Logic: `bot/src/builds.mjs`, `bot/src/ready-build.mjs` (which build a member uses), `bot/src/jobs.mjs`, `bot/src/pair-tiles.mjs` and `bot/src/grid-card.mjs` (pictures), `bot/src/teams.mjs`, `bot/src/pairs.mjs`, `bot/src/battle-data.mjs`, with the shared pure parts in `shared/member-builds.mjs` (builds, gear, PoMaTools import) and `shared/team-fielding.mjs` (who can field a team), which the planner uses too.

### Availability

Each player has a timezone (an IANA place such as `America/New_York`, so daylight saving follows it), an optional note, and schedule entries in their own local time. Players change their own; officers can add `player:` to change anyone's. Anyone can view anyone's.

- `/gvg online [hours]`: who's **available** now (with their local time, until when, and tickets left today once the event has started), who's **maybe** on, who's **coming on** within `hours` (default 6), who's **away** and who has **no timezone** yet.
- `/gvg timezone [zone] [note] [player]`: set the timezone (type to search; `EST`, `AEST` and `UTC+8` also work) and/or the note (`-` clears it). With neither, shows the schedule.
- `/gvg free`, `/gvg busy` and `/gvg tentative` add an entry, with these options:
  - `date`: `today`, `tomorrow`, `12/4`, `Dec 4`, `12/4-12/6`, or `12/7+` for onward.
  - `days`: every day, weekdays, weekends, or one weekday.
  - `from` / `to`: `7am`, `13:30`, a range like `9am-5pm` in `from`, a duration like `2h` in `to`, or Discord timestamps (`<t:…:F>` for exact times, `<t:…:t>` for a time of day).
  - `all_day`, `note`, and `replace` (free and tentative only; replaces the usual windows of that kind).

  An entry needs a `date` or `days`. A start time without an end lasts 2 hours.
- `/gvg schedule [player] [remove]`: timezone, status now and every live entry; `remove` (type to pick) deletes one.
- `/gvg next` also shows the player's local time and current status.

**How a moment is resolved**
1. Undated free entries are the player's usual hours.
2. Dated free entries replace the usual hours for their day. Outside them that day, the player is unavailable.
3. Busy beats tentative, and tentative beats free.
4. Below all of that sits a default night in the player's own time: 10 PM–midnight tentative, midnight–6 AM away, 6–8 AM tentative. Any recorded free window overrides it.

**How it affects the plan's days**: attempts without a day only go on event days (24 hours from the event start) with some free, maybe or unscheduled time; the default night alone doesn't count. A day set by hand is kept and flagged. Players with no timezone or no live entries can be scheduled any day. `/gvg plan` previews name attempts with no suitable day.

Logic: `shared/availability.mjs` (`npm.cmd run test:availability`). Tables and Discord RPCs: migration `20261203020000_member_availability.sql`. Bulk import and a gym-wide view: `npm.cmd run agent -- availability` and `availability-import <file.json>` (preview; `--apply` saves; only previously imported entries are replaced).

### Run screenshots

The results screen gives the leader (header), circuit (base score = the circuit's clear points; the shared last tier resolves to that leader's lowest uncleared circuit), tickets, exact damage (score ÷ base × the circuit's combined HP) and HP % per unit (top card = center). The player comes from their Discord link and the day from the event start. The run is matched to the player's in-progress or next planned attempt on that battle (changeable on the card), otherwise saved as unplanned. Warnings appear on the card when the HP bars, score or last reported HP disagree.

The bot downloads the attachment (Discord hosts only, PNG/JPEG/WebP, ≤10 MB), saves a copy under `bot/state/screenshots/<challenge>/<date>/` (ignored by Git; override with `RAMPARDOS_SCREENSHOT_DIR`), and reads it with `bot/screenshot_reader.py`. No AI is involved: the reader finds the yellow header, teal score rows, orange score box and HP bars by colour, reads numbers with Tesseract OCR, and measures HP bars from their pixels to check the printed %. It handles cleared runs ("Complete"), cheers (the cheering player's name), other client languages (numbers and bars; leader names are then taken from the player's plan) screenshots with black side margins, and screens scrolled so a card is cut off. When the right side's card is cut off (a cheer pushes it down), its HP is estimated from the score and the last reported HP, or copied from the left side when those don't fit; it shows as `~` on the card and the report notes it.

Setup on the bot machine (Windows):

```powershell
winget install UB-Mannheim.TesseractOCR
python -m pip install pillow numpy
python bot/screenshot_reader.py bot/test/fixtures/screenshots/falkner.png
```

The reader finds `C:\Program Files\Tesseract-OCR\tesseract.exe` automatically; otherwise set `RAMPARDOS_TESSERACT`. Set `RAMPARDOS_PYTHON` if Python isn't `python` on PATH. Without Python/Tesseract, screenshots are refused with a hint to type `hp:` instead. Reader regression tests: `python -m unittest discover -s bot/test -p "test_*.py"` (fixture screenshots in `bot/test/fixtures/screenshots/`, git-ignored because they can show players' in-game names).

Each confirmed run also stores its score, damage, HP %, the screenshot's file name and (for right-click) the Discord message link in `gym_battle_run_evidence` (migration `20261201081209_run_submissions.sql`). Conversion logic lives in `shared/run-result.mjs` (tests: `npm run test:run-result`).

If no event start is saved in the plan (Battle Plan → Event settings → *Use datamine start*), add `day:1`–`day:7` to `/gvg run`. When a player has several attempts on the same battle, the card's dropdown picks which one the run was.

## Local setup

1. Install Node 22.12 or newer (23.6 or newer for `/compare`, `/rotation` and for `/gvg build` to read PoMaTools links), then run `npm --prefix bot install` from the repo root. For grid checks, also run `npm.cmd run battle:data` once (and after BattlePlanner updates).
2. Apply the planner and Discord bridge migrations: `npx supabase migration up --local`.
3. Copy `bot/.env.example` to `bot/.env` (ignored by Git). Fill in the gym ID and delegated admin reporting profile ID. Set `RAMPARDOS_ALLOW_ALL_CHANNELS=true` to use every channel/thread in this server, or provide explicit reporting channel IDs for restricted mode. The discovered application/guild IDs are already shown in the example but must be copied to the ignored file before use.
4. Provide `RAMPARDOS_TOKEN` as a process environment variable. On Windows the worker also reads the existing **User** environment variable directly, so newly created variables need no token copy into a file or frontend.
5. Provide a Supabase URL and service-role key **only in the server process**. Local development can explicitly set `RAMPARDOS_USE_LOCAL_SUPABASE=true` to read the repo's existing ignored `.env.seed.local`; this is not enabled automatically. For remote hosting, use the remote backend URL and its server-side secret store.
6. Run `npm --prefix bot run discover` for read-only application/guild/channel/role discovery and, when backend credentials are configured, gym/admin profile candidates. It never prints tokens or service keys.
7. Run `npm --prefix bot run doctor`. Review `npm --prefix bot run configure` (preview), then `npm --prefix bot run configure -- --apply --enable` to save and enable the reviewed guild/channel configuration.
8. Review `npm --prefix bot run register` (preview). Run `npm --prefix bot run register -- --apply` to upsert the guild-scoped `/gvg`, `/datamine`, `/compare`, `/samuel` and `/summon` commands and the **Report GVG run** message menu. Existing unrelated commands are preserved. The bot invite must include the application-command scope.
9. Start with `npm --prefix bot start`, or let Windows keep it running (see "Automatic start and updates"). Leave that server process running; GitHub Pages cannot host the bot or reach a database running only on your PC from another host.
10. In an approved reporting channel, a guild officer uses `/gvg link` for each player. An officer is an explicitly allowed user, an allowed role, or (by default) a user with Discord Administrator/Manage Guild permissions. Unmapped members cannot submit reports.

`configure` without `--enable` saves a disabled integration. Disabling the backend integration stops all bot data access even while the worker is connected. Changes to the local channel list require matching backend reconfiguration before startup. A configured guild is always required. Restricted mode requires a channel allowlist; server-wide mode must be explicitly enabled in both the worker configuration and backend integration.

## Automatic start and updates (Windows)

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

## Current deployment state

The existing Windows User token was verified by a read-only Discord API request for application `rampardos` (`1573966970397925427`), installed in `MastersOfDiscord - Gym` (`1472568350507794483`). No token was logged or copied to tracked files. No slash commands were registered, worker connected, or messages sent during implementation. The reporting channel allowlist, officer choices, and player links still need explicit setup.

Official references used: [Discord application commands](https://docs.discord.com/developers/docs/interactions/slash-commands), [command registration](https://discordjs.guide/legacy/app-creation/deploying-commands), [private interaction replies](https://discordjs.guide/legacy/slash-commands/response-methods).

Ping implementation completes the private deferred acknowledgement before sending a public follow-up, following the [Discord interaction response contract](https://github.com/discord/discord-api-docs/blob/main/developers/interactions/receiving-and-responding.mdx). Only the selected user ID is allowed in mentions; role/everyone mentions remain disabled. Re-register commands and restart the worker after code updates.

## Server-wide commands

`RAMPARDOS_ALLOW_ALL_CHANNELS=true` is enabled for the current server. It applies to all `/gvg` subcommands and autocomplete, including channels/threads outside the old reporting-channel list. The backend integration stores the matching `allow_all_channels` policy. Guild identity, integration enablement, player ownership, officer permissions and audit rules still apply. To return to a channel allowlist, set the flag false, configure the intended channel IDs, apply configuration, and restart the worker.

Runtime ownership: the user runs the worker. Coding-agent updates must not start/restart the bot or stop user-started workers. The scheduled task above is the exception: the user installs it and it restarts only its own copies.

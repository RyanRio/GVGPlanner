# Rampardos commands

What every command does. Setting up and running the bot: [README.md](README.md).

Replies are private and mention nobody, except where a command says it posts. "Officer" is a user or role on the integration's list or, by default, anyone with Discord's Administrator or Manage Server permission. Most commands need `/gvg link` first, which ties a Discord user to a roster member.

- `/help` (the same as `/gvg status`): who you are here and which command does what, with buttons for your jobs, reporting, today's plan, who's on and the rotations. Guests and people who aren't linked only see what they can use.

When something goes wrong on the bot's own computer, members read that this part isn't working and to tell an officer; officers also see the reason, and the log has it in full (`bot/src/errors.mjs`).

## Your jobs and runs

- `/gvg next [player] [day]`: your tickets, attacks in progress and next jobs (with their automatic days), the ones you can play now first. The first three jobs are a card each: leader, circuit, rule, whether it's your turn (else what it waits for) and the HP left, what to play (the planned rotation, the moves made for that battle, or what the attempt has to leave behind), notes and the team, over a low picture with a tile per pair: your progress and the build that's ready for you. The other jobs are listed.
  - **Report …** opens a form for that attempt (HP % left per enemy, tickets, a note), then the confirm card of `/gvg run`. Only for your own jobs.
  - **Moves: …** shows the planned rotation as text, like `/rotation`, only to you. A job that is only described by what it leaves has no such button.
  - **Report with a screenshot** opens a form to upload the results screen, which on a phone is easier than the command's `screenshot` option. It then works like `/gvg run screenshot:`.
  - **My reported runs** lists your runs of this challenge; picking one opens its report card.
  - A job with a rotation shows the grid and lucky skill that rotation is made for, without the cells your move level can't use, also when you saved another build. The dropdown opens it large, with a PoMaTools link. To use another grid, change the rotation's on the site.
  - Without a rotation, the build is your own (★ default first). If none of yours has a grid, it's the gym's build, without the cells your move level can't use.
  - For those the dropdown opens a pair's build card, where **Make it mine** copies a gym build so you can change it.
  - **My jobs & builds**, a button on posted plans, leader channel posts and scheduled pings, privately shows the same to whoever presses it. It's only added in channels the bot answers in.
  - Without the battle data (`npm.cmd run battle:data`) the builds show without grids; without the picture library the cards come without pictures.
- `/gvg tickets [player] [day]`: released/actual/pending tickets and event budget warnings.
- `/gvg run leader:<name> hp:41/23/33` (or `cleared:true`): report your run. With no options it shows a button per job you can play now and **Report with a screenshot**. `leader` is picked by name (your open runs are listed first) and can be left out when you have exactly one run open. The circuit (the leader's open one), your planned attempt, its tickets and the day are filled in; a private **confirm card** shows what was matched and nothing is saved until **Confirm & save**. Or attach the results `screenshot` instead of typing HP. Other options: `skipped:true` (a planned run you won't do: 0 tickets), `purpose` (setup/attack when both are planned there, or for an unplanned run), `tickets` (if different from the plan, e.g. an extra ticket), `circuit`, `score`, `notes`, `player` (officers reporting for someone) and `day` (only if the plan has no event start).
- **Please check** on the card: a pair the player lacks, and runs that can't be right: more than 30 tickets for the player, a battle already reported as cleared, or a circuit that isn't open yet because an earlier one still has leaders standing. The report can still be saved.
- **Run context** (saved with the report, to compare the engine's calculated damage with recorded damage later): the card shows *Setup before this run* (yes when a setup is already reported on that battle; the **Setup before** button flips it, or pass `setup_before:`), the **cheer** (the player read from the screenshot, or `cheer:` picked from the roster; their cheer pair is taken from their roster when there is only one Pair Catalog *Cheer* / saved cheer-team pair, else picked from a dropdown) and an optional **rotation** (`rotation:` or the **Add rotation** button). None of these are required. The planner's report editor has the same fields (plus a saved simulation as the rotation).
- `/gvg run … compare:true`: the confirm card also compares the run's damage per ticket with earlier completed runs on that leader (any circuit, in absolute HP, so circuits with different HP and points compare fairly). It uses the team of the attempt picked on the card (a saved team matches with its alternates; otherwise the exact pairs), preferring runs with the same ticket count, and shows the score that rate would give at this circuit. It lists the run's damage per enemy; an enemy killed in a run only gives a minimum for that enemy (`≥X (killed)`, overkill is lost), while the enemies that survived the same run count exactly. Totals come from runs where nothing died; when this run's sides died, or earlier totals are only minimums, it compares center damage per ticket (from runs the center survived) and shows total alongside. Tentative runs are left out of the reference: unplanned runs (no planned attempt or opening-lineup step) and runs whose score and HP drop disagree by more than 5% of the circuit's full HP. With no runs of that team on the leader it uses the team's runs from the most recent earlier challenge that has some (labelled, e.g. `from No. 5`), then the leader's other teams; with no runs on the leader at all it says so. Damage comes from the score when read, else from the drop since the last reported HP.
- Tentative runs are still saved: the confirm card and the receipt say `⚠ Tentative (unplanned run)` or `(score says X, HP drop Y)`, and the planner's Damage log marks them; they are left out of team damage, ticket ratios and projections.
- **Report cards**: a saved run, and every run opened from **My reported runs**, is a card with the HP left, the note and who goes next, with buttons to **Share in this channel** (public, no mentions), **Fix** (a form) and **Remove** (asks first; the planned attempt is then open again). Players can change their own runs, officers anyone's. Cards: `bot/src/run-cards.mjs`, `bot/src/embeds.mjs`.
- `/gvg correct report:<UUID> revision:<reviewed revision> ...`: the same by hand, for what the card's buttons don't cover: correct or void an existing result. Revision checking prevents stale overwrites.
- **Apps → Report GVG run** (right-click a message with a results screenshot): same as `/gvg run` with that image, reported for the message's author (officers may do this for others).
- `/gvg status`: the same as `/help`.

## Run screenshots

The results screen gives the leader (header), circuit (base score = the circuit's clear points; the shared last tier resolves to that leader's lowest uncleared circuit), tickets, exact damage (score ÷ base × the circuit's combined HP) and HP % per unit (top card = center). The player comes from their Discord link and the day from the event start. The run is matched to the player's in-progress or next planned attempt on that battle (changeable on the card), otherwise saved as unplanned. Warnings appear on the card when the HP bars, score or last reported HP disagree.

The bot downloads the attachment (Discord hosts only, PNG/JPEG/WebP, ≤10 MB), saves a copy under `bot/state/screenshots/<challenge>/<date>/` (ignored by Git; override with `RAMPARDOS_SCREENSHOT_DIR`), and reads it with `bot/screenshot_reader.py`. No AI is involved: the reader finds the yellow header, teal score rows, orange score box and HP bars by colour, reads numbers with Tesseract OCR, and measures HP bars from their pixels to check the printed %. It handles cleared runs ("Complete"), cheers (the cheering player's name), other client languages (numbers and bars; leader names are then taken from the player's plan) screenshots with black side margins, and screens scrolled so a card is cut off. When the right side's card is cut off (a cheer pushes it down), its HP is estimated from the score and the last reported HP, or copied from the left side when those don't fit; it shows as `~` on the card and the report notes it.

Each confirmed run also stores its score, damage, HP %, the screenshot's file name and (for right-click) the Discord message link in `gym_battle_run_evidence` (migration `20261201081209_run_submissions.sql`). Conversion logic lives in `shared/run-result.mjs` (tests: `npm run test:run-result`).

If no event start is saved in the plan (Battle Plan → Event settings → *Use datamine start*), add `day:1`–`day:7` to `/gvg run`. When a player has several attempts on the same battle, the card's dropdown picks which one the run was.

## Planning posts (officers)

- `/gvg plan [day] [from] [to] [leader] [mine] [post] [channel]`: the day's open attempts grouped by circuit and leader, as cards, with what each attempt plays. A private preview unless an officer adds `post:true`. The preview marks your own attempts, and a long one has **Previous** and **Next** buttons. Pairs are named by their trainer alone where that is clear.
  - `leader:` (autocomplete: name, slot or weakness) limits it to that leader's battles, also for posts and pings. `mine:true` shows only your own attempts.
  - `channel:circuits-1-to-3` posts into that channel under the challenge's category (e.g. `gvg-5`) and creates it if needed. Plan channels inherit the category's access.
  - Mentions stand above the card, because Discord doesn't ping from inside one. Players who aren't linked are listed back privately.
  - `ping:true` mentions the linked players with attempts that day.
  - `ping_online:true` mentions only players who are on now or have no timezone, and schedules a ping for each of the others at the start of their next online window. A window that starts after that event day ends means a ping now.
  - `leader_pings:true` updates the leader channels as `/gvg channels apply:true` does, posts the plan without mentions, then posts each leader's own assignments in its channel and mentions that leader's linked players. With `ping_online`, players who aren't on yet get their scheduled ping there.
  - `leader_channels:true` does the same without mentioning anyone, and leaves out the full plan post unless you add `post:true` or `channel:`.
  - Leader channel posts also show each attempt's saved-team notes on a `↳` line: from the team named in the attempt's notes, else the saved team its pairs match.
- **Scheduled pings** list the player's attempts and go to the channel the plan was posted in. They are stored in `gym_discord_scheduled_pings`, so they survive restarts, and each delivery is logged with its result (`sent`, `skipped`, `expired`, or `failed` with the reason). One is dropped when the player has reported all of those attempts, when the bot was offline for more than 3 hours past its time, when a new `ping_online` post replaces it, or when the plan is saved again (`outdated`; post again to reschedule).
- `/gvg channels [apply] [category]` (officers): creates/updates the challenge category (`gvg-5`, from the challenge name) with one private channel per leader, e.g. `#brock-fighting`. Each is visible to the bot, the officer roles and every linked player with a planned attempt or a reported run on that leader; re-running adds new contributors and removes players no longer on that leader (other member overrides on those channels are replaced). Preview by default; `apply:true` makes the changes. Players who aren't linked are listed so an officer can `/gvg link` them. The bot needs the **Manage Channels** and **Manage Roles** permissions in the server for this.
- `/gvg ping user:<Discord member>`: post `@member *head smash* stop slacking` in the approved reporting channel. It uses the same enabled integration/channel authorization and does not require a current challenge or roster link.
- `/gvg link user:<Discord member> member:<roster>` and `/gvg unlink user:<Discord member>`: officer-only identity mapping. `guest:True` instead of `member` links someone who isn't in the gym: they can sign in on the planner and make their own builds, gear, teams and rotations (README, *Guest access*). `user_id:<Discord user ID>` instead of `user` reaches people outside the server. Display names are never treated as verified roster identities.

## Datamine countdown and events

`/datamine` is its own command because `/gvg` is close to Discord's 8,000-character limit for one command. Replies are private unless you add `post:true`.

- `/datamine when [post]`: countdown to the next datamine, marked as an estimate, with the newest published version and the link.
- `/datamine events [show] [post]`: upcoming and running events (or `show:Scouts`), read from the release-date files of the two newest versions in the [public datamine](https://github.com/absolutelypm/pokemas-datamine) that have one. Cached for 15 minutes. It also links [Brybry's schedule](https://pokemon.brybry.ch/masters/programme.html), which the bot doesn't read.
- `/datamine remind on:<true|false>`: be mentioned in the reminder, for every later datamine until you turn it off.
- `/datamine set [date] [time] [note] [remind_in] [clear]` (officers): the expected date. `time` is in the officer's timezone from `/gvg timezone` (UTC without one); a date alone means 05:00 UTC, when game versions release. `remind_in` picks the channel where the bot posts at that time and mentions only the players who opted in. A new date reuses that channel. `clear:true` removes the date and the reminder.

The date and the opt-in list are kept on the bot host in `bot/state/datamine.json` (ignored by Git), not in Supabase. The reminder is sent once; it is dropped if the bot was offline for more than 3 hours past the time.

## Ideal damage comparison

`/compare pair1:<pair> [pair2 pair3 pair4]`: a picture of each pair's sync (or move) damage with everything prepared (best team, field, circles, buffs), against the 9,999,999 cap. Private unless you add `post:true`.

- `attack:Moves` compares every attack move of each pair instead of syncs, before and after the pair's own first sync.
- `sync_buffs`, `up_next`, `rebuff`, `gear`, `gear_stat`, `cheer` and `awakening` change what every pair gets; `team1`-`team4` set a pair's two partners, comma-separated.
- What is assumed: `docs/IDEAL-DAMAGE.md`. Pairs without a usual team take a few seconds each, because the bot searches for their best partners.
- Needs the `vendor/battleplanner` checkout and Node 23.6 or newer. Without the picture library (`npm --prefix bot install`) the answer comes as text.

## Rotations

`/rotation`: pick a folder, then one of its rotations (those for every Gym Battle, then the current one's). The gym's own folders, made on the site's Rotations tab, come first, then one per type; every rotation is in the one of its type and can be in any of the others too. A folder with what you play in the battle plan is at the top, and those of the other members are at the end. Picking a rotation shows it as text, only to you; **Post in this channel** posts it for everyone. A chain such as a conga shows its first run and its next runs.

- The text is the site's *Copy as text*: a new line for every enemy attack, an empty line before each sync move, attacks by their first word, trainer moves as TM, and in brackets the Special, Physical or Sync Moves Up Next (SMUN, PMUN, SyMUN) a hit uses, with every pair at full investment.
- `/rotation link:<link> [post:True] [ping:<person>]` takes what the site's **Copy link** gives, or only the id, also for attacks in a row (`&chain=`), a Gym Battle that isn't the current one and the Damage Challenge. Without a Gym Battle in the link, a rotation for every one is played in the current one, or the newest with a leader of its type. The bot works the rotation out on its own computer and answers with the moves, the timeline as pictures (`bot/src/timeline-card.mjs`) and the sync grid of every pair with its PoMaTools link. Only you see it until you press **Post in a thread**: a short message in the channel, and everything in a thread under it. Then a menu lets you ping up to 10 people at a time, which adds them to the thread. `post:True` posts it right away, and `ping:` also pings someone. **Timeline & grids** under a rotation from the menu does the same. Guests get no rotation that is still private. A thread needs *Create Public Threads*, *Send Messages in Threads* and *Attach Files* for the bot in that channel; without them everything is posted in the channel, and who posted it is told what is missing.
- **Takes too long**, under a rotation and under a posted one: anyone picks the move (or the whole rotation) and can say how many seconds and why. It is recorded with the version they read (`gym_rotation_time_reports`, migration `20261225200000_rotation_time_reports.sql`) and listed on the site's Rotations tab. Nothing uses the times yet.
- Needs the `vendor/battleplanner` checkout, Node 23.6 or newer, and the migration `20261224220000_bot_reads_rotations.sql`. Without `20261224230000_rotation_folders.sql` there are only the folders per type. Timelines also need `20270102060000_bot_reads_battle_setup.sql` and `npm.cmd run battle:data`.

## Builds and the team library

Both open a private card; nothing is posted publicly unless you press **Share**. Cards keep working after a bot restart and past Discord's 15-minute command window: every click reloads from the planner, and a build or team deleted meanwhile shows a short notice.

- `/gvg build pair:<pair> [member:<player>]`: your saved builds of a sync pair (the same builds as the planner's Teams › Builds; the damage check uses the ★ default). `pair` autocompletes your roster first (with its tracker build, e.g. `8EXR`), then every pair. Officers can add `member:` to open anyone's builds. The card shows move level / EX / EX role / superawakening (marked `(roster)` when the build follows the imported roster), level, potential, lucky skill, grid cells with their energy check, the PoMaTools link, gear (the member's default gear set with this pair's computed totals, any other sets chosen for teams, and the build's manual gear numbers) and notes. With several builds a dropdown switches between them (first 25).
  - The card lists what the grid adds up to and has a picture of it with what each cell does. A build saved without a PoMaTools link gets one made from its grid.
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
- `/gvg team [team] [slot pair alternates]`: the team library. Without `team` it lists every team (25 a page); with it, the card shows the slots, alternates, notes, a picture of your own pairs and builds with a dropdown to open one, and who can field it (active players owning every slot or an alternate, and who is missing one pair). Everyone can browse; only officers edit (the website allows only admins). Officers get **Edit slot N** / **Add slot** (modal: type the pair and comma-separated alternates by name; a blank pair removes the slot; ambiguous names are refused with the candidates) and **Name & notes**. Or use the options with autocomplete: `/gvg team team:<team> slot:2 pair:<pair> alternates:<a, b>` (`alternates:-` clears them) shows the change and saves only on **Save**. A team saved elsewhere since the card was drawn is not overwritten: refresh and redo the edit.

The database enforces the same rules (migration `20261214040000_discord_builds_teams.sql`: `save_discord_member_build`, `set_default_discord_member_build`, `delete_discord_member_build`, `save_discord_team_template`, service-role only, each re-checking the Discord actor like the other bridge functions). Saves are recorded as the integration's reporting profile. Pair identity is always the SyncPairsTracker id; typed names are only matched to find it. Logic: `bot/src/builds.mjs`, `bot/src/ready-build.mjs` (which build a member uses), `bot/src/jobs.mjs`, `bot/src/pair-tiles.mjs` and `bot/src/grid-card.mjs` (pictures), `bot/src/teams.mjs`, `bot/src/pairs.mjs`, `bot/src/battle-data.mjs`, with the shared pure parts in `shared/member-builds.mjs` (builds, gear, PoMaTools import) and `shared/team-fielding.mjs` (who can field a team), which the planner uses too.

## Availability

Each player has a timezone (an IANA place such as `America/New_York`, so daylight saving follows it), an optional note, and schedule entries in their own local time. Players change their own; officers can add `player:` to change anyone's. Anyone can view anyone's.

- `/gvg online [hours]`: who's **available** now (with their local time, until when in yours, and tickets left today once the event has started), who's **maybe** on, who's **coming on** within `hours` (default 6), who's **away** and who has **no timezone** yet.
- `/gvg timezone [zone] [note] [player]`: set the timezone (type to search; `EST`, `AEST` and `UTC+8` also work) and/or the note (`-` clears it). With neither, shows the schedule.
- `/gvg free`, `/gvg busy` and `/gvg tentative` add an entry, with these options:
  - `date`: `today`, `tomorrow`, `12/4`, `Dec 4`, `12/4-12/6`, or `12/7+` for onward.
  - `days`: every day, weekdays, weekends, or one weekday.
  - `from` / `to`: `7am`, `13:30`, a range like `9am-5pm` in `from`, a duration like `2h` in `to`, or Discord timestamps (`<t:…:F>` for exact times, `<t:…:t>` for a time of day).
  - `all_day`, `note`, and `replace` (free and tentative only; replaces the usual windows of that kind).

  An entry needs a `date` or `days`. A start time without an end lasts 2 hours.
- `/gvg schedule [player] [remove]`: timezone, status now and every live entry; `remove` (type to pick) deletes one. Your own has buttons: **I can play**, **Maybe** and **I'm busy** open a form (days from a list or a date, a time range, a note), **Change timezone**, and a menu that removes a time (`bot/src/schedule-card.mjs`).
- `/gvg next` also shows the player's local time and current status.

**How a moment is resolved**
1. Undated free entries are the player's usual hours.
2. Dated free entries replace the usual hours for their day. Outside them that day, the player is unavailable.
3. Busy beats tentative, and tentative beats free.
4. Below all of that sits a default night in the player's own time: 10 PM–midnight tentative, midnight–6 AM away, 6–8 AM tentative. Any recorded free window overrides it.

**How it affects the plan's days**: attempts without a day only go on event days (24 hours from the event start) with some free, maybe or unscheduled time; the default night alone doesn't count. A day set by hand is kept and flagged. Players with no timezone or no live entries can be scheduled any day. `/gvg plan` previews name attempts with no suitable day.

Logic: `shared/availability.mjs` (`npm.cmd run test:availability`). Tables and Discord RPCs: migration `20261203020000_member_availability.sql`. Bulk import and a gym-wide view: `npm.cmd run agent -- availability` and `availability-import <file.json>` (preview; `--apply` saves; only previously imported entries are replaced).

## Purposes and fun

- `/gvg purpose`: posts your purpose publicly (the image and/or text an officer set for you). Without one, it tells you privately.
- `/gvg set_purpose members:<names|all> [image] [text] [clear]` (officers): sets the purpose of one or more players. `members` takes roster names or ids separated by commas (autocomplete completes the last name), `@mentions` of linked players, or `all` (every active member). Each set replaces the old purpose; `clear:true` removes it. The bot downloads the image right away (Discord attachments, PNG/JPEG/WebP, ≤10 MB) and keeps it under `bot/state/purposes/` with `purposes.json` (ignored by Git; override with `RAMPARDOS_PURPOSE_DIR`), so purposes live on the bot host, not in Supabase.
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

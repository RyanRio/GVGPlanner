# Battle plan, tickets and reports

One plan per Gym Battle. A **battle** is one leader in one circuit and holds an ordered list of **attempts**: a player, 1 to 3 tickets, setup or attack, an optional team, how it is played, an optional earliest day, and notes. The rules behind all suggestions are in [PLANNING-RULES.md](PLANNING-RULES.md).

Admins edit. Members read, discuss, and report through the bot.

## Editing

- Drag, or use Earlier / Later, to reorder attempts that aren't reported. Copy a battle into another one, save it as a preset for a leader and rule, or fill it into later circuits. Bulk changes show a preview, keep battles that were edited by hand unless told otherwise, and always skip battles with reports.
- The board opens at the first circuit a leader still has to clear. Picking a battle, on the board or in a list, brings its details into view; **Back to where you were** returns to the list.
- Changes stay a draft until **Save plan** in the bar at the bottom of the window, which also shows messages and errors on every page; **Undo** goes back one step. A save on top of somebody else's newer version is refused (HTTP 409) and keeps the draft.
- An owned pair is never required: rosters may be out of date, so it is only a warning. The same goes for tickets, because a truthful record that is over budget has to be possible.
- The Gym Battle picked at the top is only the one you look at. `?plan=<challenge id>` links to one, and `?page=` to a page (`src/lib/page-link.ts`), so reload and the Back button keep the page. Making it the current one is done in Challenge Admin.

**How an attempt is played** (`play`, `src/lib/attempt-play.ts`) is a saved rotation, moves made for this battle only, or a description of what it leaves on the enemies. The board plays the attempts of a battle in order and says whether it falls; see *Several attacks in a row* in [ROTATIONS.md](ROTATIONS.md).

## Days and tickets

Days are automatic (`shared/attempt-schedule.mjs`). Each open attempt lands on the first day on which its player has the tickets, is available and is under the daily limit, in circuit order; a day set by hand is a floor. What fits on no day goes on the last one, over the daily limit or with its player away; only tickets are never exceeded. A circuit is scheduled only after every leader's earlier planned circuits.

- When tickets arrive follows from the event's start date (`shared/ticket-rules.mjs`) unless *Event settings › Tickets arrive* says otherwise.
- The daily limit is 4 attacks when all tickets arrive at once and none otherwise. *Event settings* changes it for everyone, Players & Tickets for one player. Setup runs and runs already reported that day count.
- Players without a timezone or schedule count as available every day. Attempts on a day their player can't play are listed.
- Event days last 24 hours from the first reset. Without a saved start, the planner uses the datamine's battle start (day/month/year, UTC). *Event settings › Use datamine start* saves it, so the bot counts the same days.
- **Goal circuit**: circuits after it are tentative. They have their own ticket totals and use what the goal leaves over.
- **Players & Tickets › Upcoming work** lists the open attempts by day. Admins move one a day earlier or later with the arrows (`src/lib/move-attack.ts`), also over the daily limit. It can't go before the attacks it waits for; the first of them is named. Once an earlier circuit is done sooner, automatic days after it move up too.

**Players & Tickets** keeps real spending apart from planned tickets and warns when the event is over budget. **Battle Progress › Day by day** shows how far each leader gets and what stops it. **Outlook** shows the circuit that is open for the whole gym and what it still needs.

## Reports

A report is what really happened in an attempt: tickets, HP left per enemy, team, whether it cleared.

| Status | Tickets | Effect |
| --- | --- | --- |
| `in_progress` | spent | shown as attacking now |
| `completed` | spent | a clear sets all HP to zero and frees the battle's unused attempts |
| `skipped` | none | the attempt is over |
| `void` | none | the report no longer counts and the attempt is open again |

- Reported tickets replace the planned ones. Unknown HP stays blank, never zero.
- Reports have revisions and a history. A reported attempt can't be edited, moved or deleted until its report is voided.
- An attack nobody planned is recorded as unplanned.
- The **Damage Log** works out damage from the HP between reports, in the plan's order, then by time. Enemies never get HP back, so where that order would make it rise, the HP left decides. Unknown HP is left out rather than guessed.
- Reports whose rotation isn't known show under *Builds & Damage › Rotations › From reports* (`src/lib/reported-rotations.ts`).

The database functions are `read_battle_workspace` and `record_battle_report`. A report id can be sent again with the same content and revision without counting twice; a correction needs the current revision. The bot goes through its own functions, which check the Discord user first ([bot/README.md](../bot/README.md)).

## Will it clear?

Each planned battle says *Likely clears* (at least 15% to spare), *Tight*, *Likely short* or *Can't tell* (`src/lib/clear-check.ts`). It compares the HP each enemy has left with the damage still to come, for the center and each side.

- Damage is recorded runs first (this Gym Battle, then earlier ones), the manual estimate otherwise. Simulated figures are mentioned, never counted.
- A missing figure gives *Can't tell*. *Rough* marks an answer that rests on fewer than 3 recorded runs, an earlier Gym Battle or a manual figure.
- It is advice only. The schedule assumes every planned battle clears.

## Suggestions (admins)

All of them only fill the unsaved draft.

- **Suggest an attack**, under the selected battle: each member's best saved team for what the battle still needs, by useful damage per ticket. Figures within 25% count as equal, and the member with more unplanned tickets goes first. Weaker rosters move up on early circuits and stronger ones on late circuits, by up to 25%. Nobody is hidden. (`src/lib/attack-suggestions.ts`, `src/lib/roster-strength.ts`)
- **Use leftover tickets**, in Players & Tickets: the best use for tickets no plan uses, lowest circuit first. Suggestions count on each other. (`src/lib/leftover-tickets.ts`)
- **Plan battles by tickets**, in Players & Tickets: fills battles by the ticket rules, circuit by circuit, with the saved rotations and what each member owns. Battles that are cleared, edited by hand, in the opening lineup or being attacked now are left alone. It can be run again once there are reports. Battles that somebody edits or reports while it works keep what they have. It works in the background, also while another part of the site is open; *Stop* keeps what is planned so far. (`src/lib/gym-plan.ts`, `src/GymPlanPanel.tsx`; how long it takes: `rehearsal:plan` in [REHEARSAL.md](REHEARSAL.md))
- **Player roles**: who clears, sets up or opens the event: [ROLE-ALLOCATION.md](ROLE-ALLOCATION.md).

## Working together

- Saves, reports and messages show up on open boards within a second, on a private live channel per Gym Battle (`gvg:<challenge id>`). Without a connection the page asks every 30 seconds.
- The header shows who is here and who is editing.
- What others save goes into your draft at once, battle by battle and setting by setting. Where both of you changed the same one, the save bar names it: saving keeps yours, *Use theirs* takes the other. Undo only takes back your own steps. (`src/lib/plan-merge.ts`)
- An attack that a member reports stays in its battle as it was planned, also when you planned that battle again in the meantime.
- Every battle has a discussion thread. Authors and admins can remove a message; it stays in the database.
- *Copy day N Discord post* copies a day's open attempts as text (`shared/discord-plan-post.mjs`, also used by the bot).
- *Export plan .xlsx* writes the plan with drafts, reports and budgets. `npm.cmd run export:ticket-plan-local` does it for the saved plan.

SQL tests: `scripts/lib/battle-plan.integration.sql`, `scripts/lib/live-collaboration.integration.sql`.

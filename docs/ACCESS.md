# Who can see and change what

The database enforces all of this with row level security and functions; the website only hides what wouldn't work.

| | Sees | Changes |
| --- | --- | --- |
| Admin | everything | everything |
| Member | everything of the gym | own roster, builds, gear and rotations; rotation folders; discussion |
| Linked guest | what members see, except private plans | only what is theirs: builds, gear, roster, teams and rotations |
| Shared guest login | a copy without names | nothing |

- **Members** sign in with Discord. An officer links them with the bot's `/gvg link`, which ties a Discord ID to a roster entry; the site matches the verified ID from Supabase Auth.
- **Remove** in the member list deletes a player and their roster. One who is in a battle plan or a report stays as an inactive entry without a roster, so that the plan can still be saved.
- `/gvg unlink` ends access at once, also in a browser that is signed in. Private live channels can stay open until the token expires.
- **Officers** are a Discord idea (a list, a role, or Manage Server) and only count for the bot. **Admins** are a planner idea (`profiles.app_role`) and count on the site.

## Linked guests

`/gvg link user:<them> guest:True`, or `user_id:<Discord user ID>` for someone who isn't in the server. They get a roster entry of their own (`gym_roster_members.is_guest`).

- What they make carries their name (`guest_id`, `guest_name`), set by the database and shown as a "Guest …" tag on the site and in the bot. Their rotations go into a folder of their own. They can make variants of any rotation they see, and put only their own rotations with others.
- They save a copy of anybody else's rotation. An admin may change theirs, and the tag stays.
- They can't comment, record runs, or change records, videos and rotation folders.
- Plans, tickets, suggestions, exports and member lists leave them and their teams out until an admin duplicates a team, which makes it the gym's.
- Ending their access keeps what they made.

## Private plans

A Gym Battle's plan is private to the gym until an admin presses **Show to guests** in Challenge Admin › Challenge library (`gym_challenges.guests_see_plan`). New Gym Battles start private. Until then guests start on Builds & Damage, and the plan's pages (Battle Plan, Players & Tickets, Battle Progress, Outlook, Damage Log) aren't shown to them. No guest gets:

- its plan, reports, scores or discussion;
- anything the gym saved for that Gym Battle: rotations, full clears;
- a rotation that the plan or a report uses;
- rotations for every Gym Battle saved since the Gym Battle before it ended, up to its own end. That counts once its start is known.

Guests always keep what they made. The bot keeps the same things from anyone who isn't linked to a player.

One database function decides: `private_rotations`. Anything new that guests can read has to check it or `guests_see_plan`; `scripts/lib/private-plans.integration.sql` tests it.

## The shared guest login

Email and password through **Guest sign-in**, or `/guest`. Members appear as "Gym Member J", discussion and live presence are hidden, notes are blank, and teams, presets and rotations of one Gym Battle get generic names. Boss names and game data are shown as they are. Admins can look at the site this way with **Settings › View as guest**.

It can't query gym tables. It reads only `read_guest_snapshot()` and `read_guest_rotations()`, which copy listed fields, so a new field that this view needs has to be added there. SQL tests: `scripts/lib/guest-edits.integration.sql`, `scripts/lib/guest-access.integration.sql`. Setting it up: [SETUP.md](SETUP.md).

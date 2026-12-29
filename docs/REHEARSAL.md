# Rehearsing a Gym Battle

A Gym Battle can be played from start to finish on a local database before its datamine exists: an invented gym of 20 players and two guests, a practice datamine, and the bot without Discord. Nothing here reaches the hosted project, and the scripts refuse any address but localhost.

## A database to try it on

On your computer use the local Supabase from [SETUP.md](SETUP.md). The steps below change its current Gym Battle and add invented players; `npx supabase db reset --local --yes` gives a clean one, and deletes everything that is in it.

In a cloud session, `scripts/rehearsal/local-supabase.sh` makes one with every migration and writes the two `.env` files. Realtime doesn't start there, so members' edits don't appear by themselves; the site reloads the plan every 30 seconds instead.

## The steps

```powershell
npm.cmd run datamine:sync
npm.cmd run seed:auth-local
npm.cmd run import:gvg-local -- --apply
npm.cmd run rehearsal:gym -- --rotations <rows.json>
npm.cmd run agent -- challenge-draft scripts/data/no6-draft.json --apply
npm.cmd run import:gvg-local -- --practice --apply --into auto
npm.cmd run dev
```

1. The first import is the last real Gym Battle, since a draft can only be saved beside a current one. `rehearsal:gym` makes it current, and adds the players with rosters from strong to weak, their Discord links and, if given, saved rotations. Without rotations the planner has nothing to plan with. The format is in `scripts/rehearsal/seed-gym.mjs`.
2. `--practice` turns No. 5's file into one for No. 6 (`scripts/rehearsal/practice-datamine.mjs`). Leaders and rules in it are made up. For a later Gym Battle, change it there to what the notice says.
3. Sign in as the local admin, make the battle current in Challenge Admin, and set its start a few hours back, so that the event is on day 1.
4. Plan in Players & Tickets, *Plan battles by tickets*, and save.
5. Play it with the bot:
   ```powershell
   npm.cmd --prefix bot run preview:local -- --as "Ash Tree" "gvg next"
   npm.cmd --prefix bot run preview:play -- --through 3
   ```
   `preview:play` reports every planned attack up to that circuit. `preview:local` runs one command and what is pressed after it, and saves pictures in `exports/bot-local/`. Report a few attacks by hand with a wrong team or far more damage than expected, look at Rotations, *From reports*, and plan again.
6. `npm.cmd run rehearsal:guests` signs in as an outsider, the shared guest, a linked guest and a player, and fails when a guest can read anything of the private plan.

The SQL tests (`scripts/lib/*.integration.sql`, `bot/test/*.integration.sql`) also need a gym with members and a current battle, so this database suits them.

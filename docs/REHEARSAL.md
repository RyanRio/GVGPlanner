# Rehearsing a Gym Battle

A Gym Battle can be played from start to finish on a local database before its datamine exists: an invented gym of 20 players and two guests, a practice datamine, and the bot without Discord. Nothing here reaches the hosted project, and the scripts refuse any address but localhost.

## A database to try it on

On your computer use the local Supabase from [SETUP.md](SETUP.md). The steps below change its current Gym Battle and add invented players; `npx supabase db reset --local --yes` gives a clean one, and deletes everything that is in it.

In a cloud session, `scripts/rehearsal/local-supabase.sh` makes one with every migration and writes the two `.env` files.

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
6. `npm.cmd run rehearsal:guests` goes through every table, every function and the live channel as somebody without an account, one that nobody linked, the shared guest, a linked guest and a player. It fails when an outsider or guest gets anything of the private plan, or anybody can change what only admins may.

The SQL tests also need a gym with members and a current battle, so this database suits them: `npm.cmd run test:sql`.

## Only the ticket planner

*Plan battles by tickets* also runs without a database or a browser, for the same invented players. It needs the battle data (`npm.cmd run battle:data`), a challenge draft and saved rotations:

```powershell
npm.cmd run rehearsal:plan -- --challenge <draft.json> --rotations <rows.json> --through 6 --out exports/before.json
npm.cmd run rehearsal:plan -- --challenge <draft.json> --rotations <rows.json> --through 6 --same-as exports/before.json
```

It prints the plan and what the time went on. After a change that should only make it faster, `--same-as` says whether every battle still has the same attacks, players and chance. Compare at least one plan in which the tickets run out, since that is where it starts over.

### When the assumptions are wrong

The same command plans the battle under other assumptions, to see how much depends on them:

```powershell
npm.cmd run rehearsal:plan -- --challenge <export.json> --rotations <rows.json> --what-if plain,hp --details exports/hp.json
```

`--what-if` takes any of these, with commas:

- `hp`: No. 5's HP, 1.25 times as much from C7 on.
- `bonus`: +50% for supereffective attacks from C7 on.
- `special`: no physical damage in every Extra Battle.
- `plain`: bosses without passives. A practice datamine has those of No. 5's leaders.

`--cap 3:2` keeps everyone at 3/5 or less except for the first two players. `--give "084|0025|2:3"` gives everyone at least 3/5 of a pair, to see what it would help. `--ex` gives everybody EX and the EX role for all their pairs; without it 30% of the pairs have none. `--first` stops at the first plan instead of trying to get further, and `--cache <folder>` keeps what the engine worked out for the next run. `--details` writes the plan with pairs and levels.

# GVGPlanner

A planning tool for one gym in Pokémon Masters EX's Pasio Gym Battles: who attacks which leader, with which team, in which move order and for how many tickets. It has three parts that share one database:

- **The website** (React, Supabase): plans, teams, rotations with calculated damage, rosters and records.
- **Rampardos**, the Discord bot ([bot/](bot/README.md)): what members use most. Their next jobs, builds, reporting runs, availability.
- **The command line tool** ([docs/AGENT-CLI.md](docs/AGENT-CLI.md)): the same plan, teams and rotations for admins and coding agents.

Damage comes from [BattlePlanner](https://github.com/RyanRio/BattlePlanner), pinned in `vendor/battleplanner`.

## Pages of the website

| Page | What it is for | More |
| --- | --- | --- |
| Battle Plan | The board of leaders and circuits: attempts, reports, discussion, whether a battle clears | [BATTLE-PLAN.md](docs/BATTLE-PLAN.md) |
| Teams | Relevant pairs, the gym's teams, who can field them, one player's teams | [TEAMS.md](docs/TEAMS.md) |
| Builds & Damage | Damage check, team by player, rotations, clear table, builds, gear | [ROTATIONS.md](docs/ROTATIONS.md), [TEAMS.md](docs/TEAMS.md) |
| Players & Tickets | Ticket budgets, leftover tickets, planning battles by tickets | [BATTLE-PLAN.md](docs/BATTLE-PLAN.md) |
| Battle Progress, Outlook, Damage Log | How far each leader gets, what the open circuit still needs, damage per ticket | [BATTLE-PLAN.md](docs/BATTLE-PLAN.md) |
| Records | Other gyms' best clears and players' videos | [CLEAR-RECORDS.md](docs/CLEAR-RECORDS.md) |
| Roster | Members' pairs and investment, import and export | [GAME-DATA.md](docs/GAME-DATA.md) |
| Gauntlet | Legendary Gauntlet rounds, separate from Gym Battles | [GAUNTLET.md](docs/GAUNTLET.md) |
| Challenge Admin, Pair Catalog | Admins: Gym Battles and the list of relevant pairs | [GAME-DATA.md](docs/GAME-DATA.md), [TEAMS.md](docs/TEAMS.md) |

## Start it on your computer

You need Node, Docker Desktop and the Supabase CLI. On Windows use `npm.cmd`.

```powershell
git submodule update --init vendor/battleplanner
npm.cmd install
npx supabase start
npx supabase migration up --local
npm.cmd run seed:auth-local
npm.cmd run dev
```

`.env.local` and `.env.seed.local` have to exist first: [SETUP.md](docs/SETUP.md) says what goes in them, and how the hosted site is set up.

`npm.cmd test` runs every test, `npm.cmd run build` checks the types and builds the site.

## Documentation

| For | Read |
| --- | --- |
| Setting up, deploying, signing in | [SETUP.md](docs/SETUP.md), [ACCESS.md](docs/ACCESS.md) |
| Where things are in the code | [ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| The site on phones | [PHONES.md](docs/PHONES.md) |
| The gym's own rules for planning | [PLANNING-RULES.md](docs/PLANNING-RULES.md) |
| A new Gym Battle or game version | [GAME-DATA.md](docs/GAME-DATA.md) |
| Trying a Gym Battle beforehand with an invented gym | [REHEARSAL.md](docs/REHEARSAL.md) |
| How damage figures are made | [IDEAL-DAMAGE.md](docs/IDEAL-DAMAGE.md), [DEFAULT-BUILDS.md](docs/DEFAULT-BUILDS.md), [GEAR-COMPARE.md](docs/GEAR-COMPARE.md), [ROLE-ALLOCATION.md](docs/ROLE-ALLOCATION.md) |
| Saving rotations from a file | [SAVE-ROTATIONS.md](docs/SAVE-ROTATIONS.md) |
| The bot | [bot/README.md](bot/README.md), [bot/COMMANDS.md](bot/COMMANDS.md) |
| The grid and gear editor inside Discord | [DISCORD-ACTIVITY.md](docs/DISCORD-ACTIVITY.md) |

`npm.cmd run test:docs` checks that links, files, npm scripts and commands named in these documents exist.

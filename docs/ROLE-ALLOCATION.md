# Player roles

The **Player roles** section of the Battle Plan says who clears which leader late, who sets up, and who opens the event on the early circuits.
**Suggest roles** (admins) proposes them; nothing changes until **Use these roles**, and nothing is stored until **Save plan**.
The rules are in `src/lib/role-allocation.ts`, the engine's part is in `shared/team-forecast.mjs`.

## Late and early circuits

Early circuits are the ones before the first battle with a rule (C1-C3 in every Gym Battle so far, and always in a preparation draft, whose C4-C6 rules are not known yet). Clearers are for the circuits after them, up to the
goal circuit. Only attack teams of the leader's weakness type count for a clearer (Ryan, 2026-12-23), and only if they fit the circuit's rule.
With several rules on one leader, a member's figure is the average over those circuits.

## A member's figure for a leader

1. **Investment.** For every on-type team the member can field, BattlePlanner's engine works out one prepared sync move plus two of the best moves (none more often than its MP allows),
   on the center, for each of the team's one or two damage dealers (chosen as in the Damage check), at the member's own move levels (6 to 10 = superawakening). Prepared means the state of the bot's `/compare` card
   ([IDEAL-DAMAGE.md](IDEAL-DAMAGE.md)). EX and EX role are taken as given; saved builds and gear are not used. An open place in a two-pair team brings nothing.
2. **Recorded damage.** Where a team has recorded runs or a manual estimate, the recorded center damage belongs to the levels of the members who ran it,
   and is moved up or down to this member's levels. It is averaged with the engine's own figure: three recorded runs weigh as much as the engine, and
   a manual estimate counts as one run.
3. The engine's figures are brought to the scale of recorded damage with one factor, the median over all teams that have both.

Without engine data, the move levels' readiness (`pairReadiness`) scales the recorded damage instead.

## Who gets which role

- The number of early and setup players is what it takes to do every early battle on day 1 (24 battles at 4 attacks a day = 6 players). It can be changed.
- Everyone else becomes a clearer for one leader. The choice adds up 1 / (damage available) over the leaders and makes that as small as possible, because
  the next circuit opens only once all eight are cleared. A leader with weak teams therefore gets more clearers, and the members who add least stay free.
- The free members are the early clearers. Each leader's setups go to the one who can field a saved setup team, at most two leaders per player, with one
  ticket per late circuit from what is left after the early circuits.
- Members with no day they can play are left out; fewer days mean fewer tickets.
- "Keep the roles already set" plans around members who have a role.

## Where roles count

In "Suggest an attack" and "Use leftover tickets" a role multiplies the useful damage per ticket by 1.5 where it fits and divides it by 1.5 elsewhere, instead
of the smaller roster preference (`roster-strength.ts`), which stays for members without a role. Helpers and "only if needed" roles don't count. Nobody is hidden.

Roles are stored in the plan's strategy as before: `allocations` (clearer = `attack`) and `dayOneMemberIds` (early clearers). No migration.

## Checks and limits

On Gym Battle No. 5 (with today's rosters and that battle's own reports, so not a blind test) the suggestion puts 6 of the outline's 11 clearers on the same leader,
4 of its 6 day-one players in the early group, and its 3 setup players on setups. The engine's figures were compared with recorded center damage per ticket: across different teams
the two agree only loosely (rank correlation 0.4 over 31 lineups, measured before second damage dealers counted), which is why recorded runs weigh in; the numbers are for comparing members, not for
predicting a run. Not covered: a player's skill, damage to the sides (figures are center damage, like the recorded ones they are scaled to), damage over time, and the unknown split of rules in a preparation draft.

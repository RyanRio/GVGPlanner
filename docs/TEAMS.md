# Pairs, teams and builds

## Pair Catalog (admins)

The list of pairs worth looking at, in one place. Everything else that offers pairs reads it.

- **Type sections** for all 18 types: attackers (physical, special or both), support, and rebuff pairs. A pair's section doesn't depend on its own type.
- **Sections for every leader**: physical break, special break, support & debuff, off-type (attackers for circuits 4 to 6), cheer.

The database works out each leader's pairs and each Gym Battle's setup lists from it whenever the catalog or a Gym Battle changes. Those lists also feed the workbook export and BattlePlanner's challenge file. SQL test: `scripts/lib/live-catalog.integration.sql`.

## The Teams page

1. **Relevant pairs**: the catalog's pairs for the leader, how many members own each and their best builds, and every rule the leader has by circuit.
2. **Teams**: up to three pairs, each with alternates, a purpose (attack, setup or cheer) and the weakness types it is for. "All types" means every leader; an attack team for all types is *off-type*. What an attack team can be used on follows from its pairs: a battle without physical damage needs a special attacker, and so on.
3. **Who can field**: members against teams. ✓ owns every pair or an alternate, ½ is missing one.

**Player's teams** shows one player's teams for every leader, colored by investment (`src/lib/player-teams.ts`). Only move levels count: *Maxed* is 3/5 for most pairs, 5/5 for Master Fair, EX Master Fair, Arc Suit and Poké Fair, and 10/5 for EX Fair. *Ready* is 3/5 or 4/5 on those 5/5 pairs, *Partly built* is halfway there. A team has the color of its least built pair.

A team's damage is what its recorded runs did; until there are any, the center and per-side estimate typed in for a 3-ticket run.

Saving a team gives each of its pairs a gym build if there is none: [DEFAULT-BUILDS.md](DEFAULT-BUILDS.md).

## Builds & Damage

| Tab | |
| --- | --- |
| Damage check | Every attack of a team with everything prepared, for one member's levels, builds and gear, with everyone who has the pairs ranked beside it: [IDEAL-DAMAGE.md](IDEAL-DAMAGE.md) |
| Team by player | Saved teams against members |
| Rotations | Move orders with their damage: [ROTATIONS.md](ROTATIONS.md) |
| Builds | Sync grid, lucky skill, levels and gear of a pair |
| Gear | Gear sets, which team uses which, and a comparison: [GEAR-COMPARE.md](GEAR-COMPARE.md) |

**Three kinds of builds.** A *member's* build (★ marks the default), the *gym's* build, used when a member has none and cut to what their move level can turn on, and the copy inside a *rotation*, which belongs to that rotation alone. Editing a gym or member build never changes a saved rotation.

**Lucky skills.** Each pair offers its own cookies (Gym Battle, named, tower) and 28 general ones. Skills against a single status or type aren't listed.

The sync grid editor is described in [DISCORD-ACTIVITY.md](DISCORD-ACTIVITY.md).

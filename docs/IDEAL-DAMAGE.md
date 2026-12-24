# Ideal damage (`/compare`)

Compares pairs with everything prepared instead of at the start of a battle: "who caps their sync first?" The rules are in
`shared/ideal-damage.mjs`, the numbers come from BattlePlanner's engine, the picture is `bot/src/compare-card.mjs`.

## What every pair gets

- 5/5, EX and EX role, level 200, and the grid (within the energy limit) that gives this attack the most damage.
- Lucky skill Super Powered 3.
- 5 sync buffs, ↑ Next 10, rebuff −2 on the target, gear with +20% damage and +100 Atk/Sp. Atk, and superawakening 5 where the pair has it. These are the
  command's options.
- Own stats +6, the target's Def and Sp. Def −6, a critical and supereffective hit, full HP.
- One gym boss: Def and Sp. Def 83, half of a lowered stat undone. No battle rules (`no physical damage` and so on).
- One hit does at most 9,999,999. Results show both the capped number and what it would be without the cap.

## What depends on the team

A field, circle, status, rebuff or Supereffective ↑ Next counts only if the pair or one of its two partners sets it, read from the game's own
move and passive texts. Of several weathers, terrains and zones, or several statuses, the best one is used.

The partners are the ones given in the command, else the usual team (`KNOWN_TEAMS`: Sabi with Red (1996) and Rika & Great Tusk, Arc Suit Kieran with
Sygna Suit Ball Guy and Bede & Inteleon), else the best found: every pair is tried alone, the best 16 in twos, and the best 3 teams with their grids. The
search looks only at this one hit, not at whether the team survives or has the turns to set everything up.

Supereffective ↑ Next often comes from a move with a single use. Both rows assume it is active, so a team may only get it for one of them.

"First sync" is the pair's first sync move of the battle. "Later syncs" come after it, with whatever the first one set up, at the same sync buffs and the same grid.
"Always caps from N buffs" means even the lowest damage roll reaches the cap.

## Moves

`attack:Moves` shows every attack move of each pair (no max moves), strongest first, all with the same two partners and each with its own best grid.
↑ Next 10 means Physical or Special Moves ↑ Next (+400%), and gear counts as move gear.

- "Before own sync" and "After own sync" are the pair's own first sync; the partners have synced already. "Any time" means it makes no difference.
- The team is searched for the strongest move, at the moment it is best prepared: after the pair's own sync where the move still works then. The usual
  teams are not used, because they are picked for syncs.
- A move that takes another one's place after that one is used is listed too (Red (1996)'s Glorious Thunder, once The Original Thunder has been used).
- A move is assumed to be active. One that needs the pair's own sync or Mega Evolution first has no "Before" bar; one that needs a max move is left out.
- The number of uses is on the card. A chance of extra power (Almighty Energy Ball: 50% chance of 50% more) is named but not counted.

## Forms

`battleForms` works out which form a pair fights in, from the engine's rules for its passives and from its moves' texts. `battleAttacks` lists every attack
of those forms:

- Pairs that Sync Terastallize on entry (Dendra, Kieran & Hydrapple) are in that form from the start, with its passives, the ×1.5 on moves of their Tera
  type, and their Tera Blast. Pairs that do so with their first sync move (Anniversary Florian) get these after it.
- Mega Evolution comes with the pair's own sync move. Mega forms' moves only count after it, and the moves they replace only before it.
- Terapagos is in Terastal Form from the start and in Stellar Form after its first sync move.
- Champion Calem's and Serena's Greninja have both of their sync moves. A pair that picks its form with a move (Deoxys) gets the best one for each attack.
- Partners are in the forms they have after their sync moves, and what those forms' moves and passives set up counts for the team.

Not counted: Giovanni & Mewtwo's and Zinnia & Rayquaza's Mega forms (their sync move's text doesn't mention Mega Evolution and the simulator doesn't apply
it), forms that need a max move, and Klara & Slowbro's physical Shell Side Arm.

## Power boosts

The card names every boost that is added up in the attack's power, so a passive that is missing there isn't counted. Arc Suit Kieran's Big Attack Snack is
+200% for each sync while Sitrus Berry has MP: it adds to the other boosts (PoMaTools's model, and the same rule Ryan confirmed for Dawn's Shared
Positivity). Each sync uses one of the Berry's 3 MP, so "Later syncs" holds only while some is left.

## Checked against PoMaTools

Ryan's PoMaTools calculation for Sabi (2026-12-23: 8 sync buffs, 20% sync gear, +100 Atk gear, target Def 83 at −6 with Enlightenment 5, Physical Break
and a 50% cheer on, 1602 Atk) gives up to 12,000,178 for the first sync and 9,352,479 to 10,391,644 for the next one at 9 buffs. The engine gives exactly
the same for that build: no lucky skill and no partner grids.

Ryan's calculation for Arc Suit Kieran (same day: Sygna Suit Ball Guy and Red (1996), EX Grassy Terrain, rebuff −3, a 50% cheer, no gear Atk) gives 7,045,154
to 7,827,948 at 5 buffs and 8,051,604 to 8,946,227 at 6, and the engine gives the same with 40 more Sp. Atk: PoMaTools had 20/20 potential on top of
6★ EX there, but in game 6★ EX already includes it (Ryan and Brybry, 2026-12-24). It has Paldea Circle on for the first sync, and Supereffective ↑ Next,
which none of those three pairs sets.

The card leaves the cheer out by default (Ryan's choice; the `cheer` option adds it), and gives everyone the lucky skill, the EX role and partner grids.

Break raises ordinary moves (×1.5), not syncs.

## Not confirmed in game

- Several circles multiply each other (from PoMaTools).
- What a sync sets up (Kieran's Paldea Circle, a Break, a field) comes after its own damage, so it only helps later hits. If Kieran's circle came first,
  the first sync would equal the later ones.
- A Field EX sets the normal, not the EX, field; a Multi EX lowers its type's rebuff by one after its first sync.

Passives the engine can't calculate are listed on the card as "Not counted".

## The website's Damage check

Builds & Damage › Damage check opens on the same prepared state (`runIdealCheck` in `src/lib/battle-engine.ts`, `teamIdealDamage` in
`shared/ideal-damage.mjs`), with these differences from the card:

- The saved team with one member's levels, builds and gear, instead of 5/5 and the best grid. The three pairs are the only ones that set anything up.
- A unit of the chosen circuit: its Def and Sp. Def, passives, weather, immunities and the battle's rule. "Zero damage when unaffected" is taken as met.
- Three opponents on the field, so attacks that hit all of them have their multi-target decay. Damage is per target.
- Attacks of another type than the weakness aren't supereffective, and the baseline rebuff doesn't apply to them.
- Every attack of all three pairs. "Always caps from" is shown up to 20 sync buffs.

Everyone who has all three pairs is ranked beside it (`src/PlayerRanking.tsx`) by one figure (`teamScore` in `shared/team-forecast.mjs`): one sync plus two of
the best moves from each damage dealer, at average rolls, on every opponent hit (the bar splits center and sides). A team has a second damage dealer when
that pair does at least two thirds of the best one's damage with every pair at 5/5, like Arc Suit Brock (one target) with Perrin (all three). The Pair
Catalog doesn't decide it: it lists Perrin as a support. The sides are taken to have the center's defenses and passives. A team with two damage
dealers is credited with twice the attacks, so it compares players on one team better than teams with each other. Up to three players can be pinned and compared attack by attack. "Team by player" (`?tool=grid`,
`src/TeamPlayerGrid.tsx`) shows the same figure for all of a leader's attack teams. Each player gets their own default build and gear, else the gym's.

The same rule picks the two moves for every pair, here, in the role suggestions and for default grids (`bestMoves` and `usesOf` in `shared/ideal-damage.mjs`);
nothing is set for a pair or move by name:

- A move counts at most as often as its MP allows. The rest goes to the pair's next best move. A move without MP can count twice.
- MP the pair certainly gets back is added, read from its passives, superawakening and the build's grid: by using the move ("1st Move: Restore MP 1") or by its
  own sync move ("Team S-Move: Restore B-Move MP 9"), the latter only for a move it already has before that sync move. Arc Suit Brock has one Almighty Stone Edge
  up to 3/5 and two from 4/5, where a free grid cell restores it.
- Not added: chances (MP Refresh) and MP restored by some other action, such as a trainer move or a terrain.
- A move that takes another one's place after its use (`replaces` with no form in the pair data) counts only after that one, which counts once. Today only The
  Original Thunder and Glorious Thunder are like that.
- Every use is valued at the moment the move is best prepared, also one that would come before the sync move.
- The role suggestions choose the moves before they pick a grid, so MP cells there count only when they are free.

"Conditions: Battle start" shows the first action of the battle instead, with the enemy state entered by hand.

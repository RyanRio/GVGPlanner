# The gym's rules for planning

Rules Ryan (the gym's admin) gave for planning Gym Battles. Code that suggests or plans something follows these; change them only when he does. Rules about damage are in `../BattlePlanner/docs/USER_CONFIRMED_RANK_RULES.md`.

## How a Gym Battle works

- Eight leaders, each with a center and two sides. A battle clears only when all three fall.
- The next circuit opens once **all eight** leaders of the current one are cleared.
- Every player has 30 tickets. From the battle after No. 5 on they all arrive at the start; before that it was 12 on day 1 and 3 a day after.
- An attack costs 1 to 3 tickets. More tickets mean more time and more sync buffs at the start (0, 2 and 5).
- Type rebuffs, stat drops and conditions stay on the enemies for the next attack of the same battle. Rebuffs are confirmed in game; drops and conditions were seen in a player's video.
- A player can use the same pair in any number of attacks, also against several leaders of one circuit.
- Circuit 7 is the fourth circuit of the Extra Battles. "From the fourth Extra Battle" in a notice means circuit 7.

## The goal

Get as far as possible with everyone's 30 tickets, and use all of them. An inefficient attack is fine when it is the only way a member can use theirs.

It is about breakpoints, the circuits where a clear starts to cost one ticket more:

1. If a strong player clears an early battle with fewer tickets, use them. A ticket saved early is a ticket saved.
2. If a weaker player clears it with the same number of tickets, use the weaker one and keep the strong one for later.
3. With the same number of tickets, prefer fewer attacks, unless a team with less investment can only play the version with more attacks.

Planning is limited by how long attacks take and when members can play, no longer by ticket income. About 4 attacks per player per day is the default. Members with weaker rosters tend to play more early on, stronger ones later.

## Rosters and investment

- EX and the EX role are always expected. A recorded attack by a pair without them means the roster is out of date. Every damage figure for a member counts both, and what the roster lacks of them is shown in red (`src/Built.tsx`).
- Move level is what matters: 3/5 for most pairs, 3/5 to 5/5 for Master Fair, EX Master Fair and Arc Suit, 10/5 for EX Fair.
- Only attack teams of the leader's weakness type count for clearing late circuits. Off-type teams are for circuits 4 to 6.
- Two pairs with the same Myth, Pride or similar passive on one team: only one counts.

## Gear

- A gear effect gives 5% to moves or to sync moves, never both, with up to three on a piece: 45% over three pieces, shared between the two.
- Every team counts with the default 30% until a member reports an attack with a rotation that has its own gear. From then on that member's real gear counts and the figures are worked out again.

## Reported damage

- Recorded damage can be wrong: a wrong team, or an attack nobody reported, which makes the next one look too strong. Such reports can be marked *uncertain*; they count for tickets and HP but not for a team's damage.
- A report without a matching rotation becomes a tentative one, marked "needs rotation". One that did more than its rotation should is marked for review.
- Damage challenge runs don't compare with Gym Battles. The enemies there act less and can be flinched without limit.
- Rotations found by the search are calculated, not played. Differences under 10% are a tie.

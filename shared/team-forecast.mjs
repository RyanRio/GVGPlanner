// What a member's own investment does to a saved team's damage: its damage dealers with everything prepared (shared/ideal-damage.mjs),
// at the move levels the member has. Used to compare members and teams with each other, never as the damage a run will do.
// Pure: BattlePlanner's engine and data are passed in as `kit`. See docs/ROLE-ALLOCATION.md.
import { attacksOf, blankBuild, DAMAGE_CAP, DEFAULT_SETUP, evaluateIdeal, maxedBuild, moveTiming } from "./ideal-damage.mjs";

/** Uses of a damage dealer's best move counted next to one sync move. */
export const MOVES_PER_SYNC = 2;
/** A second pair counts as a damage dealer from this share of the best one's damage; supports with an attack of their own stay below it. */
const SECOND_DEALER = 2 / 3;
/** The prepared state of the bot's comparison card; superawakening comes from the member's level instead. */
const SETUP = { ...DEFAULT_SETUP };

/** A roster level (1-10: 6 to 10 = 5/5 with superawakening 1 to 5) as an engine build. EX and EX role are taken as given (Ryan, 2026-12-22). */
export function buildAtLevel(pair, level) {
  const whole = Math.max(1, Math.min(10, Math.round(level)));
  return { ...maxedBuild(pair, SETUP), moveLevel: Math.min(5, whole), superawakeningLevel: pair.superawakening ? Math.max(0, whole - 5) : 0 };
}

/** The attacks that count in a battle: of its weakness type, and of the category its rule lets through (`blocked` = the other one). */
function countedAttacks(pair, kind, { weaknessTypeId, blocked }) {
  return attacksOf(pair, kind).filter((m) => m.typeId === weaknessTypeId && m.category.toLowerCase() !== blocked);
}
const average = (r) => (Math.min(r.min, DAMAGE_CAP) + Math.min(r.max, DAMAGE_CAP)) / 2;
/** The attacker first, as evaluateIdeal takes a team. Open places bring nothing. */
const ledBy = (builds, index) => {
  const team = [builds[index], ...builds.filter((_, i) => i !== index)];
  while (team.length < 3) team.push(blankBuild(builds[index].pair, SETUP));
  return team;
};
const stateOf = (kind, move) => ({ afterFirstSync: kind === "move" && moveTiming(move).after });
const sumOf = (list, value) => list.reduce((sum, x) => sum + value(x), 0);

/** `builds[index]`'s strongest sync and move, by damage over all opponents hit: { center, sides, total } for one sync and MOVES_PER_SYNC moves. */
function pairDamage(kit, builds, index, given, attacks) {
  const team = ledBy(builds, index);
  const best = (kind) => attacks(builds[index].pair, kind).map((move) => {
    const result = evaluateIdeal(kit, team, move, { ...SETUP, ...given, attack: kind }, stateOf(kind, move));
    const each = average(result), sides = each * (result.evaluation.targetsHit - 1);
    return { center: each, sides, total: each + sides };
  }).reduce((a, b) => (b.total > a.total ? b : a), { center: 0, sides: 0, total: 0 });
  const sync = best("sync"), move = best("move");
  const count = (part) => sync[part] + MOVES_PER_SYNC * move[part];
  return { index, center: count("center"), sides: count("sides"), total: count("total") };
}

/**
 * The places of a team's one or two damage dealers, strongest first. Judged with every pair at 5/5, so that it is the same for all players
 * and more investment never lowers a figure. `attacks(pair, kind)` = the attacks that count.
 */
export function damageDealers(kit, pairs, given = {}, attacks = attacksOf) {
  const full = pairs.map((pair) => maxedBuild(pair, SETUP));
  const ranked = full.map((_, i) => pairDamage(kit, full, i, given, attacks)).sort((a, b) => b.total - a.total);
  return ranked.slice(0, 2).filter((d, i) => !i || (d.total > 0 && d.total >= SECOND_DEALER * ranked[0].total)).map((d) => d.index);
}

/** The usual dealers, or one pair alone when a player's levels make it stronger than those together. `scores` in team order. */
function countedPairs(scores, dealers, value) {
  const best = scores.reduce((a, b) => (value(b) > value(a) ? b : a)), usual = dealers.map((i) => scores[i]);
  return value(best) > sumOf(usual, value) ? [best] : usual;
}

/**
 * Center damage of one prepared sync move plus MOVES_PER_SYNC of the best move, by each of the team's damage dealers. `members` = [{ pair, level }],
 * one to three pairs. null when none of them has an attack that counts. Grids: the best for the attack at that move level.
 */
export function forecastTeam(kit, members, battle) {
  const cache = (kit.forecasts ??= new Map());
  const ids = members.map((m) => m.pair.id).join(",");
  const rule = `${battle.weaknessTypeId}|${battle.blocked ?? ""}`;
  const key = `${rule}|${members.map((m) => `${m.pair.id}:${m.level}`).join(",")}`;
  if (cache.has(key)) return cache.get(key);
  // Three opponents, so that an attack on all of them has its multi-target decay.
  const target = { enemy: {}, weaknessTypeId: battle.weaknessTypeId, count: 3 };
  const evaluate = (attack, selectedGridCellIds, only = null) =>
    evaluateIdeal(kit, [{ ...attack.builds[0], selectedGridCellIds }, attack.builds[1], attack.builds[2]], attack.move, attack.setup, { ...attack.state, only });
  const own = members.map((m) => buildAtLevel(m.pair, m.level));
  // The attackers and their attacks are picked without grids; only those get the grid search, which is the slow part.
  const candidates = members.map((focal, index) => {
    const builds = ledBy(own, index);
    const strongest = (kind) => countedAttacks(focal.pair, kind, battle).map((move) => {
      const attack = { focal, builds, move, setup: { ...SETUP, attack: kind, target }, state: stateOf(kind, move) };
      const plain = evaluate(attack, []);
      return { ...attack, plain: average(plain), only: { field: plain.field, status: plain.status } };
    }).reduce((a, b) => (a && a.plain >= b.plain ? a : b), null);
    const sync = strongest("sync"), move = strongest("move");
    return { focal, sync, move, plain: (sync?.plain ?? 0) + MOVES_PER_SYNC * (move?.plain ?? 0) };
  });
  const dealersKey = `dealers|${rule}|${ids}`;
  if (!cache.has(dealersKey)) cache.set(dealersKey, damageDealers(kit, members.map((m) => m.pair), { target }, (pair, kind) => countedAttacks(pair, kind, battle)));
  const counted = countedPairs(candidates, cache.get(dealersKey), (c) => c.plain).filter((c) => c.plain > 0);
  const withGrid = (attack) => {
    if (!attack) return 0;
    const gridKey = `grid|${ids}|${attack.focal.pair.id}:${attack.builds[0].moveLevel}|${attack.move.id}`;
    if (!cache.has(gridKey)) cache.set(gridKey, kit.engine.optimizeGridForScore(attack.builds[0].pair, attack.builds[0].moveLevel, (cells) => evaluate(attack, cells, attack.only).max).selection);
    return average(evaluate(attack, cache.get(gridKey)));
  };
  const sync = sumOf(counted, (c) => withGrid(c.sync)), move = sumOf(counted, (c) => withGrid(c.move));
  const best = counted.length ? { attackers: counted.map((c) => c.focal.pair.trackerPairId), sync, move, damage: sync + MOVES_PER_SYNC * move } : null;
  cache.set(key, best);
  return best;
}

/**
 * What a team as it is (levels, grids and gear of `builds`) does to `setup.target` with everything prepared: one sync move plus MOVES_PER_SYNC of the
 * best move, by each of its damage dealers, on every opponent hit. Average rolls, each hit cut to the cap. A move counts at the moment it is best
 * prepared, and the sides are taken to be like the target.
 */
export function teamScore(kit, builds, given = {}) {
  const cache = (kit.dealers ??= new Map());
  const key = JSON.stringify([builds.map((b) => b.pair.id), given]);
  if (!cache.has(key)) cache.set(key, damageDealers(kit, builds.map((b) => b.pair), given));
  const counted = countedPairs(builds.map((_, i) => pairDamage(kit, builds, i, given, attacksOf)), cache.get(key), (d) => d.total);
  return { dealers: counted.map((d) => d.index), center: sumOf(counted, (d) => d.center), sides: sumOf(counted, (d) => d.sides), damage: sumOf(counted, (d) => d.total) };
}

// What a member's own investment does to a saved team's damage: its damage dealers with everything prepared (shared/ideal-damage.mjs),
// at the move levels the member has. Used to compare members and teams with each other, never as the damage a run will do.
// Pure: BattlePlanner's engine and data are passed in as `kit`. See docs/ROLE-ALLOCATION.md.
import { battleAttacks, bestMoves, blankBuild, DAMAGE_CAP, DEFAULT_SETUP, evaluateIdeal, maxedBuild, preparedState, usesOf } from "./ideal-damage.mjs";

/** Moves of a damage dealer counted next to one sync move: its best one, and the next best once that one's uses are spent (bestMoves). */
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
const counts = ({ weaknessTypeId, blocked }) => ({ move }) => move.typeId === weaknessTypeId && move.category.toLowerCase() !== blocked;
const average = (r) => (Math.min(r.min, DAMAGE_CAP) + Math.min(r.max, DAMAGE_CAP)) / 2;
/** The attacker first, as evaluateIdeal takes a team. Open places bring nothing. */
const ledBy = (builds, index) => {
  const team = [builds[index], ...builds.filter((_, i) => i !== index)];
  while (team.length < 3) team.push(blankBuild(builds[index].pair, SETUP));
  return team;
};
const sumOf = (list, value) => list.reduce((sum, x) => sum + value(x), 0);

/** `builds[index]`'s strongest sync and move, by damage over all opponents hit: { center, sides, total } for one sync and MOVES_PER_SYNC moves. */
function pairDamage(kit, builds, index, given, counted = () => true) {
  const team = ledBy(builds, index);
  const damageOf = (kind) => battleAttacks(kit, builds[index].pair, kind).filter(counted).map((entry) => {
    const result = evaluateIdeal(kit, team, entry.move, { ...SETUP, ...given, attack: kind }, preparedState(kind, entry));
    const each = average(result), sides = each * (result.evaluation.targetsHit - 1);
    return { ...entry, limit: usesOf(kit, team[0], entry), center: each, sides, total: each + sides };
  });
  const used = [...bestMoves(damageOf("sync"), 1, (a) => a.total), ...bestMoves(damageOf("move"), MOVES_PER_SYNC, (a) => a.total)];
  const count = (part) => sumOf(used, (x) => x.uses * x.attack[part]);
  return { index, center: count("center"), sides: count("sides"), total: count("total") };
}

/**
 * The places of a team's one or two damage dealers, strongest first. Judged with every pair at 5/5, so that it is the same for all players
 * and more investment never lowers a figure. `counted` = which of battleAttacks count.
 */
export function damageDealers(kit, pairs, given = {}, counted = undefined) {
  const full = pairs.map((pair) => maxedBuild(pair, SETUP));
  const ranked = full.map((_, i) => pairDamage(kit, full, i, given, counted)).sort((a, b) => b.total - a.total);
  return ranked.slice(0, 2).filter((d, i) => !i || (d.total > 0 && d.total >= SECOND_DEALER * ranked[0].total)).map((d) => d.index);
}

/** The usual dealers, or one pair alone when a player's levels make it stronger than those together. `scores` in team order. */
function countedPairs(scores, dealers, value) {
  const best = scores.reduce((a, b) => (value(b) > value(a) ? b : a)), usual = dealers.map((i) => scores[i]);
  return value(best) > sumOf(usual, value) ? [best] : usual;
}

/**
 * Center damage of one prepared sync move plus MOVES_PER_SYNC of the best moves, by each of the team's damage dealers. `members` = [{ pair, level }],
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
    const attacks = (kind) => battleAttacks(kit, focal.pair, kind).filter(counts(battle)).map((entry) => {
      const attack = { ...entry, limit: usesOf(kit, builds[0], entry), focal, builds, setup: { ...SETUP, attack: kind, target }, state: preparedState(kind, entry) };
      const plain = evaluate(attack, []);
      return { ...attack, plain: average(plain), only: { field: plain.field, status: plain.status, form: plain.form } };
    });
    const sync = bestMoves(attacks("sync"), 1, (a) => a.plain), moves = bestMoves(attacks("move"), MOVES_PER_SYNC, (a) => a.plain);
    return { focal, sync, moves, plain: sumOf([...sync, ...moves], (x) => x.uses * x.attack.plain) };
  });
  const dealersKey = `dealers|${rule}|${ids}`;
  if (!cache.has(dealersKey)) cache.set(dealersKey, damageDealers(kit, members.map((m) => m.pair), { target }, counts(battle)));
  const counted = countedPairs(candidates, cache.get(dealersKey), (c) => c.plain).filter((c) => c.plain > 0);
  const withGrid = (attack) => {
    const gridKey = `grid|${ids}|${attack.focal.pair.id}:${attack.builds[0].moveLevel}|${attack.move.id}`;
    if (!cache.has(gridKey)) cache.set(gridKey, kit.engine.optimizeGridForScore(attack.builds[0].pair, attack.builds[0].moveLevel, (cells) => evaluate(attack, cells, attack.only).max).selection);
    return average(evaluate(attack, cache.get(gridKey)));
  };
  const sync = sumOf(counted, (c) => sumOf(c.sync, (x) => withGrid(x.attack)));
  const move = sumOf(counted, (c) => sumOf(c.moves, (x) => x.uses * withGrid(x.attack))) / MOVES_PER_SYNC;
  const best = counted.length ? { attackers: counted.map((c) => c.focal.pair.trackerPairId), sync, move, damage: sync + MOVES_PER_SYNC * move } : null;
  cache.set(key, best);
  return best;
}

/**
 * What a team as it is (levels, grids and gear of `builds`) does to `setup.target` with everything prepared: one sync move plus MOVES_PER_SYNC of the
 * best moves, by each of its damage dealers, on every opponent hit. Average rolls, each hit cut to the cap. A move counts at the moment it is best
 * prepared, and the sides are taken to be like the target.
 */
export function teamScore(kit, builds, given = {}) {
  const cache = (kit.dealers ??= new Map());
  const key = JSON.stringify([builds.map((b) => b.pair.id), given]);
  if (!cache.has(key)) cache.set(key, damageDealers(kit, builds.map((b) => b.pair), given));
  const counted = countedPairs(builds.map((_, i) => pairDamage(kit, builds, i, given)), cache.get(key), (d) => d.total);
  return { dealers: counted.map((d) => d.index), center: sumOf(counted, (d) => d.center), sides: sumOf(counted, (d) => d.sides), damage: sumOf(counted, (d) => d.total) };
}

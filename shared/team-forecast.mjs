// What a member's own investment does to a saved team's damage: the team's best attacker with everything prepared (shared/ideal-damage.mjs),
// at the move levels the member has. Used to compare members and teams with each other, never as the damage a run will do.
// Pure: BattlePlanner's engine and data are passed in as `kit`. See docs/ROLE-ALLOCATION.md.
import { attacksOf, blankBuild, DAMAGE_CAP, DEFAULT_SETUP, evaluateIdeal, maxedBuild, moveTiming } from "./ideal-damage.mjs";

/** Uses of the attacker's best move counted next to one sync move. */
export const MOVES_PER_SYNC = 2;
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

/**
 * Damage of one prepared sync move plus MOVES_PER_SYNC of the best move, by the team's best attacker. `members` = [{ pair, level }], one to three
 * pairs; an open place in the team brings nothing. null when none of them has an attack that counts. Grids: the best for the attack at that move level.
 */
export function forecastTeam(kit, members, battle) {
  const cache = (kit.forecasts ??= new Map());
  const ids = members.map((m) => m.pair.id).join(",");
  const key = `${battle.weaknessTypeId}|${battle.blocked ?? ""}|${members.map((m) => `${m.pair.id}:${m.level}`).join(",")}`;
  if (cache.has(key)) return cache.get(key);
  const evaluate = (attack, selectedGridCellIds, only = null) =>
    evaluateIdeal(kit, [{ ...attack.builds[0], selectedGridCellIds }, attack.builds[1], attack.builds[2]], attack.move, attack.setup, { ...attack.state, only });
  // The attacker and its attacks are picked without grids; only those get the grid search, which is the slow part.
  const candidates = members.map((focal, index) => {
    const builds = [focal, ...members.filter((_, i) => i !== index)].map((m) => buildAtLevel(m.pair, m.level));
    while (builds.length < 3) builds.push(blankBuild(focal.pair, SETUP));
    const strongest = (kind) => countedAttacks(focal.pair, kind, battle).map((move) => {
      const attack = { focal, builds, move, setup: { ...SETUP, attack: kind }, state: { afterFirstSync: kind === "move" && moveTiming(move).after } };
      const plain = evaluate(attack, []);
      return { ...attack, plain: average(plain), only: { field: plain.field, status: plain.status } };
    }).reduce((a, b) => (a && a.plain >= b.plain ? a : b), null);
    const sync = strongest("sync"), move = strongest("move");
    return { focal, sync, move, plain: (sync?.plain ?? 0) + MOVES_PER_SYNC * (move?.plain ?? 0) };
  });
  const main = candidates.reduce((a, b) => (b.plain > a.plain ? b : a));
  const withGrid = (attack) => {
    if (!attack) return 0;
    const gridKey = `grid|${ids}|${attack.focal.pair.id}:${attack.builds[0].moveLevel}|${attack.move.id}`;
    if (!cache.has(gridKey)) cache.set(gridKey, kit.engine.optimizeGridForScore(attack.builds[0].pair, attack.builds[0].moveLevel, (cells) => evaluate(attack, cells, attack.only).max).selection);
    return average(evaluate(attack, cache.get(gridKey)));
  };
  const sync = main.plain ? withGrid(main.sync) : 0, move = main.plain ? withGrid(main.move) : 0;
  const best = main.plain ? { attacker: main.focal.pair.trackerPairId, sync, move, damage: sync + MOVES_PER_SYNC * move } : null;
  cache.set(key, best);
  return best;
}

/**
 * What a team as it is (levels, grids and gear of `builds`) does to `setup.target` with everything prepared: one sync move plus MOVES_PER_SYNC of the
 * best move, by its best attacker. Average rolls, each hit cut to the cap. A move counts at the moment it is best prepared.
 */
export function teamScore(kit, builds, given = {}) {
  const scores = builds.map((focal, index) => {
    const team = [focal, ...builds.filter((_, i) => i !== index)];
    const best = (attack) => Math.max(0, ...attacksOf(focal.pair, attack).map((move) =>
      average(evaluateIdeal(kit, team, move, { ...SETUP, ...given, attack }, { afterFirstSync: attack === "move" && moveTiming(move).after }))));
    const sync = best("sync"), move = best("move");
    return { index, sync, move, damage: sync + MOVES_PER_SYNC * move };
  });
  return scores.reduce((a, b) => (b.damage > a.damage ? b : a));
}

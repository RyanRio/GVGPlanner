// The gym's default sync grid for a pair: a full 5/5 grid worked out from the pair's own data, saved as a normal gym build until someone
// makes a better one. Damage dealers get the grid that raises their sync move and best move most (BattlePlanner's engine, prepared as in
// shared/ideal-damage.mjs); other pairs get the cells that help the team, rated by simple rules. See docs/DEFAULT-BUILDS.md.
// Pure: BattlePlanner's engine and data are passed in as `kit`.
import { attacksOf, battleAttacks, bestMoves, blankBuild, DEFAULT_SETUP, evaluateIdeal, maxedBuild, preparedState, usesOf } from "./ideal-damage.mjs";
import { isFreeCell, pruneSelection } from "./sync-grid.mjs";
import { newBuild } from "./member-builds.mjs";

export const DEFAULT_BUILD_NAME = "Default build";
/** Super Powered 3 (moves and sync +30%), the lucky skill Ryan uses for every damage comparison. */
const SUPER_POWERED_3 = 13016403;
/** Uses of the best moves counted next to one sync move, as in shared/team-forecast.mjs. */
const MOVES_PER_SYNC = 2;
const SUPPORT_ROLE = 2;

/** Whether a pair is built for damage or for the team; `category` = its Pair Catalog damage category, when it has one. */
export function defaultBuildKind(pair, category = null) {
  if (!attacksOf(pair, "sync").length && !attacksOf(pair, "move").length) return "support";
  if (["physical", "special", "both"].includes(category)) return "damage";
  if (["sub_dps", "rebuff"].includes(category)) return "support";
  return pair.roleId === SUPPORT_ROLE ? "support" : "damage";
}

/** How much a cell helps apart from the pair's own damage. Rough on purpose: what the whole team gets first, then moves used more often, then staying alive. */
export function supportValue(kit, cell) {
  const mechanic = kit.mechanics.gridAbilities.get(cell.abilityId);
  if (!mechanic) return 0;
  if (mechanic.kind === "stat-add") return ["hp", "defense", "specialDefense", "speed"].includes(mechanic.stat) ? 1 : 0.4;
  if (mechanic.kind === "move-power-add") return 0.2;
  if (mechanic.kind === "move-accuracy-add") return 0.5;
  const text = kit.passiveTexts.get(mechanic.passiveSkillId)?.description ?? "";
  // Gym Battles have no max moves.
  if (/max move/i.test(text)) return 0.1;
  if (/all allied sync pairs|allied field of play|\ballies\b/i.test(text)) return 12;
  if (/move gauge|\bMP\b/i.test(text)) return 9;
  if (/type rebuff|opponents?'? field|all opposing/i.test(text)) return 8;
  if (/\bheals?\b|restores?|reduces? .*damage|\bshield|prevents?/i.test(text)) return 5;
  if (/powers? up/i.test(text)) return 1;
  return 4;
}

/**
 * A full grid for the pair at 5/5: { cellIds, kind, attacks }. The cells come most valuable first, so that pruneSelection keeps the best ones
 * for a member with a lower move level. `attacks` = the moves it was chosen for.
 */
export function defaultGrid(kit, pair, { category = null, moveLevel = 5 } = {}) {
  const kind = defaultBuildKind(pair, category);
  const byId = new Map(pair.grid.map((c) => [c.cellId, c]));
  const help = new Map(pair.grid.map((c) => [c.cellId, supportValue(kit, c)]));
  const helpOf = (cells) => cells.reduce((sum, id) => sum + help.get(id), 0);
  let score = helpOf, attacks = [];
  if (kind === "damage") {
    // Superawakening isn't assumed: the grid is for members at any level.
    const setup = { ...DEFAULT_SETUP, awakening: 0 };
    const team = [maxedBuild(pair, setup), blankBuild(pair, setup), blankBuild(pair, setup)].map((b) => ({ ...b, moveLevel }));
    const evaluate = (a, cells, only) => evaluateIdeal(kit, [{ ...team[0], selectedGridCellIds: cells }, team[1], team[2]], a.move, a.setup, { ...a.state, only });
    const prepared = (attack) => battleAttacks(kit, pair, attack).map((entry) => {
      const a = { ...entry, limit: usesOf(kit, team[0], entry), setup: { ...setup, attack }, state: preparedState(attack, entry) };
      const plain = evaluate(a, [], null);
      return { ...a, plain: plain.max, only: { field: plain.field, status: plain.status, form: plain.form } };
    });
    const chosen = [...bestMoves(prepared("sync"), 1, (a) => a.plain), ...bestMoves(prepared("move"), MOVES_PER_SYNC, (a) => a.plain)].map((x) => ({ ...x.attack, weight: x.uses }));
    attacks = chosen.map((a) => a.move.name);
    const damage = (cells) => chosen.reduce((sum, a) => sum + a.weight * evaluate(a, cells, a.only).max, 0);
    const base = damage([]);
    // What helps in other ways only decides between grids of nearly equal damage and what the last energy goes to.
    score = (cells) => damage(cells) / base + helpOf(cells) / 10_000;
  }
  const memo = new Map();
  const scored = (cells) => { const key = cells.join(); if (!memo.has(key)) memo.set(key, score(cells)); return memo.get(key); };
  const best = kit.engine.optimizeGridForScore(pair, moveLevel, scored);
  // Take away the cell that costs least score again and again (a cell others hang on goes after them): the reverse is the order.
  const order = [];
  let left = best.selection.filter((id) => !isFreeCell(byId.get(id)));
  while (left.length) {
    const options = left.map((id) => ({ id, rest: left.filter((x) => x !== id) })).filter(({ rest }) => !pruneSelection(pair, rest, moveLevel).removed.length);
    const drop = options.map((o) => ({ ...o, value: scored(o.rest) })).reduce((a, b) => (b.value > a.value ? b : a));
    order.unshift(drop.id);
    left = drop.rest;
  }
  return { cellIds: order, kind, attacks };
}

/** The gym build that holds a default grid. Move level, EX and superawakening stay each member's own. */
export function defaultGymBuild(pairId, grid, { isDefault = true } = {}) {
  return {
    ...newBuild(pairId, null, DEFAULT_BUILD_NAME), isDefault, gridCellIds: [...grid.cellIds], luckySkillId: grid.kind === "damage" ? SUPER_POWERED_3 : null,
    notes: grid.kind === "damage" ? `Made automatically: best grid for ${new Intl.ListFormat("en-US").format(grid.attacks)} at 5/5.` : "Made automatically for a support pair by simple rules (team effects first): please check it.",
  };
}

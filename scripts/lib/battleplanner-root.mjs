// Where GVGPlanner finds BattlePlanner (engine sources + generated data), in priority order:
//   1. BATTLEPLANNER_ROOT (absolute or relative to the repo root)
//   2. vendor/battleplanner, the pinned submodule (`git submodule update --init vendor/battleplanner`)
//   3. a sibling BattlePlanner checkout next to this repo (or next to any ancestor, so git worktrees work)
// Returns null when none exists; callers degrade (no damage check) instead of failing.
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const isBattlePlanner = (dir) => existsSync(join(dir, "src", "engine", "action-damage.ts"));

export function findBattlePlannerRoot(repoRoot = process.cwd(), env = process.env) {
  if (env.BATTLEPLANNER_ROOT) {
    const explicit = resolve(repoRoot, env.BATTLEPLANNER_ROOT);
    if (!isBattlePlanner(explicit)) throw new Error(`BATTLEPLANNER_ROOT=${explicit} is not a BattlePlanner checkout.`);
    return explicit;
  }
  const vendored = join(repoRoot, "vendor", "battleplanner");
  if (isBattlePlanner(vendored)) return vendored;
  for (let dir = resolve(repoRoot); dirname(dir) !== dir; dir = dirname(dir)) {
    const sibling = join(dirname(dir), "BattlePlanner");
    if (isBattlePlanner(sibling)) return sibling;
  }
  return null;
}
